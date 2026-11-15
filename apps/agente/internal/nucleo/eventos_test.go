package nucleo

import (
	"context"
	"crypto/x509"
	"errors"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"cybertec/agente/internal/eventos"
	"cybertec/agente/internal/servidor"
)

// The events of the diagnosis (2026-11-15): the agent keeps the codes of its problems and delivers them after a heartbeat that worked.

// servidorDeEventosFalso is the fake server with the events endpoint.
type servidorDeEventosFalso struct {
	*servidorFalso
	mu        sync.Mutex
	lotes     [][]servidor.EventoDoAgente
	respostas []error // scripted answers (nil = accepted)
}

func (s *servidorDeEventosFalso) Eventos(_ context.Context, token, _ string, lote []servidor.EventoDoAgente) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if token != tokenA {
		return servidor.ErrNaoAutorizado
	}
	s.lotes = append(s.lotes, append([]servidor.EventoDoAgente(nil), lote...))
	if len(s.respostas) > 0 {
		r := s.respostas[0]
		s.respostas = s.respostas[1:]
		return r
	}
	return nil
}

func (s *servidorDeEventosFalso) enviados() [][]servidor.EventoDoAgente {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([][]servidor.EventoDoAgente(nil), s.lotes...)
}

func agenteComEventos(t *testing.T, srv *servidorDeEventosFalso, ciclos int) (*ambiente, context.Context, *eventos.Fila) {
	t.Helper()
	a, ctx := registrado(t, srv.servidorFalso, t.TempDir(), ciclos)
	a.ag.Servidor = srv
	f := eventos.Abrir(filepath.Join(t.TempDir(), "eventos.json"), a.ag.agora)
	a.ag.Eventos = f
	a.ag.Diario.Gancho = f.DoDiario()
	return a, ctx, f
}

func TestOsEventosVaoDepoisDeUmBatimentoQueFuncionou(t *testing.T) {
	srv := &servidorDeEventosFalso{servidorFalso: novoServidor()}
	a, ctx, f := agenteComEventos(t, srv, 2)
	f.Registrar("COLETA_FALHOU")
	f.Registrar("SAUDE_SEM_LEITURA")
	if err := a.ag.Executar(ctx); err != nil {
		t.Fatal(err)
	}
	lotes := srv.enviados()
	if len(lotes) != 1 || len(lotes[0]) != 2 || lotes[0][0].Codigo != "COLETA_FALHOU" || lotes[0][1].Codigo != "SAUDE_SEM_LEITURA" {
		t.Fatalf("lotes enviados: %+v", lotes)
	}
	if n := len(f.Todos()); n != 0 {
		t.Fatalf("o que o servidor aceitou sai da fila, sobraram %d", n)
	}
}

func TestSemNadaNaFilaNaoHaPedido(t *testing.T) {
	srv := &servidorDeEventosFalso{servidorFalso: novoServidor()}
	a, ctx, _ := agenteComEventos(t, srv, 2)
	_ = a.ag.Executar(ctx)
	if n := len(srv.enviados()); n != 0 {
		t.Fatalf("fila vazia não manda pedido, mandou %d", n)
	}
}

func TestFalhaDeRedeNaEntregaMantemOsEventosParaOProximoCiclo(t *testing.T) {
	srv := &servidorDeEventosFalso{servidorFalso: novoServidor(), respostas: []error{&servidor.ErroRede{Causa: errors.New("sem rede")}}}
	a, ctx, f := agenteComEventos(t, srv, 4)
	f.Registrar("COLETA_FALHOU")
	_ = a.ag.Executar(ctx)
	lotes := srv.enviados()
	if len(lotes) < 2 {
		t.Fatalf("devia tentar de novo no ciclo seguinte: %d tentativas", len(lotes))
	}
	if len(lotes[0]) != 1 || len(lotes[1]) != 1 || lotes[0][0] != lotes[1][0] {
		t.Fatalf("o mesmo evento devia ir de novo: %+v", lotes)
	}
	if n := len(f.Todos()); n != 0 {
		t.Fatalf("depois de aceito, sai da fila (sobraram %d)", n)
	}
}

func TestLoteRecusadoPeloServidorSaiDaFilaParaNaoTravar(t *testing.T) {
	srv := &servidorDeEventosFalso{servidorFalso: novoServidor(), respostas: []error{&servidor.ErroRecusado{Status: 400}}}
	a, ctx, f := agenteComEventos(t, srv, 3)
	f.Registrar("COLETA_FALHOU")
	_ = a.ag.Executar(ctx)
	if n := len(srv.enviados()); n != 1 {
		t.Fatalf("o lote recusado não se manda de novo: %d envios", n)
	}
	if n := len(f.Todos()); n != 0 {
		t.Fatalf("o lote recusado sai da fila, sobraram %d", n)
	}
}

func TestUmProblemaDeRedeViraEventoEChegaQuandoOServidorVolta(t *testing.T) {
	srv := &servidorDeEventosFalso{servidorFalso: novoServidor()}
	srv.respostasBat = []error{&servidor.ErroRede{Causa: errors.New("sem rede")}} // the first heartbeat fails, the next ones work
	a, ctx, _ := agenteComEventos(t, srv, 4)
	_ = a.ag.Executar(ctx)
	var codigos []string
	for _, l := range srv.enviados() {
		for _, e := range l {
			codigos = append(codigos, e.Codigo)
		}
	}
	if strings.Join(codigos, ",") != "SERVIDOR_INACESSIVEL" {
		t.Fatalf("devia chegar um evento SERVIDOR_INACESSIVEL, chegou %v", codigos)
	}
}

func TestSemFilaDeEventosOAgenteSegueComoAntes(t *testing.T) {
	srv := &servidorDeEventosFalso{servidorFalso: novoServidor()}
	a, ctx := registrado(t, srv.servidorFalso, t.TempDir(), 3)
	a.ag.Servidor = srv // Eventos is nil: the feature is off
	if err := a.ag.Executar(ctx); err != nil {
		t.Fatal(err)
	}
	if n := len(srv.enviados()); n != 0 {
		t.Fatalf("sem fila de eventos não manda nada, mandou %d", n)
	}
}

func TestOTempoDoEventoEOMomentoDoProblemaNaoDoEnvio(t *testing.T) {
	srv := &servidorDeEventosFalso{servidorFalso: novoServidor()}
	a, ctx, f := agenteComEventos(t, srv, 2)
	f.Registrar("COLETA_FALHOU")
	passou := a.ag.agora()
	a.ag.Agora = func() time.Time { return passou.Add(3 * time.Hour) }
	_ = a.ag.Executar(ctx)
	l := srv.enviados()
	if len(l) == 0 || !l[0][0].OcorridoEm.Equal(passou.UTC()) {
		t.Fatalf("o evento leva a hora em que aconteceu: %+v", l)
	}
}

func TestErroDeCertificadoNaoEPlainRede(t *testing.T) {
	cert := &servidor.ErroRede{Causa: x509.UnknownAuthorityError{}}
	if tipoDoErro(cert) != "certificado" {
		t.Fatalf("autoridade desconhecida é 'certificado', veio %q", tipoDoErro(cert))
	}
	invalido := &servidor.ErroRede{Causa: x509.CertificateInvalidError{Reason: x509.Expired}}
	if tipoDoErro(invalido) != "certificado" {
		t.Fatal("certificado vencido é 'certificado'")
	}
	if got := tipoDoErro(&servidor.ErroRede{Causa: errors.New("dial tcp: i/o timeout")}); got != "rede" {
		t.Fatalf("falha de rede comum é 'rede', veio %q", got)
	}
}
