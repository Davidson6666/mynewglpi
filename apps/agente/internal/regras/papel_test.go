package regras

import (
	"go/ast"
	"go/parser"
	"go/token"
	"regexp"
	"strings"
	"testing"
)

// The exceptions of the wallpaper (David, 2026-11-06; CLAUDE.md, section 3). Each is pinned to ONE file and to the exact calls:
//  1. the executor starts a process in a user session (CreateProcessAsUser) only in servico/papel_windows.go, and only the installed
//     agente.exe with the fixed words `papel-de-parede aplicar <arquivo> <estilo>`;
//  2. the executor reads the registry of the logged-in user (HKEY_USERS) only there, only four fixed values, and never opens the file the
//     wallpaper points to;
//  3. the executor asks for the active sessions (WTS) only there, and never for a user NAME;
//  4. what runs inside the session (internal/papel) writes only the two style values of the registry of whoever runs it, and calls
//     SystemParametersInfo once.

const (
	arquivoDoPapelExecutor = "internal/servico/papel_windows.go"
	arquivoDoPapelNaSessao = "internal/papel/papel_windows.go"
)

func arquivoDoPapel(t *testing.T, caminho string) arquivoGo {
	t.Helper()
	for _, a := range codigoDeProducao(t) {
		if a.caminho == caminho {
			return a
		}
	}
	t.Fatalf("não achei %s: o teste precisa ser atualizado", caminho)
	return arquivoGo{}
}

// corpoDaFuncao returns the source text of a function or method by name (the file is parsed again here to have its positions).
func corpoDaFuncao(t *testing.T, a arquivoGo, nome string) string {
	t.Helper()
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, a.caminho, a.fonte, 0)
	if err != nil {
		t.Fatal(err)
	}
	var texto string
	ast.Inspect(f, func(n ast.Node) bool {
		if d, ok := n.(*ast.FuncDecl); ok && d.Name.Name == nome {
			texto = a.fonte[fset.Position(d.Pos()).Offset:fset.Position(d.End()).Offset]
		}
		return true
	})
	if texto == "" {
		t.Fatalf("%s não tem a função %s", a.caminho, nome)
	}
	return texto
}

func TestSoOExecutorDoPapelIniciaProcessoNaSessaoDoUsuario(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		if a.caminho != arquivoDoPapelExecutor {
			for _, p := range []string{"CreateProcessAsUser", "WTSQueryUserToken", "WTSEnumerateSessions", "CreateEnvironmentBlock", "CreateProcessWithToken"} {
				if strings.Contains(codigo, p) {
					t.Errorf("%s menciona %q: só %s inicia processo na sessão de um usuário", a.caminho, p, arquivoDoPapelExecutor)
				}
			}
		}
	}
	a := arquivoDoPapel(t, arquivoDoPapelExecutor)
	codigo := semComentarios(a)
	if n := strings.Count(codigo, "windows.CreateProcessAsUser("); n != 1 {
		t.Errorf("devia haver uma única chamada a CreateProcessAsUser, há %d", n)
	}
	// What it starts: the installed agente.exe, checked, with the three fixed words and the style of the list.
	troca := corpoDaFuncao(t, a, "TrocarPapel")
	for _, quer := range []string{"executavelDoProgramaInstalado(exe, programa)", `"papel-de-parede", "aplicar", destino, estilo`, "acoes.ValoresDoEstilo(estilo)", "acoes.SHA256Valido(sha256)"} {
		if !strings.Contains(troca, quer) {
			t.Errorf("TrocarPapel devia conter %q", quer)
		}
	}
	if strings.Count(troca, "executarNaSessao(") != 1 {
		t.Error("TrocarPapel devia iniciar o processo só por executarNaSessao")
	}
	// The path handed over is the one this code made inside the folder of the wallpapers, never a text of the server.
	if !strings.Contains(troca, "copiarImagemParaPapel(origem, sha256, pasta)") || !strings.Contains(troca, "acoes.CaminhoDaImagemDaAcao(dados, id)") {
		t.Error("o arquivo entregue ao processo tem que sair da pasta de papéis e do id da ação")
	}
	// No shell, no command line from outside: the line is composed from the fixed words by the system function.
	if !strings.Contains(corpoDaFuncao(t, a, "executarNaSessao"), "windows.ComposeCommandLine(") {
		t.Error("a linha de comando tem que ser montada por windows.ComposeCommandLine")
	}
}

func TestOExecutorSoPedeAsSessoesENuncaONomeDoUsuario(t *testing.T) {
	a := arquivoDoPapel(t, arquivoDoPapelExecutor)
	codigo := semComentarios(a)
	permitidas := map[string]bool{"WTSEnumerateSessions": true, "WTSFreeMemory": true, "WTSGetActiveConsoleSessionId": true, "WTSQueryUserToken": true, "WTS_SESSION_INFO": true}
	for _, m := range regexp.MustCompile(`windows\.(WTS[A-Za-z_]*)`).FindAllStringSubmatch(codigo, -1) {
		if !permitidas[m[1]] {
			t.Errorf("usa %s: só as quatro funções de sessão da lista (e o tipo da lista de sessões) são permitidas", m[1])
		}
	}
	for _, p := range []string{"WTSQuerySessionInformation", "WTSUserName", "UserName", "GetUserName", "LookupAccountSid", "quser", "qwinsta"} {
		if strings.Contains(codigo, p) {
			t.Errorf("menciona %q: o executor nunca lê o NOME de quem está logado", p)
		}
	}
	// The SID of the token is only used to build the registry key to read.
	leitura := corpoDaFuncao(t, a, "LerPapel")
	if !strings.Contains(leitura, "u.User.Sid.String()") || strings.Contains(leitura, "Account") {
		t.Error("LerPapel só pode usar o SID do token, para achar a chave do usuário")
	}
}

