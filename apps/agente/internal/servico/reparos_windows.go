//go:build windows

package servico

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc/mgr"

	"cybertec/agente/internal/acoes"
)

// The repairs of the executor (David, 2026-11-05; docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md). Cleaning is done by
// the agent's own code (the temporary files, the DNS API, the recycle bins and the download cache of Windows Update, always through
// acoes.LimparPasta: only files, one at a time, never a link). Checking and repairing Windows is done by the programs Windows itself
// ships (programas_windows.go), with fixed arguments. Nothing here reads or removes documents, downloads or the desktop.

const (
	// limiteDaCorrecaoProfunda is how long the three programs may work together; the service itself stops at 65 minutes.
	limiteDaCorrecaoProfunda = 62 * time.Minute
	limiteDaRedeEDaBusca     = 5 * time.Minute
)

// CorrecaoRapida: temporary files, DNS, recycle bins, Windows Update download cache.
func (s sistemaDoExecutor) CorrecaoRapida() (int64, int64, error) {
	arquivos, bytes, errTemp := s.LimparTemporarios(acoes.IdadeMinimaTemporarios)
	_ = s.LimparDNS()
	a, b := esvaziarLixeiras()
	arquivos, bytes = arquivos+a, bytes+b
	a, b = limparCacheDoWindowsUpdate()
	return arquivos + a, bytes + b, errTemp
}

// CorrecaoProfunda: the quick correction, then DISM, SFC and CHKDSK (read only). The numbers are the exit codes of the three programs.
func (s sistemaDoExecutor) CorrecaoProfunda() (map[string]int64, error) {
	arquivos, bytes, _ := s.CorrecaoRapida()
	ctx, cancelar := context.WithTimeout(context.Background(), limiteDaCorrecaoProfunda)
	defer cancelar()
	numeros := map[string]int64{"arquivos": arquivos, "bytes": bytes}
	passos := []struct {
		chave string
		rodar func(context.Context) (int, error)
	}{
		{"dism", executarDism},
		{"sfc", executarSfc},
		{"chkdsk", func(ctx context.Context) (int, error) {
			volume, err := volumeDoWindows()
			if err != nil {
				return -1, err
			}
			return executarChkdsk(ctx, volume)
		}},
	}
	for _, p := range passos {
		saida, err := p.rodar(ctx)
		if err != nil {
			return nil, err
		}
		numeros[p.chave] = int64(saida)
	}
	return numeros, nil
}

// volumeDoWindows is the drive letter Windows is installed on ("C:").
func volumeDoWindows() (string, error) {
	win, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		return "", err
	}
	return filepath.VolumeName(win), nil
}

// RedefinirRede resets Winsock and the IP stack. Both must end with exit code 0.
func (sistemaDoExecutor) RedefinirRede() error {
	ctx, cancelar := context.WithTimeout(context.Background(), limiteDaRedeEDaBusca)
	defer cancelar()
	for _, rodar := range []func(context.Context) (int, error){executarWinsockReset, executarIPReset} {
		saida, err := rodar(ctx)
		if err != nil {
			return err
		}
		if saida != 0 {
			return errors.New("a redefinição da rede terminou com erro")
		}
	}
	return nil
}

// BuscarAtualizacoes asks Windows Update to look for updates (UsoClient StartScan). It installs nothing.
func (sistemaDoExecutor) BuscarAtualizacoes() error {
	ctx, cancelar := context.WithTimeout(context.Background(), limiteDaRedeEDaBusca)
	defer cancelar()
	saida, err := executarBuscaDeAtualizacoes(ctx)
	if err != nil {
		return err
	}
	if saida != 0 {
		return errors.New("a busca de atualizações terminou com erro")
	}
	return nil
}

// esvaziarLixeiras removes what is in the recycle bin of every profile on every fixed disk ($Recycle.Bin\<SID>), file by file.
func esvaziarLixeiras() (arquivos, bytes int64) {
	mascara, err := windows.GetLogicalDrives()
	if err != nil {
		return 0, 0
	}
	agora := time.Now().Add(time.Minute)
	for i := 0; i < 26; i++ {
		if mascara&(1<<uint(i)) == 0 {
			continue
		}
		raiz := string(rune('A'+i)) + `:\`
		p, err := windows.UTF16PtrFromString(raiz)
		if err != nil || windows.GetDriveType(p) != windows.DRIVE_FIXED {
			continue
		}
		for _, lixeira := range pastasDaLixeira(filepath.Join(raiz, `$Recycle.Bin`)) {
			a, b := acoes.LimparPasta(lixeira, agora)
			arquivos, bytes = arquivos+a, bytes+b
		}
	}
	return arquivos, bytes
}

// limparCacheDoWindowsUpdate empties SoftwareDistribution\Download: it stops the update service, cleans, and starts it again if it
// was running. If the service does not stop in time, nothing is removed.
func limparCacheDoWindowsUpdate() (arquivos, bytes int64) {
	win, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		return 0, 0
	}
	m, err := mgr.Connect()
	if err != nil {
		return 0, 0
	}
	defer m.Disconnect()
	s, err := m.OpenService("wuauserv")
	if err != nil {
		return 0, 0
	}
	defer s.Close()
	estavaRodando := false
	if st, err := s.Query(); err == nil {
		estavaRodando = st.State != windows.SERVICE_STOPPED
	}
	if estavaRodando {
		if pararEEsperar(s, esperaDoServico) != nil {
			return 0, 0
		}
		defer func() { _ = s.Start() }()
	}
	return acoes.LimparPasta(filepath.Join(win, "SoftwareDistribution", "Download"), time.Now().Add(time.Minute))
}

// pastasDaLixeira lists the per-profile folders of a $Recycle.Bin (S-1-5-...), never anything else in it.
func pastasDaLixeira(raiz string) []string {
	var r []string
	entradas, err := os.ReadDir(raiz)
	if err != nil {
		return nil
	}
	for _, e := range entradas {
		if e.IsDir() && strings.HasPrefix(e.Name(), "S-1-5-") {
			r = append(r, filepath.Join(raiz, e.Name()))
		}
	}
	return r
}
