//go:build windows

package servico

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"

	"cybertec/agente/internal/acoes"
)

// This is the ONLY file of the agent that starts another program, and it starts ONE: the msinfo32 that comes with Windows, to write
// the system report of the machine (a .nfo file). David opened this exception on 2026-10-30 (CLAUDE.md, section 3); the rules test
// (internal/regras/msinfo_test.go) keeps it from growing: one call, the program from the System32 folder, the two arguments
// below, nothing else.
const (
	programaMsinfo = "msinfo32.exe"
	pastaDoSistema = "System32"
	// LimiteDoMsinfo is how long the executor lets msinfo32 work. As SYSTEM it took 631 s (10.5 min) on 2026-10-30; 12 min leaves margin.
	LimiteDoMsinfo = 12 * time.Minute
	// tetoDoNfo is the largest report accepted (the server refuses more once expanded).
	tetoDoNfo = 256 << 20
)

// caminhoDoMsinfo is %SystemRoot%\System32\msinfo32.exe, built from the system folder (never from the environment of the caller).
func caminhoDoMsinfo() (string, error) {
	win, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		return "", err
	}
	return filepath.Join(win, pastaDoSistema, programaMsinfo), nil
}

// caminhoDoNfoValido accepts only <data folder>\nfo\<UUID>.nfo: the executor never writes anywhere else.
func caminhoDoNfoValido(caminho string) error {
	if !filepath.IsAbs(caminho) || filepath.Clean(caminho) != caminho {
		return errors.New("caminho do nfo fora do combinado")
	}
	nome := filepath.Base(caminho)
	if !strings.HasSuffix(nome, ".nfo") || !acoes.IDValido(strings.TrimSuffix(nome, ".nfo")) ||
		!strings.EqualFold(filepath.Base(filepath.Dir(caminho)), "nfo") {
		return errors.New("caminho do nfo fora do combinado")
	}
	return nil
}

// GerarNfoEm runs msinfo32 to write the report to `caminho`, waits for the file to stop growing and returns its size. On any
// failure (including the time limit) the partial file is removed.
func GerarNfoEm(ctx context.Context, caminho string, limite time.Duration) (tamanho int64, err error) {
	if err := caminhoDoNfoValido(caminho); err != nil {
		return 0, err
	}
	programa, err := caminhoDoMsinfo()
	if err != nil {
		return 0, err
	}
	if err := os.MkdirAll(filepath.Dir(caminho), 0o700); err != nil {
		return 0, err
	}
	_ = os.Remove(caminho)
	defer func() {
		if err != nil {
			_ = os.Remove(caminho)
		}
	}()
	ctx, cancelar := context.WithTimeout(ctx, limite)
	defer cancelar()
	if err := exec.CommandContext(ctx, programa, "/nfo", caminho).Run(); err != nil {
		return 0, err
	}
	return esperarOArquivoParar(ctx, caminho, 2*time.Second)
}

// esperarOArquivoParar waits until the file exists, is not empty and keeps the same size for two looks in a row.
func esperarOArquivoParar(ctx context.Context, caminho string, intervalo time.Duration) (int64, error) {
	var anterior int64 = -1
	for {
		if info, err := os.Stat(caminho); err == nil && info.Mode().IsRegular() && info.Size() > 0 {
			if info.Size() > tetoDoNfo {
				return 0, errors.New("o arquivo passou do tamanho máximo")
			}
			if info.Size() == anterior {
				return info.Size(), nil
			}
			anterior = info.Size()
		}
		select {
		case <-ctx.Done():
			return 0, ctx.Err()
		case <-time.After(intervalo):
		}
	}
}
