//go:build windows

package servico

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"

	"cybertec/agente/internal/atualizacao"
	"cybertec/agente/internal/atualizador"
	"cybertec/agente/internal/config"
	"cybertec/agente/internal/estado"
	"cybertec/agente/internal/versao"
)

// NomeAtualizador is the second service (stage 5, step 6; docs/etapa-5.md, D7): the privileged half of the self-update. It is
// installed stopped (start on demand), runs as LocalSystem only while it swaps the program, makes no network call, and only the
// agent's own service may start it (the permission is set on the service object when it is created).
const NomeAtualizador = "CybertecAtualizador"

// SDDLAtualizador is who may do what with the updater service object: SYSTEM and the Administrators everything they need; the
// service SID of the AGENT may only start it and ask for its state (RP = start, LC = query status, RC = read the permissions).
// Nobody else: not Users, not Authenticated Users.
func SDDLAtualizador(sidDoAgente string) string {
	return "D:(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;BA)(A;;RPLCRC;;;" + sidDoAgente + ")"
}

// criarAtualizador creates the updater service (start on demand, LocalSystem) and fixes its permissions. It is called with the
// service manager already open and the program already copied to its folder.
func criarAtualizador(m *mgr.Mgr, destino string) error {
	s, err := m.CreateService(NomeAtualizador, destino, mgr.Config{
		DisplayName: "Cybertec Atualizador do Agente",
		Description: "Troca o programa do agente por uma versão nova e assinada, só quando o agente pede. Não faz chamadas de rede.",
		StartType:   mgr.StartManual,
		// ServiceStartName empty = LocalSystem.
	}, "atualizador")
	if err != nil {
		return err
	}
	defer s.Close()
	if err := aplicarDACLDoServico(NomeAtualizador, SDDLAtualizador(SIDDoServico(Nome))); err != nil {
		_ = s.Delete()
		return fmt.Errorf("permissões do atualizador: %w", err)
	}
	return nil
}

// garantirAtualizador creates the updater service when it does not exist (an installation made before the self-update existed).
func garantirAtualizador(m *mgr.Mgr, destino string) error {
	if s, err := m.OpenService(NomeAtualizador); err == nil {
		s.Close()
		return nil
	}
	return criarAtualizador(m, destino)
}

// removerAtualizador stops and deletes the updater service; it does nothing when there is none.
func removerAtualizador(m *mgr.Mgr) error {
	s, err := m.OpenService(NomeAtualizador)
	if err != nil {
		return nil
	}
	defer s.Close()
	_ = pararEEsperar(s, 30*time.Second)
	return s.Delete()
}

func aplicarDACLDoServico(nome, sddl string) error {
	sd, err := windows.SecurityDescriptorFromString(sddl)
	if err != nil {
		return err
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		return err
	}
	return windows.SetNamedSecurityInfo(nome, windows.SE_SERVICE,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, dacl, nil)
}

// DACLDoAtualizador returns the permissions of the updater service as SDDL (diagnostics and tests).
func DACLDoAtualizador() (string, error) {
	sd, err := windows.GetNamedSecurityInfo(NomeAtualizador, windows.SE_SERVICE, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return "", err
	}
	return sd.String(), nil
}

// ErrAtualizadorIndisponivel is returned when the agent cannot start the updater (not installed, or not allowed).
var ErrAtualizadorIndisponivel = errors.New("o atualizador não está disponível")

// IniciarAtualizador is what the AGENT calls (with its own, small rights): it opens the service manager for connecting only
// and the updater service for starting only. It does not need to be an administrator, and it does not wait for the swap.
func IniciarAtualizador() error {
	return iniciarServicoDoAgente(NomeAtualizador, nil, ErrAtualizadorIndisponivel)
}

// ErrExecutorIndisponivel is returned when the agent cannot start the executor of the remote actions.
var ErrExecutorIndisponivel = errors.New("o executor de ações não está disponível")

// IniciarExecutor starts the executor with the three words of one action (stage 5, step 8). Same low-privilege path as the
// updater. ERROR_SERVICE_ALREADY_RUNNING is an error here: the previous action is still running, and this one must not be lost.
func IniciarExecutor(args []string) error {
	return iniciarServicoDoAgente(NomeExecutor, args, ErrExecutorIndisponivel)
}

