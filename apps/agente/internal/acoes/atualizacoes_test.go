package acoes

import (
	"errors"
	"strings"
	"testing"
	"unicode/utf8"
)

// The real result of the update search (David, 2026-11-06: "mostra o resultado completo e de verdade"): how many updates are waiting, how
// many of each kind, whether a restart is pending, and the TITLES of the updates (a short list of texts the system gave, cleaned).

func TestBuscaDeAtualizacoesTrazContagensETitulos(t *testing.T) {
	s := novoReparos()
	s.atualizacoes = Atualizacoes{
		Pendentes: 3, Criticas: 1, Importantes: 1, Drivers: 1, Baixadas: 2, ReinicioPendente: true,
		Titulos: []string{"Atualização cumulativa 2026-10 para Windows 11 (KB5044284)", "Driver de vídeo", "Definição do Defender"},
	}
	r := Executar(Pedido{ID: idBom, Acao: WindowsUpdateBuscar}, s)
	if r.Resultado != ResultadoOK || r.Codigo != "com_pendentes" {
		t.Fatalf("%+v", r)
	}
	for k, v := range map[string]int64{"pendentes": 3, "criticas": 1, "importantes": 1, "drivers": 1, "baixadas": 2, "reinicioPendente": 1} {
		if r.Numeros[k] != v {
			t.Errorf("%s: %d, esperava %d", k, r.Numeros[k], v)
		}
	}
	if len(r.Detalhes) != 3 || r.Detalhes[0] != "Atualização cumulativa 2026-10 para Windows 11 (KB5044284)" {
		t.Errorf("detalhes: %q", r.Detalhes)
	}
}

func TestBuscaSemPendenciasDizEmDia(t *testing.T) {
	s := novoReparos()
	r := Executar(Pedido{ID: idBom, Acao: WindowsUpdateBuscar}, s)
	if r.Resultado != ResultadoOK || r.Codigo != "em_dia" || r.Numeros["pendentes"] != 0 || r.Numeros["reinicioPendente"] != 0 || len(r.Detalhes) != 0 {
		t.Errorf("%+v", r)
	}
}

func TestBuscaQueFalhaLevaOCodigoDoWindows(t *testing.T) {
	s := novoReparos()
	s.erro = &ErroComCodigo{Codigo: 0x8024402C}
	r := Executar(Pedido{ID: idBom, Acao: WindowsUpdateBuscar}, s)
	if r.Resultado != ResultadoFalhou || r.Codigo != "busca" || r.Numeros["hresult"] != 0x8024402C {
		t.Errorf("%+v", r)
	}
	s.erro = errors.New("x")
	if r := Executar(Pedido{ID: idBom, Acao: WindowsUpdateBuscar}, s); r.Codigo != "busca" || len(r.Numeros) != 0 {
		t.Errorf("%+v", r)
	}
}

func TestOsTitulosSaoLimpadosELimitados(t *testing.T) {
	var longos []string
	for i := 0; i < 50; i++ {
		longos = append(longos, "Atualização "+strings.Repeat("x", 300))
	}
	s := novoReparos()
	s.atualizacoes = Atualizacoes{Pendentes: 50, Titulos: append([]string{"com\nquebra\x00e controle\x07", "   ", "\xff\xfeinvalido"}, longos...)}
	r := Executar(Pedido{ID: idBom, Acao: WindowsUpdateBuscar}, s)
	if len(r.Detalhes) > LimiteDeDetalhes {
		t.Errorf("mais de %d detalhes: %d", LimiteDeDetalhes, len(r.Detalhes))
	}
	for _, d := range r.Detalhes {
		if d == "" || !utf8.ValidString(d) || utf8.RuneCountInString(d) > MaxTextoDeDetalhe {
			t.Errorf("detalhe fora das regras: %q", d)
		}
		for _, c := range d {
			if c < 0x20 || (c >= 0x7f && c < 0xa0) {
				t.Errorf("controle em %q", d)
			}
		}
	}
	if len(r.Detalhes) == 0 || r.Detalhes[0] != "com quebra e controle" {
		t.Errorf("o primeiro devia ficar limpo: %q", r.Detalhes)
	}
	// The total is still told in the numbers even when the list is cut.
	if r.Numeros["pendentes"] != 50 {
		t.Errorf("pendentes: %d", r.Numeros["pendentes"])
	}
}

func TestSoABuscaLevaDetalhes(t *testing.T) {
	// No other action puts texts in its result.
	s := novoReparos()
	for _, a := range []string{CorrecaoRapida, CorrecaoProfunda, RedeRedefinir, MedirTemperatura} {
		if r := Executar(Pedido{ID: idBom, Acao: a}, s); len(r.Detalhes) != 0 {
			t.Errorf("%s: %q", a, r.Detalhes)
		}
	}
}

func TestOPrazoDaBuscaEMaiorQueODasOutras(t *testing.T) {
	if PrazoDaEsperaDoAgente(WindowsUpdateBuscar) != 10*60e9 {
		t.Errorf("a busca espera até 10 minutos: %v", PrazoDaEsperaDoAgente(WindowsUpdateBuscar))
	}
	if PrazoDaEsperaDoAgente(WindowsUpdateBuscar) >= PrazoDoExecutor(WindowsUpdateBuscar) {
		t.Error("o agente espera menos que o limite do executor")
	}
}
