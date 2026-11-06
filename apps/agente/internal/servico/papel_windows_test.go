//go:build windows

package servico

import (
	"crypto/rand"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/acoes"
)

// The system work of the wallpaper (2026-11-06): what can be proved without a second user session. The change itself (a process in the
// session of the logged-in user) is proved only on a real machine: see the plan, Task 9.

func TestAPastaDoPapelEFixaDentroDoProgramData(t *testing.T) {
	p, err := PastaDoPapel()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(strings.ToLower(p), strings.ToLower(filepath.Join("Cybertec", "Papel"))) {
		t.Errorf("pasta: %q", p)
	}
}

func TestOsUsuariosSoLeemAPastaDoPapel(t *testing.T) {
	sddl := SDDLPapel()
	// SYSTEM and the administrators have everything; the users (BU) read and open, never write, and it is inherited by the files.
	if !strings.Contains(sddl, "(A;OICI;FA;;;SY)") || !strings.Contains(sddl, "(A;OICI;FA;;;BA)") {
		t.Errorf("SYSTEM e administradores com controle total: %s", sddl)
	}
	if !strings.Contains(sddl, "(A;OICI;GRGX;;;BU)") {
		t.Errorf("os usuários leem e abrem: %s", sddl)
	}
	for _, escrita := range []string{"GW", "FA;;;BU", "GA;;;BU", "WD", "WO", "DT", ";;;WD", ";;;AU", ";;;IU"} {
		for _, parte := range strings.Split(sddl, "(") {
			if strings.HasSuffix(parte, ";;;BU)") && strings.Contains(parte, escrita) {
				t.Errorf("os usuários não podem escrever (%s): %s", escrita, sddl)
			}
		}
	}
}

func TestAPastaDoPapelRecebeAPermissaoCerta(t *testing.T) {
	pasta := filepath.Join(t.TempDir(), "Papel")
	if err := garantirPastaDoPapel(pasta, []string{sidDoUsuarioAtual(t)}); err != nil {
		t.Fatal(err)
	}
	got, err := DACLDe(pasta)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got, ";;;BU)") || strings.Contains(got, "FA;;;BU") || strings.Contains(got, "GA;;;BU") {
		t.Errorf("DACL: %s", got)
	}
	// Doing it again changes nothing and fails nowhere.
	if err := garantirPastaDoPapel(pasta, []string{sidDoUsuarioAtual(t)}); err != nil {
		t.Fatal(err)
	}
}

func TestOEstiloVoltaDosValoresDoWindows(t *testing.T) {
	quer := map[[2]string]string{
		{"10", "0"}: "preencher", {"6", "0"}: "ajustar", {"2", "0"}: "esticar", {"0", "1"}: "lado_a_lado", {"0", "0"}: "centralizar",
	}
	for v, estilo := range quer {
		if got := estiloDeValores(v[0], v[1]); got != estilo {
			t.Errorf("%v: %q, esperava %q", v, got, estilo)
		}
		// Ida e volta com a tabela do catálogo.
		s, l, _ := acoes.ValoresDoEstilo(estilo)
		if s != v[0] || l != v[1] {
			t.Errorf("a tabela do catálogo não bate para %s", estilo)
		}
	}
	for _, ruim := range [][2]string{{"", ""}, {"22", "0"}, {"10", "1"}, {"x", "y"}, {"0", ""}} {
		if got := estiloDeValores(ruim[0], ruim[1]); got != "" {
			t.Errorf("%v devia dar vazio, deu %q", ruim, got)
		}
	}
}

