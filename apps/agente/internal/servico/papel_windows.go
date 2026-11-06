//go:build windows

package servico

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/arquivo"
	"cybertec/agente/internal/papel"
)

// The wallpaper of the logged-in user (David, 2026-11-06; docs/superpowers/specs/2026-11-06-papel-de-parede-design.md). The executor runs as
// SYSTEM, which has no desktop and no wallpaper of its own, so it does two things:
//   - to APPLY: copies the picture the agent downloaded to the folder of the wallpapers (readable by the users) and starts the installed
//     agente.exe INSIDE the session of the user who is logged in, with the token of that user, with the fixed arguments
//     `papel-de-parede aplicar <arquivo> <estilo>` (internal/papel does the one call of Windows there);
//   - to READ: opens the registry of that user and reads fixed values (never the picture).
// This is the ONE file allowed to start a process in a user session and to read HKEY_USERS (internal/regras/papel_test.go).

// PastaDoPapel is %ProgramData%\Cybertec\Papel: the pictures of the wallpapers. Everybody reads, only SYSTEM and the administrators write.
func PastaDoPapel() (string, error) {
	base, err := windows.KnownFolderPath(windows.FOLDERID_ProgramData, 0)
	if err != nil {
		return "", err
	}
	return filepath.Join(base, "Cybertec", "Papel"), nil
}

// donosDaPastaDoPapel are the owners the folder of the pictures may have: SYSTEM and the Administrators. A standard user can create folders
// inside %ProgramData%\Cybertec, and a folder they made first would stay theirs after the permission is set (the owner can always change it
// again), so the executor refuses it (2026-11-06, found by the security review).
var donosDaPastaDoPapel = []string{"S-1-5-18", "S-1-5-32-544"}

// donoDaPasta returns the SID of the owner of the folder.
func donoDaPasta(pasta string) (string, error) {
	sd, err := windows.GetNamedSecurityInfo(pasta, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return "", err
	}
	dono, _, err := sd.Owner()
	if err != nil || dono == nil {
		return "", errors.New("a pasta não tem dono legível")
	}
	return dono.String(), nil
}

// errPastaDoPapelDeOutroDono is a folder of the pictures that someone else owns.
var errPastaDoPapelDeOutroDono = errors.New("a pasta dos papéis de parede tem um dono que não é SYSTEM nem os administradores")

// garantirPastaDoPapel creates the folder (when missing), refuses it when its owner is not one of `donos`, and sets its permission every
// time. The check comes BEFORE any file is written there.
func garantirPastaDoPapel(pasta string, donos []string) error {
	if err := os.MkdirAll(pasta, 0o755); err != nil {
		return err
	}
	dono, err := donoDaPasta(pasta)
	if err != nil {
		return err
	}
	aceito := false
	for _, d := range donos {
		if strings.EqualFold(d, dono) {
			aceito = true
			break
		}
	}
	if !aceito {
		return errPastaDoPapelDeOutroDono
	}
	return aplicarDACL(pasta, SDDLPapel())
}

// estiloDeValores is the inverse of acoes.ValoresDoEstilo: the style that Windows keeps in these two values, or "" when it keeps another.
func estiloDeValores(wallpaperStyle, tileWallpaper string) string {
	for _, estilo := range acoes.Estilos {
		s, l, _ := acoes.ValoresDoEstilo(estilo)
		if s == wallpaperStyle && l == tileWallpaper {
			return estilo
		}
	}
	return ""
}

// tipoDoFundo tells what kind of background the user has from BackgroundType (0 picture, 1 solid colour, 2 slideshow) and, when Windows
// does not keep that value, from whether there is a file.
func tipoDoFundo(fundo *uint32, arquivoDoPapel string) string {
	if fundo == nil {
		if arquivoDoPapel != "" {
			return "imagem"
		}
		return "outro"
	}
	switch *fundo {
	case 0:
		if arquivoDoPapel == "" {
			return "outro"
		}
		return "imagem"
	case 1:
		return "cor_solida"
	case 2:
		return "apresentacao"
	}
	return "outro"
}

// daCybertec says whether the wallpaper file is a picture of this system: inside the folder of the wallpapers, with the name it makes.
func daCybertec(arquivoDoPapel, pasta string) bool {
	if arquivoDoPapel == "" || pasta == "" {
		return false
	}
	c := filepath.Clean(arquivoDoPapel)
	return strings.EqualFold(filepath.Dir(c), filepath.Clean(pasta)) && acoes.NomeValidoDeArquivoDeImagem(filepath.Base(c))
}

