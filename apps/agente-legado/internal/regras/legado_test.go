package regras

import (
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// The legacy agent (David, 2026-11-06) is a SEPARATE program for Windows 7 SP1 and Server 2008 R2, and it only does inventory. These tests
// keep it that way: it never imports the regular agent, it has none of the machinery of remote actions, health, repairs or shortcuts, and
// it never runs another program.

// The legacy agent must never depend on the regular agent (a different module, a different Go, a different set of features).
func TestOAgenteLegadoNaoImportaOAgenteComum(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		for _, imp := range importacoes(a) {
			if strings.HasPrefix(imp, "cybertec/agente/") || imp == "cybertec/agente" {
				t.Errorf("%s importa %q: o agente legado não pode depender do agente comum", a.caminho, imp)
			}
		}
	}
	bruto, err := os.ReadFile(filepath.Join(raiz, "go.mod"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(string(bruto), "module cybertec/agente-legado\n") {
		t.Errorf("o módulo do agente legado tem que se chamar cybertec/agente-legado")
	}
}

// Nothing of what the legacy agent leaves out may come back: no executor (so no program of the system is ever started), no WMI or COM,
// no shortcut, no people, no health, no remote actions. The words are looked for in the code, comments aside.
func TestOAgenteLegadoSoFazInventario(t *testing.T) {
	proibidos := []string{
		"os/exec", "exec.Command", "Win32_", "SWbemLocator", "IDispatch", "wbem", "CoCreateInstance", "ole32",
		"msinfo32", "sfc.exe", "dism.exe", "chkdsk", "netsh", "msiexec", "UsoClient", "QuietUninstallString",
		"InsecureSkipVerify", "acoes-remotas", "agente atalho", "pessoas informar",
	}
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		for _, p := range proibidos {
			if strings.Contains(codigo, p) {
				t.Errorf("%s menciona %q: o agente legado só faz inventário", a.caminho, p)
			}
		}
	}
	// No folder or file of those features exists.
	for _, pasta := range []string{"acoes", "atalho", "pessoas"} {
		if _, err := os.Stat(filepath.Join(raiz, "internal", pasta)); err == nil {
			t.Errorf("internal/%s existe: o agente legado não tem esse recurso", pasta)
		}
	}
	proibidoNoNome := regexp.MustCompile(`^(executor|saude|temperatura|reparos|desinstalar|msinfo|nfo|atalho|pessoas|programas_windows|servicos_executor|atualizacoes|com_windows)`)
	err := filepath.WalkDir(filepath.Join(raiz, "internal"), func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(p, ".go") {
			return err
		}
		base := filepath.Base(p)
		// The names of the removed features, at the start of the file name ("atualizacao", the self-update, is wanted; "atualizacoes", the Windows Update search, is not).
		if proibidoNoNome.MatchString(base) {
			t.Errorf("%s: arquivo de um recurso que o agente legado não tem", p)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// The legacy agent is built with Go 1.20, the last line that still runs on Windows 7 and Server 2008 R2 (docs/etapa-5.md, D8-legado).
// The `go` line is what keeps a newer feature of the language or of the library from slipping in unnoticed.
func TestOAgenteLegadoSeConstroiComGo120(t *testing.T) {
	bruto, err := os.ReadFile(filepath.Join(raiz, "go.mod"))
	if err != nil {
		t.Fatal(err)
	}
	texto := strings.ReplaceAll(string(bruto), "\r\n", "\n")
	if !strings.Contains(texto, "\ngo 1.20\n") {
		t.Errorf("o go.mod do agente legado tem que dizer `go 1.20`:\n%s", texto)
	}
	if strings.Contains(texto, "toolchain") {
		t.Errorf("o go.mod do agente legado não pode ter linha `toolchain`")
	}
}

// The reserve of roots (David, 2026-11-06) is exactly the four embedded public roots, read from files built into the program: no
// environment variable, no file on the disk, no extra root without this test being changed (and the David asking for it).
func TestAReservaDeRaizesEFixa(t *testing.T) {
	entradas, err := os.ReadDir(filepath.Join(raiz, "internal", "servidor", "raizes"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entradas) != 4 {
		t.Errorf("a pasta internal/servidor/raizes tem %d arquivos; são exatamente 4 raízes públicas (outra exige aprovação do David)", len(entradas))
	}
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		if a.caminho == arquivoDasRaizes {
			if !strings.Contains(a.fonte, "go:embed raizes/*.pem") {
				t.Errorf("%s deve ler as raízes só do que está embutido no programa", a.caminho)
			}
			for _, p := range []string{"os.Getenv", "os.ReadFile", "os.Open", "ioutil", "AppendCertsFromPEM", "SystemCertPool"} {
				if strings.Contains(codigo, p) {
					t.Errorf("%s usa %q: a reserva só pode vir dos arquivos embutidos", a.caminho, p)
				}
			}
		} else if strings.Contains(codigo, "raizesDeReserva") && a.caminho != "internal/servidor/servidor.go" {
			t.Errorf("%s usa a reserva de raízes: só o cliente do servidor pode", a.caminho)
		}
	}
}
