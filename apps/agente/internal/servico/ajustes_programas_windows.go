//go:build windows

package servico

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/ajustes"
)

// The tweaks that need more than the registry: packages of the Store, optional features of Windows, reserved storage and OneDrive
// (David, 2026-11-21: "pode abrir a exceção pro agente"; CLAUDE.md, section 3). This is the ONE file of the agent that starts
// powershell.exe, and it starts it in ONE way only (locked by internal/regras/ajustes_programas_test.go):
//
//   - powershell.exe of System32, switches -NoLogo -NoProfile -NonInteractive -Command, and ONE script taken from the constants below.
//     Nothing from the server, and nothing built at run time, is ever a script.
//   - the only thing that varies is the NAME of a package or an optional feature. It comes from the fixed catalog of internal/ajustes,
//     is checked against a strict format, and reaches the script through the environment variable CYBERTEC_ALVO, never inside the text.
//   - the environment of the process is built from nothing (it does not inherit the one of the service).
//   - the scripts use only the cmdlets of a short list (a test reads them).
//   - OneDriveSetup.exe of Windows is started with the single argument /uninstall, only after the user folders were checked.
//
// The output of PowerShell is read here (names and states, never kept or sent); a failure becomes an error code, never its text.

const (
	limiteDoPowerShell = 25 * time.Minute
	limiteDoOneDrive   = 10 * time.Minute
	limiteDaSaida      = 1 << 20
)

// The package and feature names have this format (checked even though they come from the fixed catalog).
var formatoDoNome = regexp.MustCompile("^[A-Za-z0-9._-]{1,80}$")

var errNomeForaDoFormato = errors.New("nome fora do formato")
var errPowerShell = errors.New("o PowerShell não terminou bem")
var errOneDriveSemSetup = errors.New("não achei o desinstalador do OneDrive")

// The fixed scripts. Each is one line of PowerShell.
const (
	// Names of the packages installed for any user, then of the ones provisioned for new users.
	scriptListarApps = `Get-AppxPackage -AllUsers | ForEach-Object { $_.Name }; Get-AppxProvisionedPackage -Online | ForEach-Object { $_.DisplayName }`
	// Removes the package named in the environment for every user, then from the image.
	scriptRemoverApp = `$n = $env:CYBERTEC_ALVO; Get-AppxPackage -AllUsers -Name $n | Remove-AppxPackage -AllUsers -ErrorAction Stop; Get-AppxProvisionedPackage -Online | Where-Object { $_.DisplayName -eq $n } | Remove-AppxProvisionedPackage -Online -ErrorAction Stop | Out-Null`
	// "Name=State" of every optional feature (the state names are the same in every language of Windows).
	scriptListarRecursos  = `Get-WindowsOptionalFeature -Online | ForEach-Object { $_.FeatureName + '=' + $_.State }`
	scriptLigarRecurso    = `Enable-WindowsOptionalFeature -Online -FeatureName $env:CYBERTEC_ALVO -All -NoRestart -ErrorAction Stop | Out-Null`
	scriptDesligarRecurso = `Disable-WindowsOptionalFeature -Online -FeatureName $env:CYBERTEC_ALVO -NoRestart -ErrorAction Stop | Out-Null`
	// Reserved storage (the state is read from the registry, below).
	scriptLigarReservado    = `Set-WindowsReservedStorageState -State Enabled`
	scriptDesligarReservado = `Set-WindowsReservedStorageState -State Disabled`
	// Ends the OneDrive process of every user before the uninstaller runs.
	scriptParaOneDrive = `Get-Process -Name OneDrive -ErrorAction SilentlyContinue | Stop-Process -Force`
)

// limitada keeps at most limiteDaSaida bytes of what a program prints.
type limitada struct{ b bytes.Buffer }

func (l *limitada) Write(p []byte) (int, error) {
	if falta := limiteDaSaida - l.b.Len(); falta > 0 {
		if len(p) > falta {
			l.b.Write(p[:falta])
		} else {
			l.b.Write(p)
		}
	}
	return len(p), nil
}

// executarPowerShell runs one of the fixed scripts above and returns what it printed. alvo is the name of the package or feature (empty
// when the script has none).
func executarPowerShell(script string, alvo string) (string, error) {
	if alvo != "" && !formatoDoNome.MatchString(alvo) {
		return "", errNomeForaDoFormato
	}
	win, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		return "", err
	}
	caminho := filepath.Join(win, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	ctx, cancelar := context.WithTimeout(context.Background(), limiteDoPowerShell)
	defer cancelar()
	cmd := exec.CommandContext(ctx, caminho, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Env = []string{
		"SystemRoot=" + win, "windir=" + win, "PATH=" + filepath.Join(win, "System32"),
		"TEMP=" + filepath.Join(win, "Temp"), "TMP=" + filepath.Join(win, "Temp"), "CYBERTEC_ALVO=" + alvo,
	}
	var saida limitada
	cmd.Stdout = &saida
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", errPowerShell
	}
	return saida.b.String(), nil
}

// windowsWindows is the implementation of ajustes.Windows for the executor. It reads the whole list of packages and of features ONCE
// per action (and again after it changes something), because each read is a PowerShell run of a few seconds.
type windowsWindows struct {
	apps     map[string]bool
	recursos map[string]string
}

var _ ajustes.Windows = (*windowsWindows)(nil)

func linhas(texto string) []string {
	var r []string
	for _, l := range strings.Split(texto, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			r = append(r, l)
		}
	}
	return r
}