func TestALeituraDoPapelSoLeValoresFixosENuncaAbreOArquivo(t *testing.T) {
	a := arquivoDoPapel(t, arquivoDoPapelExecutor)
	codigo := semComentarios(a)
	if !strings.Contains(codigo, "registry.USERS") {
		t.Fatal("não achei a leitura de HKEY_USERS: o teste precisa ser atualizado")
	}
	for _, proibido := range []string{"SET_VALUE", "CreateKey", "DeleteKey", "DeleteValue", "SetStringValue", "SetDWordValue", "GetBinaryValue", "GetStringsValue", "ReadSubKeyNames", "ReadValueNames", "registry.ALL_ACCESS", "registry.WRITE"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o executor menciona %s: da chave do usuário só se lê", proibido)
		}
	}
	// Only these values, and nothing else is read.
	fixos := map[string]bool{"Wallpaper": true, "WallpaperStyle": true, "TileWallpaper": true, "BackgroundType": true}
	lidos := 0
	for _, m := range regexp.MustCompile(`Get(?:String|Integer)Value\("([^"]+)"\)`).FindAllStringSubmatch(codigo, -1) {
		lidos++
		if !fixos[m[1]] {
			t.Errorf("lê o valor %q, que não está na lista fixa", m[1])
		}
	}
	if lidos != 4 {
		t.Errorf("devia ler exatamente os quatro valores fixos, leu %d", lidos)
	}
	// The functions that read and compare never touch the file: no os call at all.
	for _, nome := range []string{"lerPapelDe", "daCybertec", "tipoDoFundo", "estiloDeValores"} {
		if strings.Contains(corpoDaFuncao(t, a, nome), "os.") {
			t.Errorf("%s usa o pacote os: a leitura nunca abre nem consulta o arquivo do papel", nome)
		}
	}
	// And only the function that checks and copies the picture of the ACTION (never the one the wallpaper points to) opens a file.
	if strings.Contains(corpoDaFuncao(t, a, "LerPapel"), "os.") {
		t.Error("LerPapel não pode usar o pacote os")
	}
}

func TestDentroDaSessaoSoSeEscreveOEstiloEChamaOWindowsUmaVez(t *testing.T) {
	a := arquivoDoPapel(t, arquivoDoPapelNaSessao)
	codigo := semComentarios(a)
	for _, quer := range []string{"registry.CURRENT_USER", `Control Panel\Desktop`, `SetStringValue("WallpaperStyle", style)`, `SetStringValue("TileWallpaper", tile)`} {
		if !strings.Contains(codigo, quer) {
			t.Errorf("devia conter %q", quer)
		}
	}
	if n := strings.Count(codigo, "SetStringValue("); n != 2 {
		t.Errorf("devia escrever só os dois valores do estilo, escreve %d", n)
	}
	for _, proibido := range []string{"registry.USERS", "registry.LOCAL_MACHINE", "CreateKey", "DeleteKey", "DeleteValue", "SetDWordValue", "os.", "exec"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("menciona %q: dentro da sessão só se muda o papel de quem roda", proibido)
		}
	}
	if n := strings.Count(codigo, "procSystemParametersW.Call("); n != 1 {
		t.Errorf("devia chamar SystemParametersInfoW uma única vez, chama %d", n)
	}
	if !strings.Contains(codigo, "spiSetDeskWallpaper") {
		t.Error("a única ação do Windows é SPI_SETDESKWALLPAPER")
	}
}

func TestOSubcomandoDoPapelSoChamaAPaginaDeRegras(t *testing.T) {
	a := arquivoDoPapel(t, "cmd/agente/main.go")
	codigo := semComentarios(a)
	if !strings.Contains(codigo, `case "papel-de-parede":`) || !strings.Contains(codigo, "os.Exit(papel.Executar(args, pasta, papel.Aplicar))") {
		t.Error("o subcomando papel-de-parede tem que sair por papel.Executar, que valida o arquivo e o estilo")
	}
	if !strings.Contains(codigo, "servico.PastaDoPapel()") {
		t.Error("a pasta dos papéis vem de servico.PastaDoPapel")
	}
}

func TestOPedidoDoPapelNaoLevaTextoLivreDoServidor(t *testing.T) {
	a := arquivoDoPapel(t, "internal/acoes/papel.go")
	corpo := corpoDaFuncao(t, a, "argumentosDoPapel")
	if !strings.Contains(corpo, "p.ID, p.Acao, \"0\", p.Estilo, p.ImagemSHA256, strconv.FormatInt(p.ImagemTamanho, 10)") {
		t.Error("o executor recebe só: id, código, 0, estilo, SHA-256 e tamanho")
	}
	if strings.Contains(semComentarios(a), "p.Alvo") && !strings.Contains(corpoDaFuncao(t, a, "validarPapel"), "p.Alvo != \"\"") {
		t.Error("o pedido do papel não pode levar alvo")
	}
}
