//go:build windows

package servico

import (
	"errors"
	"testing"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
)

// servicoFalso walks through a script of states, one per Query, and records when a stop was requested. While the state is
// StartPending it refuses the stop, as Windows does.
type servicoFalso struct {
	estados  []svc.State // what Query returns, in order (the last repeats)
	i        int
	pedidos  []svc.State // the state at each stop request
	recusa   error       // returned by Control when the state is "running"
	recusas  int         // how many refusals before accepting
	parouEm  int         // after this many accepted stops the next Query says Stopped
	aceitos  int
	errQuery error
}

func (s *servicoFalso) Query() (svc.Status, error) {
	if s.errQuery != nil {
		return svc.Status{}, s.errQuery
	}
	if s.aceitos > 0 && s.aceitos >= s.parouEm {
		return svc.Status{State: svc.Stopped}, nil
	}
	e := s.estados[len(s.estados)-1]
	if s.i < len(s.estados) {
		e = s.estados[s.i]
		s.i++
	}
	return svc.Status{State: e}, nil
}

func (s *servicoFalso) Control(c svc.Cmd) (svc.Status, error) {
	indice := s.i - 1
	if indice < 0 {
		indice = 0
	}
	if indice > len(s.estados)-1 {
		indice = len(s.estados) - 1
	}
	atual := s.estados[indice]
	s.pedidos = append(s.pedidos, atual)
	if atual == svc.StartPending {
		return svc.Status{}, windows.ERROR_SERVICE_CANNOT_ACCEPT_CTRL
	}
	if s.recusas > 0 {
		s.recusas--
		return svc.Status{}, s.recusa
	}
	s.aceitos++
	return svc.Status{State: svc.StopPending}, nil
}

func semDormir(n *int) func(time.Duration) { return func(time.Duration) { *n++ } }

func TestServicoQueAindaEstaIniciandoEEsperadoAntesDePedirAParada(t *testing.T) {
	s := &servicoFalso{estados: []svc.State{svc.StartPending, svc.StartPending, svc.StartPending, svc.Running}, parouEm: 1}
	voltas := 0
	if err := pararEEsperarCom(s, 30*time.Second, semDormir(&voltas)); err != nil {
		t.Fatalf("erro: %v", err)
	}
	for _, e := range s.pedidos {
		if e == svc.StartPending {
			t.Fatal("não pode pedir a parada enquanto o serviço ainda está iniciando (o Windows recusa)")
		}
	}
	if len(s.pedidos) != 1 || voltas < 3 {
		t.Fatalf("pedidos=%v voltas=%d: devia esperar subir e pedir a parada uma vez", s.pedidos, voltas)
	}
}

func TestServicoJaParadoNaoRecebePedido(t *testing.T) {
	s := &servicoFalso{estados: []svc.State{svc.Stopped}}
	voltas := 0
	if err := pararEEsperarCom(s, time.Second, semDormir(&voltas)); err != nil || len(s.pedidos) != 0 {
		t.Fatalf("err=%v pedidos=%v", err, s.pedidos)
	}
}

func TestRecusaPorNaoAceitarControleEAtentadaDeNovo(t *testing.T) {
	s := &servicoFalso{estados: []svc.State{svc.Running}, parouEm: 1, recusas: 2, recusa: windows.ERROR_SERVICE_CANNOT_ACCEPT_CTRL}
	voltas := 0
	if err := pararEEsperarCom(s, 30*time.Second, semDormir(&voltas)); err != nil {
		t.Fatalf("erro: %v", err)
	}
	if len(s.pedidos) != 3 {
		t.Fatalf("2 recusas e 1 aceite = 3 pedidos: %v", s.pedidos)
	}
}

func TestOutroErroAoPararEFalhaAlta(t *testing.T) {
	boom := errors.New("sem permissão")
	s := &servicoFalso{estados: []svc.State{svc.Running}, recusas: 1, recusa: boom}
	voltas := 0
	if err := pararEEsperarCom(s, 30*time.Second, semDormir(&voltas)); !errors.Is(err, boom) {
		t.Fatalf("o erro real tem que chegar: %v", err)
	}
}

func TestServicoQueNuncaParaEsgotaOTempo(t *testing.T) {
	s := &servicoFalso{estados: []svc.State{svc.StopPending}}
	voltas := 0
	err := pararEEsperarCom(s, 3*time.Second, semDormir(&voltas))
	if err == nil || voltas != 10 {
		t.Fatalf("err=%v voltas=%d", err, voltas)
	}
}

func TestErroAoConsultarEPropagado(t *testing.T) {
	boom := errors.New("sem acesso")
	s := &servicoFalso{estados: []svc.State{svc.Running}, errQuery: boom}
	voltas := 0
	if err := pararEEsperarCom(s, time.Second, semDormir(&voltas)); !errors.Is(err, boom) {
		t.Fatalf("err=%v", err)
	}
}
