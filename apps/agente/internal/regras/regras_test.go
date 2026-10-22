package regras

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// raiz is the agent module's root (apps/agente).
const raiz = "../.."

type arquivoGo struct {
	caminho string // relative, with forward slashes
	fonte   string
	ast     *ast.File
}

// codigoDeProducao returns every non-test .go file of the module, parsed.
func codigoDeProducao(t *testing.T) []arquivoGo {
	t.Helper()
	var r []arquivoGo
	err := filepath.WalkDir(raiz, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel0, _ := filepath.Rel(raiz, p)
		if d.IsDir() && filepath.ToSlash(rel0) == "ferramentas" {
			// Test tools (a TLS proxy for the test machine): never part of the agent, and a test
			// below makes sure the agent does not import them.
			return filepath.SkipDir
		}
		if d.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
			return nil
		}
		bruto, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		f, err := parser.ParseFile(token.NewFileSet(), p, bruto, parser.ParseComments)
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(raiz, p)
		r = append(r, arquivoGo{filepath.ToSlash(rel), string(bruto), f})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(r) < 8 {
		t.Fatalf("achei só %d arquivos de produção: o teste não está lendo o código certo", len(r))
	}
	return r
}

// semComentarios removes comments so a rule is checked against code, not against prose.
func semComentarios(a arquivoGo) string {
	linhas := strings.Split(a.fonte, "\n")
	for _, g := range a.ast.Comments {
		_ = g
	}
	var b strings.Builder
	for _, l := range linhas {
		if i := strings.Index(l, "//"); i >= 0 && !strings.Contains(l[:i], `"`) {
			l = l[:i]
		}
		b.WriteString(l)
		b.WriteByte('\n')
	}
	return b.String()
}

func importacoes(a arquivoGo) []string {
	var r []string
	for _, i := range a.ast.Imports {
		p, _ := strconv.Unquote(i.Path.Value)
		r = append(r, p)
	}
	return r
}

// ---------- The agent never listens ----------

func TestOAgenteNaoAbrePortaNenhuma(t *testing.T) {
	proibidos := []string{
		".Listen(", "ListenAndServe", "ListenPacket", "ListenTCP", "ListenUDP", "ListenIP", "ListenUnix",
		"http.Serve(", "http.Server", "httptest", "rpc.", "windows.Bind", "windows.Listen", "windows.Socket(",
		"windows.WSAStartup", "windows.Accept", "NewTCPListener",
	}
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		for _, p := range proibidos {
			if strings.Contains(codigo, p) {
				t.Errorf("%s usa %q: o agente não escuta em nenhuma porta", a.caminho, p)
			}
		}
	}
}

// ---------- One network door ----------

func TestSoUmPacoteFalaComARede(t *testing.T) {
	const porta = "internal/servidor/servidor.go"
	redes := map[string]bool{"net": true, "net/http": true, "net/url": false, "crypto/tls": true, "net/rpc": true,
		"net/smtp": true, "net/textproto": true, "net/http/httputil": true, "net/http/httptrace": true, "golang.org/x/net": true}
	for _, a := range codigoDeProducao(t) {
		for _, imp := range importacoes(a) {
			if redes[imp] && a.caminho != porta {
				t.Errorf("%s importa %q: só %s pode falar com a rede (é o cliente que só disca para o servidor configurado)", a.caminho, imp, porta)
			}
		}
	}
}

func TestNenhumAtalhoParaConexaoSemOGuardiao(t *testing.T) {
	proibidos := []string{"http.Get(", "http.Post(", "http.PostForm(", "http.Head(", "http.DefaultClient", "http.DefaultTransport",
		"net.Dial(", "net.DialTimeout(", "net.LookupHost", "net.LookupIP", "net.ResolveTCPAddr", "ProxyFromEnvironment",
		"ProxyURL", "windows.Connect", "windows.WSA"}
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		for _, p := range proibidos {
			if strings.Contains(codigo, p) {
				t.Errorf("%s usa %q: toda conexão passa pelo cliente de internal/servidor", a.caminho, p)
			}
		}
	}
}

func TestSoHTTPSNoCodigo(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		for _, linha := range strings.Split(semComentarios(a), "\n") {
			if strings.Contains(strings.ToLower(linha), `"http://`) || strings.Contains(strings.ToLower(linha), "`http://") {
				t.Errorf("%s: endereço http:// no código: %s", a.caminho, strings.TrimSpace(linha))
			}
		}
	}
}

