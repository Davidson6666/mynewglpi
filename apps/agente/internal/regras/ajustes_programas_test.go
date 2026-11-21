package regras

import (
	"regexp"
	"sort"
	"strings"
	"testing"
)

// The exception opened by the David on 2026-11-21 ("pode abrir a exceção pro agente", CLAUDE.md, section 3): for the Windows tweaks of
// packages, optional features, reserved storage and OneDrive, the executor may start
//
//   - powershell.exe from System32, with the four fixed switches and ONE script chosen from a fixed list of constants written in the file
//     (never a text from the server, never built from a text); the only thing that varies is the NAME of a package or feature, taken from
//     the fixed catalog, checked against a strict format and handed to the script through an environment variable, never inside it; and
//   - OneDriveSetup.exe from SysWOW64 or System32, with the single argument /uninstall.
//
// These rules keep the file inside that. A change here is a change of the approval and must show up in review.
const (
	arquivoDosAjustesPrograma = "internal/servico/ajustes_programas_windows.go"
	arquivoDosPlanos          = "internal/servico/ajustes_energia_windows.go"
)

// The only cmdlets the fixed scripts may use. Nothing that downloads, runs text, starts a program, deletes files or changes the policy of
// the shell is in this list.
var cmdletsPermitidos = map[string]bool{
	"Get-AppxPackage": true, "Remove-AppxPackage": true, "Get-AppxProvisionedPackage": true, "Remove-AppxProvisionedPackage": true,
	"Where-Object": true, "ForEach-Object": true, "Out-Null": true, "Get-WindowsOptionalFeature": true,
	"Enable-WindowsOptionalFeature": true, "Disable-WindowsOptionalFeature": true, "Set-WindowsReservedStorageState": true,
	"Get-Process": true, "Stop-Process": true,
}

func scriptsDoArquivo(t *testing.T) map[string]string {
	t.Helper()
	codigo := codigoDe(t, arquivoDosAjustesPrograma)
	r := map[string]string{}
	for _, m := range regexp.MustCompile("(?s)(script[A-Za-z]+)\\s*=\\s*`([^`]*)`").FindAllStringSubmatch(codigo, -1) {
		r[m[1]] = m[2]
	}
	return r
}

func TestOPowerShellSoRodaScriptsFixosComOsQuatroSwitches(t *testing.T) {
	codigo := codigoDe(t, arquivoDosAjustesPrograma)
	chamadas := regexp.MustCompile(`exec\.CommandContext\(([^)]*)\)`).FindAllStringSubmatch(codigo, -1)
	var formas []string
	for _, c := range chamadas {
		formas = append(formas, strings.Join(strings.Fields(c[1]), " "))
	}
	sort.Strings(formas)
	quer := []string{
		`ctx, caminho, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script`,
		`ctx, caminho, "/uninstall"`,
	}
	sort.Strings(quer)
	if strings.Join(formas, "|") != strings.Join(quer, "|") {
		t.Fatalf("as chamadas de programa fogem do combinado:\n%v\nqueria:\n%v", formas, quer)
	}
	for _, esperado := range []string{
		`filepath.Join(win, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")`,
		`filepath.Join(win, "SysWOW64", "OneDriveSetup.exe")`, `filepath.Join(win, "System32", "OneDriveSetup.exe")`,
		"windows.GetSystemWindowsDirectory()", `formatoDoNome = regexp.MustCompile("^[A-Za-z0-9._-]{1,80}$")`,
		"formatoDoNome.MatchString(alvo)", `"CYBERTEC_ALVO=" + alvo`,
	} {
		if !strings.Contains(strings.Join(strings.Fields(codigo), " "), esperado) {
			t.Errorf("falta %q", esperado)
		}
	}
	// The environment is built from nothing: the process never inherits the one of the service.
	if strings.Contains(codigo, "os.Environ") || strings.Contains(codigo, "os.Getenv") || strings.Contains(codigo, "cmd.Env = nil") {
		t.Error("o ambiente do PowerShell é montado do zero")
	}
	if !strings.Contains(codigo, "cmd.Env = []string{") {
		t.Error("o ambiente do PowerShell é fixo")
	}
}

func TestTodoPowerShellRecebeUmaConstanteScript(t *testing.T) {
	codigo := codigoDe(t, arquivoDosAjustesPrograma)
	scripts := scriptsDoArquivo(t)
	if len(scripts) < 8 {
		t.Fatalf("achei só %d scripts", len(scripts))
	}
	usados := map[string]bool{}
	semDefinicao := regexp.MustCompile(`func executarPowerShell\([^)]*\)`).ReplaceAllString(codigo, "")
	for _, m := range regexp.MustCompile(`executarPowerShell\((\w+),`).FindAllStringSubmatch(semDefinicao, -1) {
		if _, ok := scripts[m[1]]; !ok {
			t.Errorf("executarPowerShell(%s, ...): o primeiro argumento tem de ser uma das constantes script* do arquivo", m[1])
		}
		usados[m[1]] = true
	}
	for nome := range scripts {
		if !usados[nome] {
			t.Errorf("o script %s está escrito mas nunca usado", nome)
		}
	}
	// No call hands a text built at run time: the first argument is a constant (checked above) and the second is only the name.
	for _, m := range regexp.MustCompile(`executarPowerShell\(\w+, ([^)]*)\)`).FindAllStringSubmatch(semDefinicao, -1) {
		if m[1] != `""` && m[1] != "nome" && m[1] != "alvo" {
			t.Errorf("executarPowerShell(..., %s): o segundo argumento é só o nome (ou vazio)", m[1])
		}
	}
	if strings.Contains(codigo, "Sprintf") || strings.Contains(codigo, "fmt.") {
		t.Error("este arquivo não monta texto com formato")
	}
}

