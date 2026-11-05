//go:build windows

package servico

import (
	"context"
	"errors"
	"os/exec"
	"path/filepath"
	"regexp"

	"golang.org/x/sys/windows"
)

// This is, with msinfo_windows.go, one of the TWO files of the agent that start another program (David, 2026-11-05; CLAUDE.md,
// section 3, "Exceção ampliada"). The rules test (internal/regras/programas_test.go) keeps it from growing:
//
//   - rodarDoSistema starts ONE of seven programs of the System32 folder, chosen by a fixed name from the list below, with arguments
//     that are literals written in the functions of this file. No text from the server is ever an argument.
//   - rodarDesinstalador starts the silent uninstaller that a program declared for ITSELF in the machine's registry (already checked by
//     acoes.PlanoDeDesinstalacao: a program folder, a plain .exe, no shell, no script). The server only sends the program's NAME.
//   - nothing here uses a shell, a script, the environment or a search path.
//
// The output of a program is thrown away: results go back as codes and numbers, never as the text a program printed.
const (
	programaSfc     = "sfc.exe"
	programaDism    = "dism.exe"
	programaChkdsk  = "chkdsk.exe"
	programaNetsh   = "netsh.exe"
	programaUso     = "UsoClient.exe"
	programaMsiexec = "msiexec.exe"
)

// programasDoSistema is the whole list of programs the executor may start from System32.
var programasDoSistema = map[string]bool{
	programaSfc: true, programaDism: true, programaChkdsk: true, programaNetsh: true, programaUso: true, programaMsiexec: true,
}

var formatoDoVolume = regexp.MustCompile(`^[A-Za-z]:$`)

// rodarDoSistema runs a program of the System32 folder and returns its exit code. An error means it did not run to the end: it could
// not be started, or the context ended (the program is then killed).
func rodarDoSistema(ctx context.Context, nome string, args ...string) (int, error) {
	if !programasDoSistema[nome] {
		return -1, errors.New("programa fora da lista")
	}
	win, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		return -1, err
	}
	caminho := filepath.Join(win, "System32", nome)
	return terminar(ctx, exec.CommandContext(ctx, caminho, args...))
}

// rodarDesinstalador runs the silent uninstaller a program declared for itself. The caller has already refused anything but a plain
// .exe in a program folder; no shell is involved.
func rodarDesinstalador(ctx context.Context, programa string, args []string) (int, error) {
	return terminar(ctx, exec.CommandContext(ctx, programa, args...))
}

func terminar(ctx context.Context, cmd *exec.Cmd) (int, error) {
	err := cmd.Run()
	if ctx.Err() != nil {
		return -1, ctx.Err()
	}
	if err == nil {
		return 0, nil
	}
	var saiu *exec.ExitError
	if errors.As(err, &saiu) {
		return saiu.ExitCode(), nil
	}
	return -1, err
}

// ---------- the fixed commands (literal arguments) ----------

func executarSfc(ctx context.Context) (int, error) {
	return rodarDoSistema(ctx, programaSfc, "/scannow")
}

func executarDism(ctx context.Context) (int, error) {
	return rodarDoSistema(ctx, programaDism, "/Online", "/Cleanup-Image", "/RestoreHealth")
}

// executarChkdsk checks the Windows disk read only ("/scan" is the online scan: it fixes nothing). The volume is the one Windows is on,
// "C:", taken from the system folder and checked to be a drive letter.
func executarChkdsk(ctx context.Context, volume string) (int, error) {
	if !formatoDoVolume.MatchString(volume) {
		return -1, errors.New("volume fora do formato")
	}
	return rodarDoSistema(ctx, programaChkdsk, volume, "/scan")
}

func executarWinsockReset(ctx context.Context) (int, error) {
	return rodarDoSistema(ctx, programaNetsh, "winsock", "reset")
}

func executarIPReset(ctx context.Context) (int, error) {
	return rodarDoSistema(ctx, programaNetsh, "int", "ip", "reset")
}

func executarBuscaDeAtualizacoes(ctx context.Context) (int, error) {
	return rodarDoSistema(ctx, programaUso, "StartScan")
}

// executarMsiexecDesinstalar removes an MSI product by its product code (checked to be a GUID in braces by the caller).
func executarMsiexecDesinstalar(ctx context.Context, produto string) (int, error) {
	return rodarDoSistema(ctx, programaMsiexec, "/x", produto, "/qn", "/norestart")
}
