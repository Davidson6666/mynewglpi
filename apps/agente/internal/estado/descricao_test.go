package estado

import (
	"os"
	"strings"
	"testing"
	"time"
)

func TestDescreverUsaAsFrasesQueOGuiaCita(t *testing.T) {
	agora := time.Date(2026, 10, 24, 12, 0, 0, 0, time.UTC)
	casos := map[string]struct {
		e    Estado
		quer []string
	}{
		"nunca enviou, falhou": {
			Estado{Situacao: "ativo", Inventario: &Inventario{UltimoResultado: "falha"}},
			[]string{"Situação do agente: ativo", "Inventário: ainda não enviado (último resultado: falha)"},
		},
		"nunca enviou, recusado": {
			Estado{Situacao: "ativo", Inventario: &Inventario{UltimoResultado: "recusado"}},
			[]string{"Inventário: ainda não enviado (último resultado: recusado)"},
		},
		"já enviou antes, último deu falha": {
			Estado{Situacao: "ativo", Inventario: &Inventario{UltimoEnvioEm: &agora, UltimoResultado: "falha"}},
			[]string{"Último inventário enviado: ", "(resultado: falha)"},
		},
		"fila": {
			Estado{Situacao: "ativo", Inventario: &Inventario{UltimoEnvioEm: &agora, UltimoResultado: "ok", NaFila: 3}},
			[]string{"(resultado: ok)", "Inventários esperando na fila para entregar: 3"},
		},
		"nunca enviou e sem resultado": {
			Estado{Situacao: "ativo", Inventario: &Inventario{}},
			[]string{"Inventário: ainda não enviado (último resultado: nenhum)"},
		},
		"sem nada": {
			Estado{},
			[]string{"Situação do agente: desconhecida"},
		},
	}
	for nome, c := range casos {
		texto := strings.Join(Descrever(c.e), "\n")
		for _, q := range c.quer {
			if !strings.Contains(texto, q) {
				t.Errorf("%s: falta %q em:\n%s", nome, q, texto)
			}
		}
	}
	// No queue line when nothing is waiting, no "never sent" line once something went out.
	texto := strings.Join(Descrever(Estado{Inventario: &Inventario{UltimoEnvioEm: &agora, UltimoResultado: "ok"}}), "\n")
	if strings.Contains(texto, FraseFila) || strings.Contains(texto, FraseNaoEnviado) {
		t.Errorf("linhas demais:\n%s", texto)
	}
}

func TestCarregarAceitaArquivoComMarcaDeOrdemDeBytes(t *testing.T) {
	caminho := t.TempDir() + "/estado.json"
	if err := os.WriteFile(caminho, append([]byte{0xEF, 0xBB, 0xBF}, []byte(`{"registrado":true,"situacao":"ativo"}`)...), 0o600); err != nil {
		t.Fatal(err)
	}
	e, err := Carregar(caminho)
	if err != nil || !e.Registrado || e.Situacao != "ativo" {
		t.Fatalf("%+v %v", e, err)
	}
}