// lerPapelDe reads the wallpaper of a user from `raiz\prefixo` (HKEY_USERS\<SID> in production; a private key in the tests): only fixed values,
// and it never opens the file the path points to.
func lerPapelDe(raiz registry.Key, prefixo, pastaDoPapel string) (acoes.PapelAtual, error) {
	desktop, err := registry.OpenKey(raiz, prefixo+`\Control Panel\Desktop`, registry.QUERY_VALUE)
	if err != nil {
		return acoes.PapelAtual{}, err
	}
	defer desktop.Close()
	caminho, _, _ := desktop.GetStringValue("Wallpaper")
	style, _, _ := desktop.GetStringValue("WallpaperStyle")
	tile, _, _ := desktop.GetStringValue("TileWallpaper")
	var fundo *uint32
	if w, err := registry.OpenKey(raiz, prefixo+`\Software\Microsoft\Windows\CurrentVersion\Explorer\Wallpapers`, registry.QUERY_VALUE); err == nil {
		if v, _, err := w.GetIntegerValue("BackgroundType"); err == nil {
			n := uint32(v)
			fundo = &n
		}
		w.Close()
	}
	return acoes.PapelAtual{
		Tipo:       tipoDoFundo(fundo, caminho),
		Arquivo:    caminho,
		Estilo:     estiloDeValores(style, tile),
		DaCybertec: daCybertec(caminho, pastaDoPapel),
	}, nil
}

// ---------- the sessions ----------

const wtsActive = 0

// sessoesAtivas lists the active sessions of users (the console first). The session 0 (services) is never one of them.
func sessoesAtivas() ([]uint32, error) {
	var info *windows.WTS_SESSION_INFO
	var n uint32
	if err := windows.WTSEnumerateSessions(0, 0, 1, &info, &n); err != nil {
		return nil, err
	}
	defer windows.WTSFreeMemory(uintptr(unsafe.Pointer(info)))
	console := windows.WTSGetActiveConsoleSessionId()
	var ids []uint32
	for _, s := range unsafe.Slice(info, n) {
		if s.State == wtsActive && s.SessionID != 0 {
			ids = append(ids, s.SessionID)
		}
	}
	sort.SliceStable(ids, func(i, j int) bool { return ids[i] == console && ids[j] != console })
	return ids, nil
}

// executavelDoProgramaInstalado says whether this is the agente.exe of the program folder, in its clean form: the one program the executor
// may start in a user session.
func executavelDoProgramaInstalado(exe, pastaPrograma string) bool {
	if exe == "" || pastaPrograma == "" || exe != filepath.Clean(exe) {
		return false
	}
	return strings.EqualFold(filepath.Dir(exe), filepath.Clean(pastaPrograma)) && strings.EqualFold(filepath.Base(exe), "agente.exe")
}

var errTempoEsgotado = errors.New("o processo na sessão do usuário não terminou a tempo")

// executarNaSessao starts `exe` with these arguments in the session of the token (its desktop, its environment, its rights, no window) and
// waits for it. It returns the exit code.
func executarNaSessao(token windows.Token, exe string, args []string, limite time.Duration) (uint32, error) {
	var ambiente *uint16
	if err := windows.CreateEnvironmentBlock(&ambiente, token, false); err != nil {
		return 0, err
	}
	defer windows.DestroyEnvironmentBlock(ambiente)
	exe16, err := windows.UTF16PtrFromString(exe)
	if err != nil {
		return 0, err
	}
	linha, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(append([]string{exe}, args...)))
	if err != nil {
		return 0, err
	}
	mesa, err := windows.UTF16PtrFromString(`winsta0\default`)
	if err != nil {
		return 0, err
	}
	si := windows.StartupInfo{Desktop: mesa}
	si.Cb = uint32(unsafe.Sizeof(si))
	var pi windows.ProcessInformation
	if err := windows.CreateProcessAsUser(token, exe16, linha, nil, nil, false,
		windows.CREATE_NO_WINDOW|windows.CREATE_UNICODE_ENVIRONMENT, ambiente, nil, &si, &pi); err != nil {
		return 0, err
	}
	defer windows.CloseHandle(pi.Thread)
	defer windows.CloseHandle(pi.Process)
	evento, err := windows.WaitForSingleObject(pi.Process, uint32(limite/time.Millisecond))
	if err != nil {
		return 0, err
	}
	if evento == uint32(windows.WAIT_TIMEOUT) {
		_ = windows.TerminateProcess(pi.Process, 1)
		return 0, errTempoEsgotado
	}
	var codigo uint32
	if err := windows.GetExitCodeProcess(pi.Process, &codigo); err != nil {
		return 0, err
	}
	return codigo, nil
}

// esperaDoProcessoDoPapel is how long the process in the session has to change the wallpaper (it takes a fraction of a second).
const esperaDoProcessoDoPapel = 30 * time.Second

