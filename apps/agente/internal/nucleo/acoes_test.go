package nucleo

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/servidor"
)

const idAcao = "1c337c5b-789d-4b2f-8bfe-784851aba397"

// servidorDeAcoesFalso answers a script; when the script ends it stops the agent (cancels the context).
type servidorDeAcoesFalso struct {
	roteiro   []servidor.RespostaAcoes
	erros     []error
	cancelar  context.CancelFunc
	consultas int
	relatos   []acoes.Resultado
	relatoIDs []string
	errRelato []error
	// The msinfo32 upload (2026-10-30): what arrived, and the errors to answer in turn.
	enviados [][]byte
	errEnvio []error
}

func (s *servidorDeAcoesFalso) Acoes(ctx context.Context, token, imp string, espera int) (servidor.RespostaAcoes, error) {
	s.consultas++
	if len(s.erros) > 0 {
		e := s.erros[0]
		s.erros = s.erros[1:]
		if e != nil {
			return servidor.RespostaAcoes{}, e
		}
	}
	if len(s.roteiro) == 0 {
		s.cancelar()
		return servidor.RespostaAcoes{}, ctx.Err()
	}
	r := s.roteiro[0]
	s.roteiro = s.roteiro[1:]
	return r, nil
}

func (s *servidorDeAcoesFalso) RelatarAcao(_ context.Context, _, _, id string, res acoes.Resultado) error {
	s.relatoIDs = append(s.relatoIDs, id)
	s.relatos = append(s.relatos, res)
	if len(s.errRelato) > 0 {
		e := s.errRelato[0]
		s.errRelato = s.errRelato[1:]
		return e
	}
	return nil
}

func (s *servidorDeAcoesFalso) EnviarNfo(_ context.Context, _, _, _ string, gz []byte) error {
	s.enviados = append(s.enviados, append([]byte(nil), gz...))
	if len(s.errEnvio) > 0 {
		e := s.errEnvio[0]
		s.errEnvio = s.errEnvio[1:]
		return e
	}
	return nil
}

type executorFalso struct {
	iniciou   [][]string
	falha     error
	resultado *acoes.Resultado
}

func (e *executorFalso) iniciar(args []string) error {
	e.iniciou = append(e.iniciou, args)
	return e.falha
}

func (e *executorFalso) ler(string) (acoes.Resultado, bool) {
	if e.resultado == nil {
		return acoes.Resultado{}, false
	}
	return *e.resultado, true
}

func rodarAcoes(t *testing.T, ativa bool, srv *servidorDeAcoesFalso, ex *executorFalso) *ambiente {
	t.Helper()
	a, ctx := novoAmbiente(t, novoServidor(), t.TempDir(), 1_000_000)
	ctx, cancelar := context.WithCancel(ctx)
	t.Cleanup(cancelar)
	srv.cancelar = cancelar
	a.ag.Acoes = ConfigAcoes{Ativa: ativa, Servidor: srv, Iniciar: ex.iniciar, LerResultado: ex.ler}
	feito := make(chan struct{})
	go func() {
		a.ag.cicloAcoes(ctx, tokenA)
		close(feito)
	}()
	select {
	case <-feito:
	case <-time.After(10 * time.Second):
		t.Fatal("o ciclo de ações não terminou")
	}
	return a
}

func ok() *acoes.Resultado {
	return &acoes.Resultado{Resultado: acoes.ResultadoOK, Codigo: "ok", Numeros: map[string]int64{"arquivos": 4}}
}

func umaAcao(p acoes.Pedido) []servidor.RespostaAcoes {
	return []servidor.RespostaAcoes{{Ativas: true, Acoes: []acoes.Pedido{p}}}
}

func TestAcoesDesligadasNaoPerguntamNada(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: umaAcao(acoes.Pedido{ID: idAcao, Acao: acoes.RedeDNS})}
	ex := &executorFalso{}
	rodarAcoes(t, false, srv, ex)
	if srv.consultas != 0 || len(ex.iniciou) != 0 {
		t.Errorf("com o interruptor desligado houve %d consultas e %d execuções", srv.consultas, len(ex.iniciou))
	}
}

func TestAcaoDoCatalogoVaiParaOExecutorEOResultadoVoltaAoServidor(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: umaAcao(acoes.Pedido{ID: idAcao, Acao: acoes.Reiniciar, Prazo: 120})}
	ex := &executorFalso{resultado: ok()}
	rodarAcoes(t, true, srv, ex)
	if len(ex.iniciou) != 1 || strings.Join(ex.iniciou[0], " ") != idAcao+" reiniciar 120" {
		t.Fatalf("o executor recebeu %v", ex.iniciou)
	}
	if len(srv.relatos) != 1 || srv.relatoIDs[0] != idAcao || srv.relatos[0].Resultado != acoes.ResultadoOK || srv.relatos[0].Numeros["arquivos"] != 4 {
		t.Errorf("relato: %+v", srv.relatos)
	}
}

