package acoes

import (
	"errors"
	"strings"
	"testing"
	"time"

	"cybertec/agente/internal/ajustes"
)

// The old fake answers the three tweak calls with nothing: the tests of the other actions never reach them.
func (s *sistemaFalso) AplicarAjuste(string) (ajustes.Estado, error) {
	return "", errors.New("não usado")
}
func (s *sistemaFalso) DesfazerAjuste(string) (ajustes.Estado, error) {
	return "", errors.New("não usado")
}
func (s *sistemaFalso) LerAjustes() (map[string]ajustes.Estado, error) {
	return nil, errors.New("não usado")
}

type sistemaDeAjustes struct {
	*sistemaFalso
	estado  ajustes.Estado
	falha   error
	pedidos []string
	leitura map[string]ajustes.Estado
}

func (s *sistemaDeAjustes) AplicarAjuste(id string) (ajustes.Estado, error) {
	s.pedidos = append(s.pedidos, "aplicar:"+id)
	return s.estado, s.falha
}
func (s *sistemaDeAjustes) DesfazerAjuste(id string) (ajustes.Estado, error) {
	s.pedidos = append(s.pedidos, "desfazer:"+id)
	return s.estado, s.falha
}
func (s *sistemaDeAjustes) LerAjustes() (map[string]ajustes.Estado, error) {
	s.pedidos = append(s.pedidos, "ler")
	return s.leitura, s.falha
}

const idDoTeste = "0f8fad5b-d9cb-469f-a165-70867728950e"

func TestAjusteAplicarLevaOIDComoAlvo(t *testing.T) {
	s := &sistemaDeAjustes{sistemaFalso: &sistemaFalso{}, estado: ajustes.EstadoAplicado}
	r := Executar(Pedido{ID: idDoTeste, Acao: AjusteAplicar, Alvo: " indexacao_desligar "}, s)
	if r.Resultado != ResultadoOK || r.Codigo != "aplicado" || strings.Join(s.pedidos, ",") != "aplicar:indexacao_desligar" {
		t.Fatalf("%+v %v", r, s.pedidos)
	}
	r = Executar(Pedido{ID: idDoTeste, Acao: AjusteDesfazer, Alvo: "indexacao_desligar"}, &sistemaDeAjustes{sistemaFalso: &sistemaFalso{}, estado: ajustes.EstadoNaoAplicado})
	if r.Resultado != ResultadoOK || r.Codigo != "desfeito" {
		t.Fatalf("%+v", r)
	}
}

func TestAlvoForaDoCatalogoERecusado(t *testing.T) {
	for _, alvo := range []string{"", "bitlocker_desligar", `SOFTWARE\Policies`, "indexacao_desligar;rm", "INDEXACAO_DESLIGAR"} {
		s := &sistemaDeAjustes{sistemaFalso: &sistemaFalso{}}
		r := Executar(Pedido{ID: idDoTeste, Acao: AjusteAplicar, Alvo: alvo}, s)
		if r.Resultado != ResultadoRecusada || len(s.pedidos) != 0 {
			t.Fatalf("%q: %+v %v", alvo, r, s.pedidos)
		}
	}
}

func TestAjusteLerNaoAceitaAlvo(t *testing.T) {
	if _, err := Validar(Pedido{ID: idDoTeste, Acao: AjusteLer, Alvo: "indexacao_desligar"}); err == nil {
		t.Fatal("ajuste_ler não leva alvo")
	}
	if _, err := Validar(Pedido{ID: idDoTeste, Acao: AjusteLer}); err != nil {
		t.Fatal(err)
	}
}

func TestResultadoDoAjusteAplicadoQueReinicia(t *testing.T) {
	s := &sistemaDeAjustes{sistemaFalso: &sistemaFalso{}, estado: ajustes.EstadoAplicado}
	r := Executar(Pedido{ID: idDoTeste, Acao: AjusteAplicar, Alvo: "wpbt_desligar"}, s)
	if r.Codigo != "aplicado" || r.Numeros["reinicia"] != 1 {
		t.Fatalf("%+v", r)
	}
	r = Executar(Pedido{ID: idDoTeste, Acao: AjusteAplicar, Alvo: "indexacao_desligar"}, s)
	if _, tem := r.Numeros["reinicia"]; tem {
		t.Fatalf("%+v", r)
	}
}

func TestResultadoDeFalhaENaoSeAplicaEProtegido(t *testing.T) {
	casos := map[error][2]string{
		errors.New(`C:\x acesso negado`): {ResultadoFalhou, "ajuste"},
		ajustes.ErrNaoSeAplica:           {ResultadoRecusada, "nao_se_aplica"},
		ajustes.ErrProtegido:             {ResultadoRecusada, "protegido"},
	}
	for falha, quer := range casos {
		s := &sistemaDeAjustes{sistemaFalso: &sistemaFalso{}, falha: falha}
		r := Executar(Pedido{ID: idDoTeste, Acao: AjusteAplicar, Alvo: "indexacao_desligar"}, s)
		if r.Resultado != quer[0] || r.Codigo != quer[1] {
			t.Fatalf("%v: %+v", falha, r)
		}
	}
}

func TestLerDevolveUmaLinhaIdDoisPontosEstado(t *testing.T) {
	s := &sistemaDeAjustes{sistemaFalso: &sistemaFalso{}, leitura: map[string]ajustes.Estado{
		"indexacao_desligar": ajustes.EstadoAplicado, "wpbt_desligar": ajustes.EstadoNaoAplicado,
	}}
	r := Executar(Pedido{ID: idDoTeste, Acao: AjusteLer}, s)
	if r.Resultado != ResultadoOK || r.Codigo != "lido" {
		t.Fatalf("%+v", r)
	}
	// In the order of the catalog, only ids of the catalog.
	if strings.Join(r.Detalhes, ",") != "wpbt_desligar:nao_aplicado,indexacao_desligar:aplicado" {
		t.Fatalf("%v", r.Detalhes)
	}
	s.falha = errors.New("x")
	if r := Executar(Pedido{ID: idDoTeste, Acao: AjusteLer}, s); r.Resultado != ResultadoFalhou {
		t.Fatalf("%+v", r)
	}
}