// ---------- Certificate verification ----------

func TestNaoHaComoDesligarNemTrocarAVerificacaoDoCertificado(t *testing.T) {
	// Built from pieces so that this very file does not trip the rule if it is ever scanned.
	proibidos := []string{"Insecure" + "SkipVerify", "VerifyPeer" + "Certificate", "VerifyConnection", "GetClientCertificate",
		"Certificates:", "NameToCertificate", "tls.Client(", "tls.Dial", "x509.NewCertPool", "SystemCertPool",
		"AppendCertsFromPEM", "CurvePreferences", "MaxVersion", "CipherSuites", "SessionTicketsDisabled"}
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		for _, p := range proibidos {
			if strings.Contains(codigo, p) {
				t.Errorf("%s usa %q: a verificação do certificado não pode ser alterada", a.caminho, p)
			}
		}
	}
}

func TestRaizesPropriasSoExistemComoParametroPrivadoDeTeste(t *testing.T) {
	// RootCAs may appear only in the client constructor, and the exported constructor must pass nil.
	var achou bool
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		if strings.Contains(codigo, "RootCAs") {
			if a.caminho != "internal/servidor/servidor.go" {
				t.Errorf("%s usa RootCAs", a.caminho)
			}
			achou = true
		}
		if a.caminho == "internal/servidor/servidor.go" && !strings.Contains(codigo, "return novo(base, versaoDoAgente, nil)") {
			t.Error("o construtor exportado do cliente deve passar nil (raízes do sistema)")
		}
	}
	if !achou {
		t.Error("não achei o ponto onde as raízes são definidas: o teste precisa ser atualizado")
	}
}

func TestNenhumaConfiguracaoPorVariavelDeAmbiente(t *testing.T) {
	// An environment variable can turn a service's behavior around without anyone seeing it. The
	// agent reads none: the address is in config.json (administrators only), everything else is fixed.
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		for _, p := range []string{"os.Getenv", "os.LookupEnv", "os.Environ", "os.ExpandEnv", "syscall.Getenv"} {
			if strings.Contains(codigo, p) {
				t.Errorf("%s usa %q", a.caminho, p)
			}
		}
	}
}

// ---------- No external programs, no reading of forbidden data (docs/etapa-5.md, D4 and D5) ----------

func TestNenhumProgramaExternoNemShell(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		for _, imp := range importacoes(a) {
			if imp == "os/exec" || imp == "plugin" || imp == "unsafe" && a.caminho != "internal/segredo/dpapi_windows.go" &&
				a.caminho != "internal/impressao/fonte_windows.go" && a.caminho != "internal/servico/servico_windows.go" {
				t.Errorf("%s importa %q", a.caminho, imp)
			}
		}
		codigo := strings.ToLower(semComentarios(a))
		for _, p := range []string{"powershell", "cmd.exe", "wmic", "exec.command", "shellexecute", "createprocess", "winexec"} {
			if strings.Contains(codigo, p) {
				t.Errorf("%s menciona %q", a.caminho, p)
			}
		}
	}
}

