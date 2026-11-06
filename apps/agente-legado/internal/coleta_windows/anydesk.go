//go:build windows

package coleta_windows

import (
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"

	"cybertec/agente-legado/internal/inventario"
)

// anydesk reads the AnyDesk ID (D5, fallback only): one line of %ProgramData%\AnyDesk\system.conf.
// The program is never executed. The file is opened read-only and read line by line; only the line of
// the key ad.anynet.id is kept (inventario.AnyDeskDeConf) and every other line is dropped at once.
// service.conf, where the unattended-access password data lives, is never opened. If the file does
// not exist (AnyDesk not installed, or portable) the answer is "not found": nobody guesses.
func (w *Windows) anydesk() *string {
	caminho := w.arquivoAnyDesk
	if caminho == "" {
		pasta, err := windows.KnownFolderPath(windows.FOLDERID_ProgramData, 0)
		if err != nil {
			return nil
		}
		caminho = filepath.Join(pasta, "AnyDesk", "system.conf")
	}
	f, err := os.Open(caminho)
	if err != nil {
		return nil
	}
	defer f.Close()
	return inventario.AnyDeskDeConf(f)
}