func TestArgumentosEDeArgumentosDosAjustes(t *testing.T) {
	for _, p := range []Pedido{
		{ID: idDoTeste, Acao: AjusteAplicar, Alvo: "localizacao_desligar"},
		{ID: idDoTeste, Acao: AjusteDesfazer, Alvo: "localizacao_desligar"},
		{ID: idDoTeste, Acao: AjusteLer},
	} {
		args := Argumentos(p)
		quer := 4
		if p.Acao == AjusteLer {
			quer = 3
		}
		if len(args) != quer {
			t.Fatalf("%v", args)
		}
		volta, err := DeArgumentos(args)
		if err != nil || volta.Acao != p.Acao || volta.Alvo != p.Alvo {
			t.Fatalf("%+v %v", volta, err)
		}
	}
	if _, err := DeArgumentos([]string{idDoTeste, AjusteAplicar, "0", "bitlocker_desligar"}); err == nil {
		t.Fatal("o executor também confere o id")
	}
}

func TestAsTresAcoesEstaoNoCatalogo(t *testing.T) {
	for _, a := range []string{AjusteAplicar, AjusteDesfazer, AjusteLer} {
		if !NoCatalogo(a) {
			t.Fatalf("%s fora do catálogo", a)
		}
	}
	if !ComAlvo(AjusteAplicar) || !ComAlvo(AjusteDesfazer) || ComAlvo(AjusteLer) {
		t.Fatal("ComAlvo errado")
	}
}

// Phase 3, part 2 (2026-11-21): two new refusals, and the waits of the tweak actions (removals and optional features can take minutes).
func TestSemDesfazerEPastasNoOneDriveSaoRecusasComCodigoProprio(t *testing.T) {
	r := Executar(Pedido{ID: idDoTeste, Acao: AjusteDesfazer, Alvo: "onedrive_remover"},
		&sistemaDeAjustes{sistemaFalso: &sistemaFalso{}, falha: ajustes.ErrSemDesfazer})
	if r.Resultado != ResultadoRecusada || r.Codigo != "sem_desfazer" {
		t.Fatalf("%+v", r)
	}
	r = Executar(Pedido{ID: idDoTeste, Acao: AjusteAplicar, Alvo: "onedrive_remover"},
		&sistemaDeAjustes{sistemaFalso: &sistemaFalso{}, falha: ajustes.ErrPastasNoOneDrive})
	if r.Resultado != ResultadoRecusada || r.Codigo != "pastas_no_onedrive" {
		t.Fatalf("%+v", r)
	}
}

func TestOsPrazosDosAjustesCabemOsMinutosDeUmRecurso(t *testing.T) {
	for _, a := range []string{AjusteAplicar, AjusteDesfazer} {
		if PrazoDoExecutor(a) != 28*time.Minute {
			t.Errorf("%s: o executor deixa trabalhar até 28 minutos, achei %v", a, PrazoDoExecutor(a))
		}
		if PrazoDaEsperaDoAgente(a) != 30*time.Minute {
			t.Errorf("%s: o agente espera 30 minutos, achei %v", a, PrazoDaEsperaDoAgente(a))
		}
		if PrazoDaEsperaDoAgente(a) <= PrazoDoExecutor(a) {
			t.Errorf("%s: o agente espera mais que o executor", a)
		}
	}
	if PrazoDaEsperaDoAgente(AjusteLer) != 5*time.Minute || PrazoDoExecutor(AjusteLer) != 15*time.Minute {
		t.Errorf("a leitura espera 5 minutos e o executor 15: %v %v", PrazoDaEsperaDoAgente(AjusteLer), PrazoDoExecutor(AjusteLer))
	}
}

// Found on the first real test (2026-11-21): with 60 tweaks only the first 30 lines of the reading reached the server, so the other half
// showed "sem leitura". The reading brings every tweak of the catalog; the other actions keep the 30 of the list.
func TestALeituraTrazOCatalogoInteiroMaisDe30Linhas(t *testing.T) {
	leitura := map[string]ajustes.Estado{}
	for _, id := range ajustes.IDs() {
		leitura[id] = ajustes.EstadoNaoAplicado
	}
	if len(leitura) <= LimiteDeDetalhes {
		t.Fatalf("o catálogo tem só %d ajustes: o teste não prova nada", len(leitura))
	}
	r := Executar(Pedido{ID: idDoTeste, Acao: AjusteLer}, &sistemaDeAjustes{sistemaFalso: &sistemaFalso{}, leitura: leitura})
	if r.Resultado != ResultadoOK || len(r.Detalhes) != len(leitura) {
		t.Fatalf("a leitura trouxe %d linhas de %d: %+v", len(r.Detalhes), len(leitura), r.Resultado)
	}
	if got := len(textosDeDetalhe(make([]string, 0))); got != 0 {
		t.Fatal("lista vazia")
	}
	muitos := make([]string, 50)
	for i := range muitos {
		muitos[i] = "titulo " + string(rune('a'+i%26)) + string(rune('a'+i/26))
	}
	if n := len(textosDeDetalhe(muitos)); n != LimiteDeDetalhes {
		t.Fatalf("as outras ações continuam com %d: %d", LimiteDeDetalhes, n)
	}
}