func TestOTipoDoFundoVemDoQueOWindowsGuarda(t *testing.T) {
	um, dois, tres := uint32(1), uint32(2), uint32(0)
	casos := []struct {
		fundo   *uint32
		arquivo string
		quer    string
	}{
		{&tres, `C:\x\a.jpg`, "imagem"}, {&um, "", "cor_solida"}, {&dois, "", "apresentacao"},
		{nil, `C:\x\a.jpg`, "imagem"}, {nil, "", "outro"}, {ptr(uint32(9)), `C:\x\a.jpg`, "outro"}, {&um, `C:\x\a.jpg`, "cor_solida"},
	}
	for _, c := range casos {
		if got := tipoDoFundo(c.fundo, c.arquivo); got != c.quer {
			t.Errorf("%v %q: %q, esperava %q", c.fundo, c.arquivo, got, c.quer)
		}
	}
}

func ptr[T any](v T) *T { return &v }

func TestSoEDaCybertecOArquivoComONomeCertoNaPastaDoPapel(t *testing.T) {
	pasta := `C:\ProgramData\Cybertec\Papel`
	for arquivo, quer := range map[string]bool{
		pasta + `\papel-0123abcd.jpg`:                      true,
		`c:\programdata\cybertec\papel\papel-ffffffff.png`: true,
		pasta + `\praia.jpg`:                               false,
		`C:\Users\maria\Pictures\papel-0123abcd.jpg`:       false,
		pasta + `\sub\papel-0123abcd.jpg`:                  false,
		``:                                                 false,
	} {
		if got := daCybertec(arquivo, pasta); got != quer {
			t.Errorf("%q: %v, esperava %v", arquivo, got, quer)
		}
	}
}

// chaveDeTeste makes a private key under HKCU with the same shape as the one of a user in HKEY_USERS, and removes it at the end.
func chaveDeTeste(t *testing.T) (registry.Key, string) {
	t.Helper()
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	prefixo := `Software\CybertecTeste\Papel-` + hex.EncodeToString(b)
	t.Cleanup(func() {
		for _, sub := range []string{
			`\Software\Microsoft\Windows\CurrentVersion\Explorer\Wallpapers`, `\Software\Microsoft\Windows\CurrentVersion\Explorer`,
			`\Software\Microsoft\Windows\CurrentVersion`, `\Software\Microsoft\Windows`, `\Software\Microsoft`, `\Software`, `\Control Panel\Desktop`, `\Control Panel`, ``,
		} {
			_ = registry.DeleteKey(registry.CURRENT_USER, prefixo+sub)
		}
		_ = registry.DeleteKey(registry.CURRENT_USER, `Software\CybertecTeste`)
	})
	return registry.CURRENT_USER, prefixo
}

func escreverPapelDeTeste(t *testing.T, raiz registry.Key, prefixo, arquivo, style, tile string, fundo *uint32) {
	t.Helper()
	k, _, err := registry.CreateKey(raiz, prefixo+`\Control Panel\Desktop`, registry.SET_VALUE)
	if err != nil {
		t.Fatal(err)
	}
	defer k.Close()
	_ = k.SetStringValue("Wallpaper", arquivo)
	_ = k.SetStringValue("WallpaperStyle", style)
	_ = k.SetStringValue("TileWallpaper", tile)
	if fundo != nil {
		w, _, err := registry.CreateKey(raiz, prefixo+`\Software\Microsoft\Windows\CurrentVersion\Explorer\Wallpapers`, registry.SET_VALUE)
		if err != nil {
			t.Fatal(err)
		}
		defer w.Close()
		_ = w.SetDWordValue("BackgroundType", *fundo)
	}
}