func TestAcaoForaDoCatalogoNuncaChegaAoExecutor(t *testing.T) {
	ruins := []acoes.Pedido{
		{ID: idAcao, Acao: "cmd /c del *.*"},
		{ID: idAcao, Acao: "powershell -enc AAAA"},
		{ID: "../../x", Acao: acoes.RedeDNS},
		{ID: idAcao, Acao: acoes.Reiniciar, Prazo: 5},
	}
	for _, p := range ruins {
		srv := &servidorDeAcoesFalso{roteiro: umaAcao(p)}
		ex := &executorFalso{resultado: ok()}
		rodarAcoes(t, true, srv, ex)
		if len(ex.iniciou) != 0 {
			t.Errorf("%+v chegou ao executor", p)
		}
		for _, r := range srv.relatos {
			if r.Resultado != acoes.ResultadoRecusada {
				t.Errorf("%+v: %+v", p, r)
			}
		}
	}
}

func TestExecutorQueNaoIniciaViraFalhaComCodigoCurto(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: umaAcao(acoes.Pedido{ID: idAcao, Acao: acoes.RedeDNS})}
	ex := &executorFalso{falha: errors.New(`C:\Windows: acesso negado`)}
	rodarAcoes(t, true, srv, ex)
	if len(srv.relatos) != 1 || srv.relatos[0].Resultado != acoes.ResultadoFalhou || srv.relatos[0].Codigo != "executor_indisponivel" {
		t.Errorf("relato: %+v", srv.relatos)
	}
}

func TestSemResultadoDoExecutorNoPrazoViraSemResposta(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: umaAcao(acoes.Pedido{ID: idAcao, Acao: acoes.RedeDNS})}
	ex := &executorFalso{}
	a, ctx := novoAmbiente(t, novoServidor(), t.TempDir(), 1_000_000)
	ctx, cancelar := context.WithCancel(ctx)
	defer cancelar()
	srv.cancelar = cancelar
	// The clock jumps four minutes each time it is looked at, so the three-minute wait of the executor ends at once.
	relogio := time.Date(2026, 10, 26, 12, 0, 0, 0, time.UTC)
	a.ag.Agora = func() time.Time { relogio = relogio.Add(4 * time.Minute); return relogio }
	a.ag.Acoes = ConfigAcoes{Ativa: true, Servidor: srv, Iniciar: ex.iniciar, LerResultado: ex.ler}
	a.ag.cicloAcoes(ctx, tokenA)
	if len(srv.relatos) != 1 || srv.relatos[0].Codigo != "sem_resposta" || srv.relatos[0].Resultado != acoes.ResultadoFalhou {
		t.Errorf("relato: %+v", srv.relatos)
	}
}

func TestLimiteLocalPorHoraRecusaMesmoQueOServidorPecaMais(t *testing.T) {
	var lote []servidor.RespostaAcoes
	for i := 0; i < maximoPorHora+3; i++ {
		lote = append(lote, umaAcao(acoes.Pedido{ID: idAcao, Acao: acoes.RedeDNS})...)
	}
	srv := &servidorDeAcoesFalso{roteiro: lote}
	ex := &executorFalso{resultado: ok()}
	rodarAcoes(t, true, srv, ex)
	if len(ex.iniciou) != maximoPorHora {
		t.Errorf("executou %d (o limite é %d)", len(ex.iniciou), maximoPorHora)
	}
	recusadas := 0
	for _, r := range srv.relatos {
		if r.Resultado == acoes.ResultadoRecusada && r.Codigo == "limite_local" {
			recusadas++
		}
	}
	if recusadas != 3 {
		t.Errorf("recusadas por limite: %d", recusadas)
	}
}

func TestClienteComRecursoDesligadoFazOAgenteEsperarMuito(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: []servidor.RespostaAcoes{{Ativas: false}}}
	a := rodarAcoes(t, true, srv, &executorFalso{})
	achou := false
	for _, e := range a.esperas {
		if e >= 100*time.Second && e <= 3*time.Minute {
			achou = true
		}
	}
	if !achou {
		t.Errorf("esperas: %v", a.esperas)
	}
}

func TestNaoAutorizadoPara(t *testing.T) {
	srv := &servidorDeAcoesFalso{erros: []error{servidor.ErrNaoAutorizado}, roteiro: umaAcao(acoes.Pedido{ID: idAcao, Acao: acoes.RedeDNS})}
	ex := &executorFalso{resultado: ok()}
	rodarAcoes(t, true, srv, ex)
	if srv.consultas != 1 || len(ex.iniciou) != 0 {
		t.Errorf("consultas %d, execuções %d", srv.consultas, len(ex.iniciou))
	}
}

func TestFalhaDeRedeNaConsultaTentaDeNovoComRecuoENaoExecutaNada(t *testing.T) {
	srv := &servidorDeAcoesFalso{erros: []error{&servidor.ErroRede{Causa: errors.New("x")}, &servidor.ErroRede{Causa: errors.New("x")}}}
	ex := &executorFalso{}
	a := rodarAcoes(t, true, srv, ex)
	if srv.consultas < 3 || len(a.esperas) < 2 || len(ex.iniciou) != 0 {
		t.Errorf("consultas %d esperas %v", srv.consultas, a.esperas)
	}
}

func TestRelatoRecusadoPeloServidorNaoEhRepetido(t *testing.T) {
	srv := &servidorDeAcoesFalso{
		roteiro:   umaAcao(acoes.Pedido{ID: idAcao, Acao: acoes.RedeDNS}),
		errRelato: []error{&servidor.ErroRecusado{Status: 404}},
	}
	rodarAcoes(t, true, srv, &executorFalso{resultado: ok()})
	if len(srv.relatos) != 1 {
		t.Errorf("relatos: %d", len(srv.relatos))
	}
}
