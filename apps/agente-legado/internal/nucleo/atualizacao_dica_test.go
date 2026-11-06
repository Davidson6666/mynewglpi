package nucleo

import (
	"testing"
	"time"

	"cybertec/agente-legado/internal/estado"
)

// The heartbeat tells the agent when there is a stable version different from its own (David, 2026-11-06): it asks for the update at
// once instead of waiting for its timer. The hint is only a reason to ASK: the offer, the signature and the decision are the same.

func marcarProximaConsulta(t *testing.T, x *ambienteAtualizacao, quando time.Time) {
	t.Helper()
	e := x.estado(t)
	e.Atualizacao = &estado.Atualizacao{ProximaConsultaEm: &quando}
	if err := estado.Salvar(x.caminhos.Estado, e); err != nil {
		t.Fatal(err)
	}
}

func TestComOAvisoOAgentePerguntaNaHoraMesmoAntesDoPrazo(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 3)
	// The timer says "ask in 5 hours": without the hint nothing would be asked in this run.
	marcarProximaConsulta(t, x, time.Date(2026, 10, 22, 17, 0, 0, 0, time.UTC))
	x.up.dica = "0.3.0"
	x.rodar(t)
	if x.up.consultas != 1 || x.iniciados != 1 {
		t.Fatalf("consultas=%d iniciados=%d: com o aviso o agente pergunta e atualiza na hora", x.up.consultas, x.iniciados)
	}
	if at := x.estado(t).Atualizacao; at == nil || at.UltimaDica != "0.3.0" {
		t.Errorf("o agente anota o aviso que atendeu: %+v", at)
	}
}

func TestSemAvisoOPrazoContinuaValendo(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 3)
	marcarProximaConsulta(t, x, time.Date(2026, 10, 22, 17, 0, 0, 0, time.UTC))
	x.rodar(t)
	if x.up.consultas != 0 {
		t.Fatalf("consultas=%d: sem aviso e antes do prazo, nada é perguntado", x.up.consultas)
	}
}

func TestAvisoDaVersaoQueJaRodaNaoPergunta(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 3)
	marcarProximaConsulta(t, x, time.Date(2026, 10, 22, 17, 0, 0, 0, time.UTC))
	x.up.dica = "0.2.0" // the version of this test agent
	x.rodar(t)
	if x.up.consultas != 0 {
		t.Fatalf("consultas=%d: o aviso é da versão que já roda", x.up.consultas)
	}
}

func TestOMesmoAvisoSoForcaUmaConsultaMesmoSeAOfertaFalhar(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 8)
	x.up.oferta = nil // the server has nothing to offer (a paused distribution right after the hint)
	x.up.dica = "0.3.0"
	x.rodar(t)
	if x.up.consultas != 1 {
		t.Fatalf("consultas=%d: o mesmo aviso, repetido a cada batimento, não pode virar uma consulta por batimento", x.up.consultas)
	}
}

func TestUmAvisoNovoForcaOutraConsulta(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 6)
	x.up.oferta = nil
	// One value per cycle: the same hint three times, then a new stable version is chosen.
	x.up.dicas = []string{"0.3.0", "0.3.0", "0.3.0", "0.3.1"}
	x.rodar(t)
	if x.up.consultas != 2 {
		t.Fatalf("consultas=%d: uma consulta por aviso diferente (0.3.0 e 0.3.1), antes do prazo de 1 hora", x.up.consultas)
	}
	if at := x.estado(t).Atualizacao; at == nil || at.UltimaDica != "0.3.1" {
		t.Errorf("o último aviso atendido: %+v", at)
	}
}

func TestComAtualizacaoEmCursoOAvisoNaoPassaPorCima(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 3)
	agora := time.Date(2026, 10, 22, 11, 55, 0, 0, time.UTC)
	e := x.estado(t)
	e.Atualizacao = &estado.Atualizacao{EmCursoVersao: "0.3.0", EmCursoDesde: &agora}
	if err := estado.Salvar(x.caminhos.Estado, e); err != nil {
		t.Fatal(err)
	}
	x.up.dica = "0.3.0"
	x.rodar(t)
	if x.up.consultas != 0 || x.iniciados != 0 {
		t.Fatalf("consultas=%d iniciados=%d: uma troca em curso não é atropelada pelo aviso", x.up.consultas, x.iniciados)
	}
}

func TestDesligadaAtualizacaoIgnoraOAviso(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 3)
	x.ag.Atualizacao.Ativa = false
	x.up.dica = "0.3.0"
	x.rodar(t)
	if x.up.consultas != 0 || x.iniciados != 0 {
		t.Fatalf("consultas=%d iniciados=%d", x.up.consultas, x.iniciados)
	}
}

func TestAConsultaDeSeguracaAgoraEDeUmaHora(t *testing.T) {
	if consultaAtualizacao != time.Hour {
		t.Errorf("a consulta de segurança é de %v, esperado 1h", consultaAtualizacao)
	}
}