func TestLerOPapelLeSoOsValoresFixosENuncaOArquivo(t *testing.T) {
	raiz, prefixo := chaveDeTeste(t)
	pasta := `C:\ProgramData\Cybertec\Papel`
	// The file does not exist anywhere: the reading must not even look for it.
	escreverPapelDeTeste(t, raiz, prefixo, pasta+`\papel-0123abcd.jpg`, "10", "0", ptr(uint32(0)))
	p, err := lerPapelDe(raiz, prefixo, pasta)
	if err != nil {
		t.Fatal(err)
	}
	if p.Tipo != "imagem" || p.Estilo != "preencher" || !p.DaCybertec || !strings.HasSuffix(p.Arquivo, "papel-0123abcd.jpg") {
		t.Errorf("leitura: %+v", p)
	}

	escreverPapelDeTeste(t, raiz, prefixo, `C:\Users\maria\Pictures\praia.jpg`, "0", "1", ptr(uint32(0)))
	p, err = lerPapelDe(raiz, prefixo, pasta)
	if err != nil || p.Tipo != "imagem" || p.Estilo != "lado_a_lado" || p.DaCybertec {
		t.Errorf("outro arquivo: %+v %v", p, err)
	}

	escreverPapelDeTeste(t, raiz, prefixo, "", "10", "0", ptr(uint32(1)))
	if p, _ = lerPapelDe(raiz, prefixo, pasta); p.Tipo != "cor_solida" {
		t.Errorf("cor sólida: %+v", p)
	}
	escreverPapelDeTeste(t, raiz, prefixo, "", "10", "0", ptr(uint32(2)))
	if p, _ = lerPapelDe(raiz, prefixo, pasta); p.Tipo != "apresentacao" {
		t.Errorf("apresentação: %+v", p)
	}
}

func TestLerOPapelDeUmaChaveQueNaoExisteDizQueNaoAchou(t *testing.T) {
	raiz, prefixo := chaveDeTeste(t)
	if _, err := lerPapelDe(raiz, prefixo+`\nao-existe`, `C:\x`); err == nil {
		t.Error("sem a chave do usuário devia haver erro")
	}
}

func TestOExecutorSoRodaOProgramaInstaladoNaSessaoDoUsuario(t *testing.T) {
	programa, err := PastaPrograma()
	if err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(programa, "agente.exe")
	if !executavelDoProgramaInstalado(exe, programa) {
		t.Errorf("o programa instalado devia ser aceito: %s", exe)
	}
	for _, ruim := range []string{
		filepath.Join(os.TempDir(), "agente.exe"), `C:\Windows\System32\cmd.exe`, filepath.Join(programa, "..", "agente.exe"),
		filepath.Join(programa, "sub", "agente.exe"), filepath.Join(programa, "outro.exe"), "",
	} {
		if executavelDoProgramaInstalado(ruim, programa) {
			t.Errorf("%q não devia ser aceito", ruim)
		}
	}
}

// A folder that someone else made first (a standard user can create folders inside ProgramData\Cybertec) would stay theirs even after the
// executor sets its permission: the owner can always change it again. The executor refuses a folder whose owner is not SYSTEM or the
// Administrators (2026-11-06, found by the security review).
func TestOExecutorRecusaAPastaDoPapelQueTemOutroDono(t *testing.T) {
	pasta := filepath.Join(t.TempDir(), "Papel")
	if err := os.MkdirAll(pasta, 0o755); err != nil {
		t.Fatal(err)
	}
	// Made by this test (so owned by the current user, or by the Administrators when elevated): a list that does not name the owner refuses.
	err := garantirPastaDoPapel(pasta, []string{"S-1-5-18"})
	dono, errDono := donoDaPasta(pasta)
	if errDono != nil {
		t.Fatal(errDono)
	}
	if dono != "S-1-5-18" && err == nil {
		t.Errorf("a pasta do dono %s foi aceita sem ser de SYSTEM", dono)
	}
	// Naming the real owner accepts it.
	if err := garantirPastaDoPapel(pasta, []string{dono}); err != nil {
		t.Errorf("a pasta do dono aceito foi recusada: %v", err)
	}
	if len(donosDaPastaDoPapel) != 2 || donosDaPastaDoPapel[0] != "S-1-5-18" || donosDaPastaDoPapel[1] != "S-1-5-32-544" {
		t.Errorf("em produção só SYSTEM e Administradores são donos aceitos: %v", donosDaPastaDoPapel)
	}
}
