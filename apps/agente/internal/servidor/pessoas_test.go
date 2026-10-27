package servidor

import (
	"context"
	"errors"
	"io"
	"net/http"
	"testing"

	"cybertec/agente/internal/pessoas"
)

func TestPessoasEnviaSoONomeEOSetorComACredencialDoAgente(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `{"total":2}`) })
	lista := []pessoas.Pessoa{{Nome: "Maria da Silva", Setor: "Financeiro"}, {Nome: "João Souza"}}
	if err := clienteDe(t, srv).Pessoas(context.Background(), tokenOk, impressao, lista); err != nil {
		t.Fatal(err)
	}
	p := (*vistos)[0]
	if p.metodo != "POST" || p.caminho != "/api/agente/pessoas" || p.cabecalhos.Get("Authorization") != "Bearer "+tokenOk || p.cabecalhos.Get("X-Agente-Impressao") != impressao {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
	if len(p.corpo) != 1 {
		t.Errorf("o corpo tem só a lista: %v", p.corpo)
	}
	itens, _ := p.corpo["pessoas"].([]any)
	if len(itens) != 2 {
		t.Fatalf("pessoas: %v", p.corpo["pessoas"])
	}
	segunda, _ := itens[1].(map[string]any)
	if segunda["nome"] != "João Souza" || len(segunda) != 1 {
		t.Errorf("sem setor, o campo não vai: %v", segunda)
	}
}

func TestPessoasListaVaziaVaiComoListaEnaoComoNulo(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `{"total":0}`) })
	if err := clienteDe(t, srv).Pessoas(context.Background(), tokenOk, impressao, nil); err != nil {
		t.Fatal(err)
	}
	itens, ok := (*vistos)[0].corpo["pessoas"].([]any)
	if !ok || len(itens) != 0 {
		t.Errorf("devia ser uma lista vazia: %v", (*vistos)[0].corpo)
	}
}

func TestPessoasTraduzAsRespostasDoServidor(t *testing.T) {
	casos := []struct {
		status  int
		confere func(error) bool
	}{
		{401, func(e error) bool { return errors.Is(e, ErrNaoAutorizado) }},
		{429, func(e error) bool { return errors.Is(e, ErrLimite) }},
		// Final answers for THIS list: the machine was approved already (409) or the list is not valid (422, 400).
		{409, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) && r.Status == 409 }},
		{422, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) && r.Status == 422 }},
		{400, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) && r.Status == 400 }},
		{500, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }},
	}
	for _, c := range casos {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(c.status)
			_, _ = io.WriteString(w, `{"mensagem":"x"}`)
		})
		if err := clienteDe(t, srv).Pessoas(context.Background(), tokenOk, impressao, []pessoas.Pessoa{{Nome: "Maria Souza"}}); err == nil || !c.confere(err) {
			t.Errorf("%d: %v", c.status, err)
		}
	}
}

func TestPessoasComImpressaoRuimNemChegaARede(t *testing.T) {
	srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `{}`) })
	if err := clienteDe(t, srv).Pessoas(context.Background(), tokenOk, "../x", nil); err == nil {
		t.Error("devia recusar")
	}
	if n.Load() != 0 {
		t.Errorf("houve %d requisições", n.Load())
	}
}
