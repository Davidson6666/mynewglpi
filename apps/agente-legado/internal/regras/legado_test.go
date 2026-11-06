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

// The kit of the legacy agent is made of plain batch files: the PowerShell of Windows 7 and Server 2008 R2 is version 2.0, which has none of
// what the kit of the regular agent uses ($PSScriptRoot, Get-FileHash, Test-NetConnection). The templates are read here; the real kit is
// made from them by scripts/montar-kit-legado.mjs (which fills the two SHA-256 sums and writes the lines with CR LF).
func TestOKitDoAgenteLegadoNaoUsaPowerShell(t *testing.T) {
	for _, nome := range []string{"INSTALAR.bat", "REMOVER.bat"} {
		bruto, err := os.ReadFile(filepath.Join(raiz, "kit-producao", nome))
		if err != nil {
			t.Fatal(err)
		}
		// Only the commands count: the remarks (rem) may say what the file does NOT use.
		var comandos []string
		for _, l := range strings.Split(strings.ReplaceAll(string(bruto), "\r\n", "\n"), "\n") {
			if !strings.HasPrefix(strings.ToLower(strings.TrimSpace(l)), "rem ") {
				comandos = append(comandos, l)
			}
		}
		texto := strings.ToLower(strings.Join(comandos, "\n"))
		for _, p := range []string{"powershell", "get-filehash", "test-netconnection", "$psscriptroot", "invoke-webrequest", "start-process"} {
			if strings.Contains(texto, p) {
				t.Errorf("%s menciona %q: o PowerShell 2.0 do Windows 7 não tem isso", nome, p)
			}
		}
		// No block between parentheses: the folder of the kit may have parentheses in its name ("Program Files (x86)") and would break it.
		for i, linha := range strings.Split(strings.ReplaceAll(string(bruto), "\r\n", "\n"), "\n") {
			l := strings.TrimSpace(linha)
			if !strings.HasPrefix(strings.ToLower(l), "rem ") && (strings.HasSuffix(l, "(") || l == ")" || strings.HasPrefix(l, ") else")) {
				t.Errorf("%s:%d usa bloco entre parênteses: %q (use goto)", nome, i+1, l)
			}
		}
		// Administrator: checked with `net session` (exists on Windows 7), and said in plain words when missing.
		if !strings.Contains(texto, "net session") || !strings.Contains(texto, "administrador") {
			t.Errorf("%s deve conferir se está como administrador e dizer como proceder", nome)
		}
		// The program of the right word size: 64 bits on a 64-bit Windows (also when this window is a 32-bit one), 32 bits otherwise.
		for _, p := range []string{"processor_architecture", "processor_architew6432", `set "arq=386"`, `set "arq=amd64"`, "agente-legado-%arq%.exe"} {
			if !strings.Contains(texto, p) {
				t.Errorf("%s não escolhe o programa pelo tamanho da palavra do Windows (falta %q)", nome, p)
			}
		}
	}
	instalar, err := os.ReadFile(filepath.Join(raiz, "kit-producao", "INSTALAR.bat"))
	if err != nil {
		t.Fatal(err)
	}
	texto := strings.ToLower(string(instalar))
	// The sum is conferred with certutil (on Windows 7 since the Service Pack 1) against a value written in the kit, and the file is refused when different.
	for _, p := range []string{"certutil -hashfile", "sha256", "@@soma_amd64@@", "@@soma_386@@", "@@servidor@@", "--perguntar"} {
		if !strings.Contains(texto, p) {
			t.Errorf("INSTALAR.bat deve conter %q", p)
		}
	}
	// The installation code is never on the command line (it would be visible to other processes): the program asks for it.
	if strings.Contains(texto, "--codigo") {
		t.Error("INSTALAR.bat passa o código na linha de comando: ele fica visível para outros processos; o programa pergunta")
	}
}