// iniciarServicoDoAgente is the ONE place where the agent opens the service manager: connect only, then the named service for
// starting only.
func iniciarServicoDoAgente(servico string, args []string, indisponivel error) error {
	h, err := windows.OpenSCManager(nil, nil, windows.SC_MANAGER_CONNECT)
	if err != nil {
		return fmt.Errorf("%w: %v", indisponivel, err)
	}
	defer windows.CloseServiceHandle(h)
	nome, err := windows.UTF16PtrFromString(servico)
	if err != nil {
		return err
	}
	sh, err := windows.OpenService(h, nome, windows.SERVICE_START|windows.SERVICE_QUERY_STATUS)
	if err != nil {
		return fmt.Errorf("%w: %v", indisponivel, err)
	}
	defer windows.CloseServiceHandle(sh)
	var vetor **uint16
	if len(args) > 0 {
		ponteiros := make([]*uint16, len(args))
		for i, a := range args {
			if ponteiros[i], err = windows.UTF16PtrFromString(a); err != nil {
				return err
			}
		}
		vetor = &ponteiros[0]
	}
	err = windows.StartService(sh, uint32(len(args)), vetor)
	if err != nil && (len(args) > 0 || !errors.Is(err, windows.ERROR_SERVICE_ALREADY_RUNNING)) {
		return fmt.Errorf("%w: %v", indisponivel, err)
	}
	return nil
}

// sistemaDoAtualizador is the real machine behind internal/atualizador.
type sistemaDoAtualizador struct {
	estado string
}

func (sistemaDoAtualizador) PararAgente() error {
	m, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer m.Disconnect()
	s, err := m.OpenService(Nome)
	if err != nil {
		return err
	}
	defer s.Close()
	return pararEEsperar(s, 60*time.Second)
}

func (sistemaDoAtualizador) IniciarAgente() error {
	m, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer m.Disconnect()
	s, err := m.OpenService(Nome)
	if err != nil {
		return err
	}
	defer s.Close()
	if err := s.Start(); err != nil && !errors.Is(err, windows.ERROR_SERVICE_ALREADY_RUNNING) {
		return err
	}
	return nil
}

// BatimentoDepoisDe reads the state file the agent keeps: a good heartbeat after the given moment, and not stopped.
func (s sistemaDoAtualizador) BatimentoDepoisDe(t time.Time) bool {
	e, err := estado.Carregar(s.estado)
	if err != nil || e.UltimoBatimentoEm == nil || e.Situacao == "parado" {
		return false
	}
	return e.UltimoBatimentoEm.After(t)
}

func (sistemaDoAtualizador) Agora() time.Time       { return time.Now() }
func (sistemaDoAtualizador) Dormir(d time.Duration) { time.Sleep(d) }
func (sistemaDoAtualizador) ApagarOuAgendar(c string) error {
	if err := os.Remove(c); err != nil {
		return agendarParaOReinicio(c)
	}
	return nil
}

// ExecutarAtualizador runs the updater service until the swap is done. The service manager starts it with the arguments
// `agente.exe atualizador`. The swap is not interruptible (the service accepts no Stop): a half swap is the one thing to avoid,
// and the swap itself is bounded in time.
func ExecutarAtualizador() error {
	return svc.Run(NomeAtualizador, &manipuladorDoAtualizador{})
}

type manipuladorDoAtualizador struct{}

func (manipuladorDoAtualizador) Execute(_ []string, r <-chan svc.ChangeRequest, s chan<- svc.Status) (bool, uint32) {
	s <- svc.Status{State: svc.StartPending}
	pronto := make(chan struct{})
	go func() {
		defer close(pronto)
		trocarAgora()
	}()
	s <- svc.Status{State: svc.Running} // accepts nothing: no stop in the middle of a swap
	for {
		select {
		case c := <-r:
			if c.Cmd == svc.Interrogate {
				s <- c.CurrentStatus
			}
		case <-pronto:
			return false, 0
		case <-time.After(20 * time.Minute):
			return false, 1 // a hard limit: never stay running forever
		}
	}
}

// trocarAgora does the swap with the keys, the platform and the version of THIS program (the installed one).
func trocarAgora() {
	dados, err := PastaDados()
	if err != nil {
		return
	}
	programa, err := PastaPrograma()
	if err != nil {
		return
	}
	caminhos := config.NovosCaminhos(dados)
	atualizador.Trocar(atualizador.Opcoes{
		PastaPreparo: filepath.Join(dados, "atualizacao"),
		ExeInstalado: filepath.Join(programa, "agente.exe"),
		Chaves:       atualizacao.ChavesEmbutidas(),
		Plataforma:   atualizacao.PlataformaWindows,
		VersaoAtual:  versao.Atual,
		EsperaMaxima: 5 * time.Minute,
		Passo:        2 * time.Second,
	}, sistemaDoAtualizador{estado: caminhos.Estado})
}
