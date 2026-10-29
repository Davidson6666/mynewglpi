package instaladorrede

import (
	"reflect"
	"testing"
)

func TestSelecaoAceitaTodasNumerosEIntervalos(t *testing.T) {
	casos := map[string][]int{
		"todas":     {0, 1, 2, 3, 4, 5},
		" TODAS ":   {0, 1, 2, 3, 4, 5},
		"1":         {0},
		"1,3":       {0, 2},
		"2-4":       {1, 2, 3},
		"1, 3, 5-6": {0, 2, 4, 5},
		"3,1,3":     {0, 2},
		"6-5":       nil,
	}
	for entrada, esperado := range casos {
		got, err := ParseSelecao(entrada, 6)
		if esperado == nil {
			if err == nil {
				t.Errorf("%q devia dar erro", entrada)
			}
			continue
		}
		if err != nil || !reflect.DeepEqual(got, esperado) {
			t.Errorf("%q: %v %v, esperava %v", entrada, got, err, esperado)
		}
	}
}

func TestSelecaoRecusaForaDaListaEEntradaInvalida(t *testing.T) {
	for _, ruim := range []string{"", "0", "7", "1-9", "a", "1;2", "-3", "1,,2", "nenhuma"} {
		if _, err := ParseSelecao(ruim, 6); err == nil {
			t.Errorf("%q devia dar erro", ruim)
		}
	}
}

func TestSelecaoComListaVaziaNaoEscolheNada(t *testing.T) {
	if _, err := ParseSelecao("todas", 0); err == nil {
		t.Error("sem máquinas não há o que escolher")
	}
}

func TestFormatoDoCodigoDeImplantacao(t *testing.T) {
	for _, bom := range []string{"IMPL-ABCD-EFGH-JKMN-PQRS", "impl-abcd-efgh-jkmn-pqrs", " IMPLABCDEFGHJKMNPQRS "} {
		if !CodigoParece(bom) {
			t.Errorf("%q devia parecer um código", bom)
		}
	}
	for _, ruim := range []string{"", "ABCD-EFGH-JKMN-PQRS", "IMPL-ABCD", "IMPL-0OIL-EFGH-JKMN-PQRS", "IMPL-ABCD-EFGH-JKMN-PQRS-TUVW", "1234567890ABCDEF"} {
		if CodigoParece(ruim) {
			t.Errorf("%q não devia parecer um código de implantação", ruim)
		}
	}
}