// copiarImagemParaPapel checks the picture the agent left in its folder AGAIN (size, SHA-256 and format) and copies it to the folder of the
// wallpapers under the name this system makes. It answers acoes.CodigoImagemInvalida (and no error) when the picture is not what was announced.
func copiarImagemParaPapel(origem, somaEsperada, pastaDoPapel string) (destino string, codigo string, err error) {
	f, err := os.Open(origem)
	if err != nil {
		return "", acoes.CodigoImagemInvalida, nil
	}
	defer f.Close()
	conteudo, err := io.ReadAll(io.LimitReader(f, acoes.PapelTamanhoMaximo+1))
	if err != nil {
		return "", "", err
	}
	soma := sha256.Sum256(conteudo)
	ext, formatoOk := acoes.FormatoDaImagem(conteudo)
	if len(conteudo) == 0 || len(conteudo) > acoes.PapelTamanhoMaximo || hex.EncodeToString(soma[:]) != somaEsperada || !formatoOk {
		return "", acoes.CodigoImagemInvalida, nil
	}
	if err := garantirPastaDoPapel(pastaDoPapel, donosDaPastaDoPapel); err != nil {
		return "", "", err
	}
	destino = filepath.Join(pastaDoPapel, acoes.NomeDoArquivoDeImagem(somaEsperada, ext))
	if err := arquivo.EscreverAtomico(destino, conteudo); err != nil {
		return "", "", err
	}
	return destino, "", nil
}

// TrocarPapel puts the picture of the action as the wallpaper of every user who is logged in (active sessions), in the style given.
func (sistemaDoExecutor) TrocarPapel(id, estilo, sha256 string) (string, error) {
	if _, _, ok := acoes.ValoresDoEstilo(estilo); !ok || !acoes.SHA256Valido(sha256) {
		return acoes.CodigoImagemInvalida, nil
	}
	dados, err := PastaDados()
	if err != nil {
		return "", err
	}
	origem := acoes.CaminhoDaImagemDaAcao(dados, id)
	if origem == "" {
		return acoes.CodigoImagemInvalida, nil
	}
	pasta, err := PastaDoPapel()
	if err != nil {
		return "", err
	}
	destino, codigo, err := copiarImagemParaPapel(origem, sha256, pasta)
	if err != nil || codigo != "" {
		return codigo, err
	}
	sessoes, err := sessoesAtivas()
	if err != nil {
		return "", err
	}
	if len(sessoes) == 0 {
		return acoes.CodigoNinguemLogado, nil
	}
	programa, err := PastaPrograma()
	if err != nil {
		return "", err
	}
	exe, err := os.Executable()
	if err != nil || !executavelDoProgramaInstalado(exe, programa) {
		return "", errors.New("o executor não está rodando do programa instalado")
	}
	trocadas := 0
	var ultimo error
	for _, sessao := range sessoes {
		var token windows.Token
		if err := windows.WTSQueryUserToken(sessao, &token); err != nil {
			ultimo = err
			continue
		}
		codigoDeSaida, err := executarNaSessao(token, exe, []string{"papel-de-parede", "aplicar", destino, estilo}, esperaDoProcessoDoPapel)
		token.Close()
		switch {
		case err != nil:
			ultimo = err
		case codigoDeSaida == papel.SaiOK:
			trocadas++
		case codigoDeSaida == papel.SaiArquivo:
			return acoes.CodigoImagemInvalida, nil
		default:
			ultimo = errors.New("o processo na sessão do usuário falhou")
		}
	}
	if trocadas == 0 {
		return "", ultimo
	}
	return acoes.CodigoTrocado, nil
}

// LerPapel reads the wallpaper of the user of the first active session (the console first): the type, the file, the style. It never opens the
// picture.
func (sistemaDoExecutor) LerPapel() (acoes.PapelAtual, error) {
	sessoes, err := sessoesAtivas()
	if err != nil {
		return acoes.PapelAtual{}, err
	}
	if len(sessoes) == 0 {
		return acoes.PapelAtual{NinguemLogado: true}, nil
	}
	pasta, err := PastaDoPapel()
	if err != nil {
		return acoes.PapelAtual{}, err
	}
	var ultimo error = errors.New("nenhuma sessão pôde ser lida")
	for _, sessao := range sessoes {
		var token windows.Token
		if err := windows.WTSQueryUserToken(sessao, &token); err != nil {
			ultimo = err
			continue
		}
		u, err := token.GetTokenUser()
		token.Close()
		if err != nil {
			ultimo = err
			continue
		}
		p, err := lerPapelDe(registry.USERS, u.User.Sid.String(), pasta)
		if err != nil {
			ultimo = err
			continue
		}
		return p, nil
	}
	return acoes.PapelAtual{}, ultimo
}