func TestOsScriptsFixosSoUsamOsCmdletsCombinados(t *testing.T) {
	for nome, texto := range scriptsDoArquivo(t) {
		for _, c := range regexp.MustCompile(`\b[A-Z][a-z]+-[A-Z][A-Za-z]+\b`).FindAllString(texto, -1) {
			if !cmdletsPermitidos[c] {
				t.Errorf("%s usa %s, que não está na lista combinada", nome, c)
			}
		}
		baixo := strings.ToLower(texto)
		for _, proibido := range []string{"invoke-", "iex", "start-process", "-encodedcommand", "downloadstring", "webclient", "net.", "curl", "wget",
			"set-executionpolicy", "remove-item", "set-content", "add-content", "out-file", "new-item", "reg ", "cmd", "&", "http", "```", "`",
			"mpcmdrun", "defender", "set-mppreference", "add-mppreference"} {
			if strings.Contains(baixo, proibido) {
				t.Errorf("%s contém %q", nome, proibido)
			}
		}
		// The only thing that varies is read from the environment, never concatenated.
		if strings.Contains(texto, "$env:") && !strings.Contains(texto, "$env:CYBERTEC_ALVO") {
			t.Errorf("%s lê uma variável de ambiente que não é a combinada", nome)
		}
	}
}

func TestOArquivoDosAjustesProgramaSoLeORegistroEPinaOQueRemove(t *testing.T) {
	codigo := codigoDe(t, arquivoDosAjustesPrograma)
	for _, proibido := range []string{"registry.CreateKey", "SetDWordValue", "SetStringValue", "DeleteValue", "DeleteKey", "registry.ALL_ACCESS",
		"registry.WRITE", "registry.SET_VALUE", "registry.CURRENT_USER", "registry.CLASSES_ROOT", "unsafe", "WTS", "LookupAccount", "user.Current",
		"CreateProcess", "ShellExecute", "taskkill", "cmd.exe", "wmic", "net/http", "os.RemoveAll", "os.Remove("} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o arquivo menciona %q", proibido)
		}
	}
	// The guard of OneDrive: nothing is removed while the user folders of a loaded profile are inside OneDrive.
	if !strings.Contains(codigo, "ErrPastasNoOneDrive") || !strings.Contains(strings.ToLower(codigo), "user shell folders") {
		t.Error("a remoção do OneDrive confere as pastas do usuário antes")
	}
	// The packages and features come only from the arguments of the engine (the fixed catalog): the file has no list of its own to widen.
	if strings.Contains(codigo, "Microsoft.") {
		t.Error("nomes de pacote ficam no catálogo, não neste arquivo")
	}
}

func TestOArquivoDeEnergiaSoUsaAsFuncoesDeEnergiaDoWindows(t *testing.T) {
	codigo := codigoDe(t, arquivoDosPlanos)
	for _, proibido := range []string{"os/exec", "exec.", "powercfg", "powershell", "cmd.exe", "CreateProcess", "ShellExecute", "net/http",
		"registry.", "SetDWordValue", "os.Remove", "WTS", "LookupAccount"} {
		if strings.Contains(strings.ToLower(codigo), strings.ToLower(proibido)) {
			t.Errorf("o arquivo de energia menciona %q: só a API de energia do Windows", proibido)
		}
	}
	var procs []string
	for _, m := range regexp.MustCompile(`NewProc\("(\w+)"\)`).FindAllStringSubmatch(codigo, -1) {
		procs = append(procs, m[1])
	}
	sort.Strings(procs)
	quer := "GetSystemPowerStatus,LocalFree,PowerDeleteScheme,PowerDuplicateScheme,PowerGetActiveScheme,PowerReadFriendlyName,PowerSetActiveScheme,PowerWriteFriendlyName"
	if strings.Join(procs, ",") != quer {
		t.Errorf("as funções chamadas mudaram: %v", procs)
	}
	// A plan is deleted in two places only: the undo (after its name proves that the tweak created it) and the roll-back of the plan this
	// very call just created (inside "desfazer := func()").
	if !strings.Contains(codigo, "nome != nomeDoPlano") || strings.Count(codigo, "procPowerDeleteScheme.Call(") != 2 ||
		!strings.Contains(codigo, "desfazer := func() { procPowerDeleteScheme.Call(") {
		t.Error("o plano só é apagado depois de conferir o nome que o ajuste deu (ou no desfazer do plano que acabou de ser criado)")
	}
}
