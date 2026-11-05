//go:build windows

package servico

import (
	"errors"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"

	"cybertec/agente/internal/acoes"
)

// Service control of the executor (David, 2026-11-05): start, stop and restart ONE service by name, through the service manager of
// Windows (never an external program). The name is checked again here (format, protected list) whatever the agent and the server did;
// the service has to exist on this machine. Nothing else about services is read or changed.

// servicoControlavel is what controlling a service needs (a *mgr.Service has all three methods); a fake stands in for it in tests.
type servicoControlavel interface {
	controleDeServico
	Start(args ...string) error
}

const (
	esperaDoServico = 30 * time.Second
)

// ControlarServico runs one of the three service actions on the service of this name.
func (sistemaDoExecutor) ControlarServico(acao, nome string) error {
	nome, err := acoes.ValidarAlvo(acao, nome)
	if err != nil {
		return err
	}
	m, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer m.Disconnect()
	s, err := m.OpenService(nome)
	if err != nil {
		if errors.Is(err, windows.ERROR_SERVICE_DOES_NOT_EXIST) {
			return acoes.ErrServicoNaoExiste
		}
		return err
	}
	defer s.Close()
	return controlarServicoCom(s, acao, time.Sleep)
}

// controlarServicoCom is the whole logic, over anything that behaves like a service.
func controlarServicoCom(s servicoControlavel, acao string, dormir func(time.Duration)) error {
	st, err := s.Query()
	if err != nil {
		return err
	}
	parado := st.State == svc.Stopped
	switch acao {
	case acoes.ServicoParar:
		if parado {
			return acoes.ErrJaEstavaNoEstado
		}
		return pararServico(s, dormir)
	case acoes.ServicoIniciar:
		if !parado {
			return acoes.ErrJaEstavaNoEstado
		}
		return iniciarServico(s, dormir)
	case acoes.ServicoReiniciar:
		if !parado {
			if err := pararServico(s, dormir); err != nil {
				return err
			}
		}
		return iniciarServico(s, dormir)
	}
	return acoes.ErrForaDoCatalogo
}

func pararServico(s servicoControlavel, dormir func(time.Duration)) error {
	err := pararEEsperarCom(s, esperaDoServico, dormir)
	if errors.Is(err, windows.ERROR_DEPENDENT_SERVICES_RUNNING) {
		return acoes.ErrServicoComDependentes
	}
	return err
}

func iniciarServico(s servicoControlavel, dormir func(time.Duration)) error {
	if err := s.Start(); err != nil && !errors.Is(err, windows.ERROR_SERVICE_ALREADY_RUNNING) {
		return err
	}
	for i := 0; i < int(esperaDoServico/passoDeEspera); i++ {
		st, err := s.Query()
		if err != nil {
			return err
		}
		if st.State == svc.Running {
			return nil
		}
		dormir(passoDeEspera)
	}
	return errors.New("o serviço não terminou de iniciar")
}
