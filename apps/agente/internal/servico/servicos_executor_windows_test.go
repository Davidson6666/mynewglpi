//go:build windows

package servico

import (
	"errors"
	"testing"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"

	"cybertec/agente/internal/acoes"
)

// servicoDeTeste is a service that follows the commands it is given, like the real one but instantly.
type servicoDeTeste struct {
	estado             svc.State
	paradas            int
	inicios            int
	falhaAoParar       error
	falhaAoIniciar     error
	nuncaParaDeVerdade bool
}

func (s *servicoDeTeste) Query() (svc.Status, error) { return svc.Status{State: s.estado}, nil }
func (s *servicoDeTeste) Control(c svc.Cmd) (svc.Status, error) {
	if c == svc.Stop {
		s.paradas++
		if s.falhaAoParar != nil {
			return svc.Status{State: s.estado}, s.falhaAoParar
		}
		if !s.nuncaParaDeVerdade {
			s.estado = svc.Stopped
		}
	}
	return svc.Status{State: s.estado}, nil
}
func (s *servicoDeTeste) Start(_ ...string) error {
	s.inicios++
	if s.falhaAoIniciar != nil {
		return s.falhaAoIniciar
	}
	s.estado = svc.Running
	return nil
}

func semEspera(time.Duration) {}

func TestPararUmServicoQueEstaRodando(t *testing.T) {
	s := &servicoDeTeste{estado: svc.Running}
	if err := controlarServicoCom(s, acoes.ServicoParar, semEspera); err != nil || s.estado != svc.Stopped || s.paradas != 1 {
		t.Fatalf("parar: %v estado %v paradas %d", err, s.estado, s.paradas)
	}
	// Already stopped: nothing is done and the answer says so.
	s = &servicoDeTeste{estado: svc.Stopped}
	if err := controlarServicoCom(s, acoes.ServicoParar, semEspera); !errors.Is(err, acoes.ErrJaEstavaNoEstado) || s.paradas != 0 {
		t.Fatalf("já parado: %v paradas %d", err, s.paradas)
	}
}

func TestIniciarUmServicoQueEstaParado(t *testing.T) {
	s := &servicoDeTeste{estado: svc.Stopped}
	if err := controlarServicoCom(s, acoes.ServicoIniciar, semEspera); err != nil || s.estado != svc.Running || s.inicios != 1 {
		t.Fatalf("iniciar: %v estado %v", err, s.estado)
	}
	s = &servicoDeTeste{estado: svc.Running}
	if err := controlarServicoCom(s, acoes.ServicoIniciar, semEspera); !errors.Is(err, acoes.ErrJaEstavaNoEstado) || s.inicios != 0 {
		t.Fatalf("já rodando: %v", err)
	}
}

func TestReiniciarParaEIniciaOuSoIniciaSeEstavaParado(t *testing.T) {
	s := &servicoDeTeste{estado: svc.Running}
	if err := controlarServicoCom(s, acoes.ServicoReiniciar, semEspera); err != nil || s.paradas != 1 || s.inicios != 1 || s.estado != svc.Running {
		t.Fatalf("reiniciar rodando: %v paradas %d inícios %d", err, s.paradas, s.inicios)
	}
	s = &servicoDeTeste{estado: svc.Stopped}
	if err := controlarServicoCom(s, acoes.ServicoReiniciar, semEspera); err != nil || s.paradas != 0 || s.inicios != 1 {
		t.Fatalf("reiniciar parado: %v", err)
	}
}

func TestServicoComDependentesNaoPara(t *testing.T) {
	s := &servicoDeTeste{estado: svc.Running, falhaAoParar: windows.ERROR_DEPENDENT_SERVICES_RUNNING}
	if err := controlarServicoCom(s, acoes.ServicoParar, semEspera); !errors.Is(err, acoes.ErrServicoComDependentes) {
		t.Fatalf("esperava dependentes, veio %v", err)
	}
}

func TestServicoQueNaoMudaDeEstadoDaErro(t *testing.T) {
	s := &servicoDeTeste{estado: svc.Running, nuncaParaDeVerdade: true}
	if err := controlarServicoCom(s, acoes.ServicoParar, semEspera); err == nil {
		t.Fatal("um serviço que não parou é um erro")
	}
	s = &servicoDeTeste{estado: svc.Stopped, falhaAoIniciar: errors.New("recusou")}
	if err := controlarServicoCom(s, acoes.ServicoIniciar, semEspera); err == nil {
		t.Fatal("um serviço que não iniciou é um erro")
	}
}

func TestAcaoDeServicoDesconhecidaERecusada(t *testing.T) {
	if err := controlarServicoCom(&servicoDeTeste{estado: svc.Running}, "formatar", semEspera); err == nil {
		t.Fatal("ação fora do catálogo")
	}
}

// The real service manager, without changing anything: a service that does not exist, and a protected one that is refused before the
// manager is even asked.
func TestControleRealDeServicos(t *testing.T) {
	err := (sistemaDoExecutor{}).ControlarServico(acoes.ServicoParar, "CybertecServicoQueNaoExisteXYZ_1")
	// "cybertec..." is protected by prefix: refused before the service manager is asked.
	if !errors.Is(err, acoes.ErrAlvoProtegido) {
		t.Fatalf("o prefixo do agente é protegido: %v", err)
	}
	err = (sistemaDoExecutor{}).ControlarServico(acoes.ServicoParar, "ServicoQueNaoExisteXYZ_1")
	if errors.Is(err, windows.ERROR_ACCESS_DENIED) {
		// The service manager is opened with full rights (the executor runs as SYSTEM); an ordinary user cannot, so the rest of this
		// test is proven on a real installation.
		t.Log("sem privilégio para abrir o gerenciador de serviços: o caso do serviço inexistente fica para a instalação real")
	} else if !errors.Is(err, acoes.ErrServicoNaoExiste) {
		t.Fatalf("esperava serviço inexistente: %v", err)
	}
	if err := (sistemaDoExecutor{}).ControlarServico(acoes.ServicoParar, "RpcSs"); !errors.Is(err, acoes.ErrAlvoProtegido) {
		t.Fatalf("RpcSs é protegido: %v", err)
	}
	if err := (sistemaDoExecutor{}).ControlarServico(acoes.ServicoParar, "x; calc"); err == nil {
		t.Fatal("nome com símbolos")
	}
}
