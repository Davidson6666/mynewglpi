//go:build windows

package servico

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

// Real Windows of the machine that runs the tests, without administrator rights: what is read-only is read; what needs rights is skipped.

// Every script is parsed by the PowerShell parser (nothing runs): a typo in a constant would only show on a customer machine otherwise.
func TestOsScriptsFixosTemSintaxeValida(t *testing.T) {
	win, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		t.Fatal(err)
	}
	ps := filepath.Join(win, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	scripts := map[string]string{
		"scriptListarApps": scriptListarApps, "scriptRemoverApp": scriptRemoverApp, "scriptListarRecursos": scriptListarRecursos,
		"scriptLigarRecurso": scriptLigarRecurso, "scriptDesligarRecurso": scriptDesligarRecurso,
		"scriptLigarReservado": scriptLigarReservado, "scriptDesligarReservado": scriptDesligarReservado, "scriptParaOneDrive": scriptParaOneDrive,
	}
	const analisar = `$e = $null; $t = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:CYBERTEC_SCRIPT_DO_TESTE, [ref]$t, [ref]$e); if ($e.Count -gt 0) { $e | ForEach-Object { $_.Message }; exit 1 }`
	for nome, script := range scripts {
		cmd := exec.Command(ps, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", analisar)
		cmd.Env = append(os.Environ(), "CYBERTEC_SCRIPT_DO_TESTE="+script)
		if saida, err := cmd.CombinedOutput(); err != nil {
			t.Errorf("%s não passa no analisador do PowerShell: %v\n%s", nome, err, saida)
		}
	}
}

func TestOPowerShellRecusaNomeForaDoFormatoSemRodarNada(t *testing.T) {
	for _, ruim := range []string{"a;b", "a b", "$(x)", "a|b", "..\\x", "x`y", "a'b", strings.Repeat("a", 81), "*"} {
		if _, err := executarPowerShell(scriptRemoverApp, ruim); err != errNomeForaDoFormato {
			t.Errorf("%q: erro %v, queria errNomeForaDoFormato", ruim, err)
		}
	}
}

func TestLeiturasReaisDoWindowsDosAjustesNaoFalham(t *testing.T) {
	w := &windowsWindows{}
	if _, err := w.ArmazenamentoReservado(); err != nil {
		t.Errorf("armazenamento reservado: %v", err)
	}
	if _, err := w.OneDriveInstalado(); err != nil {
		t.Errorf("OneDrive instalado: %v", err)
	}
	if _, err := pastasNoOneDrive(); err != nil {
		t.Errorf("pastas no OneDrive: %v", err)
	}
}

func TestLinhasIgnoraLinhasVaziasEEspacos(t *testing.T) {
	got := linhas("a\r\n\r\n  b  \n\nc")
	if strings.Join(got, ",") != "a,b,c" {
		t.Fatalf("%v", got)
	}
}

func TestPlanoDeEnergiaReal(t *testing.T) {
	p := planosWindows{}
	bateria, err := p.TemBateria()
	if err != nil {
		t.Fatal(err)
	}
	g, err := planoAtivo()
	if err != nil {
		t.Fatal(err)
	}
	nome, err := nomeDoPlanoDe(&g)
	if err != nil || nome == "" {
		t.Fatalf("nome do plano ativo %q: %v", nome, err)
	}
	if ativo, err := p.DesempenhoMaximoAtivo(); err != nil || ativo {
		t.Fatalf("o plano que o ajuste cria não está ativo nesta máquina (ativo=%v, erro=%v)", ativo, err)
	}
	if bateria {
		t.Skip("notebook: o ciclo de criar e apagar o plano não roda aqui")
	}
	anterior, criado, err := p.AtivarDesempenhoMaximo()
	if err != nil {
		t.Skipf("sem direito para criar plano de energia (precisa de administrador): %v", err)
	}
	// From here the plan exists: whatever happens, the previous plan comes back and ours is deleted.
	defer func() { _ = p.Restaurar(anterior, criado) }()
	if ativo, err := p.DesempenhoMaximoAtivo(); err != nil || !ativo {
		t.Fatalf("depois de ativar: ativo=%v erro=%v", ativo, err)
	}
	if err := p.Restaurar(anterior, criado); err != nil {
		t.Fatal(err)
	}
	if ativo, _ := p.DesempenhoMaximoAtivo(); ativo {
		t.Fatal("depois de restaurar o plano não pode continuar ativo")
	}
	atual, _ := planoAtivo()
	if atual.String() != anterior {
		t.Fatalf("o plano anterior %s deveria estar ativo, está %s", anterior, atual.String())
	}
	// A plan that does not carry our name is never deleted.
	if err := p.Restaurar("", anterior); err != nil {
		t.Fatalf("pedir para apagar um plano que não é nosso é ignorado, sem erro: %v", err)
	}
	if again, _ := planoAtivo(); again.String() != anterior {
		t.Fatal("o plano que não era nosso foi mexido")
	}
}

// The environment the agent builds from nothing is enough for the modules of the cmdlets to load (Appx, Dism): otherwise the scripts would
// fail only on a customer machine. Read-only commands, no administrator rights needed.
func TestOAmbienteMinimoCarregaOsModulosDosCmdlets(t *testing.T) {
	win, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		t.Fatal(err)
	}
	ps := filepath.Join(win, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	cmd := exec.Command(ps, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
		"(Get-Command Get-AppxPackage, Get-AppxProvisionedPackage, Get-WindowsOptionalFeature, Enable-WindowsOptionalFeature, Set-WindowsReservedStorageState, Get-Process, Stop-Process).Count; Get-AppxPackage | Select-Object -First 1 | ForEach-Object { $_.Name }")
	cmd.Env = []string{
		"SystemRoot=" + win, "windir=" + win, "PATH=" + filepath.Join(win, "System32"),
		"TEMP=" + filepath.Join(win, "Temp"), "TMP=" + filepath.Join(win, "Temp"), "CYBERTEC_ALVO=",
	}
	saida, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("com o ambiente mínimo o PowerShell falhou: %v\n%s", err, saida)
	}
	ls := linhas(string(saida))
	if len(ls) < 2 || ls[0] != "7" {
		t.Fatalf("os sete cmdlets deviam carregar e o Get-AppxPackage devolver um nome: %q", ls)
	}
}