// In step 2 there is no collection at all. These names belong to later steps and each one needs
// its own approval: when a collector is written (step 3), the person who writes it must change
// this list on purpose, which makes the addition visible in review.
func TestNaoHaColetaNoPasso2(t *testing.T) {
	proibidos := []string{
		// processes, users, sessions
		"CreateToolhelp32Snapshot", "EnumProcesses", "Process32", "NetUserEnum", "NetLocalGroup", "NetGroup",
		"WTSEnumerate", "WTSQuery", "LookupAccountName", "quser",
		// hardware / software / services inventory
		"Win32_", "wbem", "CoCreateInstance", "ole32", "GetLogicalDrives", "GetDiskFreeSpace", "GlobalMemoryStatus",
		"EnumServicesStatus", "ListServices", `CurrentVersion\Uninstall`, "GetTickCount", "GetAdaptersAddresses",
		"GetAdaptersInfo", "GetIfTable",
		// browsers, mail, secrets, files of the user
		"Chrome", "Firefox", "Edge", "Login Data", "Cookies", "History", `\Users\`, "AppData", "Documents", "Recent",
		"wlan", "netsh", "Credential", "LsaRetrievePrivateData", "SAM",
		// AnyDesk (step 3, D5)
		"AnyDesk", "anydesk", "service.conf", "system.conf", "--get-id", "--set-password", "--with-password",
		"--remove-password", "--add-profile", "--set-auth", "ad.anynet",
		// screen, keyboard, camera
		"GetAsyncKeyState", "SetWindowsHookEx", "BitBlt", "CaptureScreen", "WebCam",
	}
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		for _, p := range proibidos {
			if strings.Contains(codigo, p) {
				t.Errorf("%s menciona %q: coleta é do passo 3 e precisa de aprovação própria", a.caminho, p)
			}
		}
	}
}

// What the fingerprint reads is exactly this and nothing more.
func TestAImpressaoLeSoOMachineGuidEOSMBIOS(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		if a.caminho != "internal/impressao/fonte_windows.go" {
			if strings.Contains(semComentarios(a), "registry.") {
				t.Errorf("%s lê o registro: só a fonte da impressão pode", a.caminho)
			}
			continue
		}
		codigo := semComentarios(a)
		if strings.Count(codigo, "registry.OpenKey") != 1 || strings.Count(codigo, "GetStringValue") != 1 ||
			!strings.Contains(codigo, `"MachineGuid"`) || !strings.Contains(codigo, `SOFTWARE\Microsoft\Cryptography`) {
			t.Error("a fonte da impressão deve ler só HKLM\\SOFTWARE\\Microsoft\\Cryptography\\MachineGuid")
		}
	}
}

// ---------- Dependencies ----------

func TestSoUmaDependenciaAprovada(t *testing.T) {
	bruto, err := os.ReadFile(filepath.Join(raiz, "go.mod"))
	if err != nil {
		t.Fatal(err)
	}
	var requer []string
	emBloco := false
	for _, l := range strings.Split(string(bruto), "\n") {
		l = strings.TrimSpace(l)
		switch {
		case l == "require (":
			emBloco = true
		case l == ")":
			emBloco = false
		case strings.HasPrefix(l, "require "):
			requer = append(requer, strings.Fields(l)[1])
		case emBloco && l != "":
			requer = append(requer, strings.Fields(l)[0])
		case strings.HasPrefix(l, "replace"):
			t.Errorf("replace no go.mod: %s", l)
		}
	}
	sort.Strings(requer)
	if len(requer) != 1 || requer[0] != "golang.org/x/sys" {
		t.Errorf("dependências do módulo: %v (só golang.org/x/sys está aprovada; outra precisa de aprovação do David)", requer)
	}
	if _, err := os.Stat(filepath.Join(raiz, "go.sum")); err != nil {
		t.Error("falta o go.sum")
	}
	if !strings.Contains(string(bruto), "go 1.27.3") {
		t.Error("go.mod deve fixar go 1.27.3")
	}
}

func TestImportacoesDeFora(t *testing.T) {
	permitidos := map[string]bool{"golang.org/x/sys/windows": true, "golang.org/x/sys/windows/svc": true,
		"golang.org/x/sys/windows/svc/mgr": true, "golang.org/x/sys/windows/registry": true}
	for _, a := range codigoDeProducao(t) {
		for _, imp := range importacoes(a) {
			if strings.Contains(strings.SplitN(imp, "/", 2)[0], ".") && !strings.HasPrefix(imp, "cybertec/") && !permitidos[imp] {
				t.Errorf("%s importa %q, que não está aprovado", a.caminho, imp)
			}
		}
	}
}

// ---------- Secrets ----------

func TestNenhumSegredoNoCodigo(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		for _, padrao := range []string{"cba_A", "cba_B", "BEGIN PRIVATE KEY", "BEGIN RSA", "password=", "senha="} {
			if strings.Contains(codigo, padrao) {
				t.Errorf("%s parece conter um segredo (%q)", a.caminho, padrao)
			}
		}
	}
}

// The test tools are not part of the agent: nothing in the agent may import them.
func TestOAgenteNaoImportaAsFerramentasDeTeste(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		for _, imp := range importacoes(a) {
			if strings.Contains(imp, "/ferramentas") {
				t.Errorf("%s importa %q", a.caminho, imp)
			}
		}
	}
}