func (w *windowsWindows) carregarApps() error {
	if w.apps != nil {
		return nil
	}
	saida, err := executarPowerShell(scriptListarApps, "")
	if err != nil {
		return err
	}
	w.apps = map[string]bool{}
	for _, l := range linhas(saida) {
		w.apps[l] = true
	}
	return nil
}

func (w *windowsWindows) AppInstalado(nome string) (bool, error) {
	if err := w.carregarApps(); err != nil {
		return false, err
	}
	return w.apps[nome], nil
}

func (w *windowsWindows) RemoverApp(nome string) error {
	w.apps = nil
	_, err := executarPowerShell(scriptRemoverApp, nome)
	return err
}

func (w *windowsWindows) carregarRecursos() error {
	if w.recursos != nil {
		return nil
	}
	saida, err := executarPowerShell(scriptListarRecursos, "")
	if err != nil {
		return err
	}
	w.recursos = map[string]string{}
	for _, l := range linhas(saida) {
		if nome, estado, ok := strings.Cut(l, "="); ok {
			w.recursos[nome] = estado
		}
	}
	return nil
}

func (w *windowsWindows) RecursoAtivo(nome string) (bool, bool, error) {
	if err := w.carregarRecursos(); err != nil {
		return false, false, err
	}
	estado, existe := w.recursos[nome]
	return estado == "Enabled" || estado == "EnablePending", existe, nil
}

func (w *windowsWindows) DefinirRecurso(nome string, ativo bool) error {
	w.recursos = nil
	if ativo {
		_, err := executarPowerShell(scriptLigarRecurso, nome)
		return err
	}
	_, err := executarPowerShell(scriptDesligarRecurso, nome)
	return err
}

// ArmazenamentoReservado reads ShippedWithReserves (1 = on). A machine without the value is taken as "on", the default of Windows.
func (w *windowsWindows) ArmazenamentoReservado() (bool, error) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\ReserveManager`, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if errors.Is(err, registry.ErrNotExist) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	defer k.Close()
	n, _, err := k.GetIntegerValue("ShippedWithReserves")
	if errors.Is(err, registry.ErrNotExist) {
		return true, nil
	}
	return n != 0, err
}

func (w *windowsWindows) DefinirArmazenamentoReservado(ativo bool) error {
	if ativo {
		_, err := executarPowerShell(scriptLigarReservado, "")
		return err
	}
	_, err := executarPowerShell(scriptDesligarReservado, "")
	return err
}

// ---------- OneDrive ----------

const chaveDoDesinstaladorDoOneDrive = `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\OneDriveSetup.exe`

func chaveExiste(raiz registry.Key, caminho string, visao uint32) (bool, error) {
	k, err := registry.OpenKey(raiz, caminho, registry.QUERY_VALUE|visao)
	if errors.Is(err, registry.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	k.Close()
	return true, nil
}

// OneDriveInstalado looks for the uninstall entry of OneDrive: the one of the machine (both views) and the one of each loaded profile.
func (w *windowsWindows) OneDriveInstalado() (bool, error) {
	for _, visao := range []uint32{registry.WOW64_64KEY, registry.WOW64_32KEY} {
		ok, err := chaveExiste(registry.LOCAL_MACHINE, chaveDoDesinstaladorDoOneDrive, visao)
		if err != nil || ok {
			return ok, err
		}
	}
	sids, err := perfisWindows{}.Carregados()
	if err != nil {
		return false, err
	}
	for _, sid := range sids {
		ok, err := chaveExiste(registry.USERS, sid+`\`+chaveDoDesinstaladorDoOneDrive, registry.WOW64_64KEY)
		if err != nil || ok {
			return ok, err
		}
	}
	return false, nil
}

// pastasNoOneDrive says whether the Desktop, the personal folder or the Pictures of a loaded profile are inside the OneDrive folder.
func pastasNoOneDrive() (bool, error) {
	sids, err := perfisWindows{}.Carregados()
	if err != nil {
		return false, err
	}
	for _, sid := range sids {
		k, err := registry.OpenKey(registry.USERS, sid+`\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders`, registry.QUERY_VALUE|registry.WOW64_64KEY)
		if errors.Is(err, registry.ErrNotExist) {
			continue
		}
		if err != nil {
			return false, err
		}
		for _, nome := range []string{"Desktop", "Personal", "My Pictures"} {
			caminho, _, err := k.GetStringValue(nome)
			if err == nil && strings.Contains(strings.ToLower(caminho), "onedrive") {
				k.Close()
				return true, nil
			}
		}
		k.Close()
	}
	return false, nil
}

// RemoverOneDrive removes OneDrive: refuses first if the user folders are inside it, ends its process, then runs the uninstaller of Windows.
func (w *windowsWindows) RemoverOneDrive() error {
	dentro, err := pastasNoOneDrive()
	if err != nil {
		return err
	}
	if dentro {
		return ajustes.ErrPastasNoOneDrive
	}
	win, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		return err
	}
	caminho := filepath.Join(win, "SysWOW64", "OneDriveSetup.exe") // 64-bit Windows
	if _, err := os.Stat(caminho); err != nil {
		caminho = filepath.Join(win, "System32", "OneDriveSetup.exe") // 32-bit Windows
		if _, err := os.Stat(caminho); err != nil {
			return errOneDriveSemSetup
		}
	}
	if _, err := executarPowerShell(scriptParaOneDrive, ""); err != nil {
		return err
	}
	ctx, cancelar := context.WithTimeout(context.Background(), limiteDoOneDrive)
	defer cancelar()
	if err := exec.CommandContext(ctx, caminho, "/uninstall").Run(); err != nil {
		return errPowerShell
	}
	return nil
}
