package servidor

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"
)

// The events of the agent (2026-11-15): a batch of fixed codes with the moment, to the endpoint of the agent.

func TestEventosMandaOLoteComACredencialDoAgente(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"gravados":2,"recusados":0}`))
	})
	quando := time.Date(2026, 11, 15, 9, 30, 0, 0, time.UTC)
	err := clienteDe(t, srv).Eventos(context.Background(), tokenOk, impressao, []EventoDoAgente{
		{Codigo: "COLETA_FALHOU", OcorridoEm: quando},
		{Codigo: "SERVIDOR_INACESSIVEL", OcorridoEm: quando.Add(time.Minute)},
	})
	if err != nil {
		t.Fatal(err)
	}
	p := (*vistos)[0]
	if p.metodo != "POST" || p.caminho != "/api/agente/eventos" {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
	if p.cabecalhos.Get("Authorization") != "Bearer "+tokenOk || p.cabecalhos.Get("X-Agente-Impressao") != impressao {
		t.Errorf("credencial: %v", p.cabecalhos)
	}
	lista, _ := p.corpo["eventos"].([]any)
	if len(lista) != 2 {
		t.Fatalf("corpo: %v", p.corpo)
	}
	primeiro, _ := lista[0].(map[string]any)
	// Only the code and the moment: nothing else goes.
	if len(primeiro) != 2 || primeiro["codigo"] != "COLETA_FALHOU" || primeiro["ocorridoEm"] != "2026-11-15T09:30:00Z" {
		t.Errorf("evento: %v", primeiro)
	}
}

func TestEventosRespostas(t *testing.T) {
	casos := []struct {
		status  int
		confere func(error) bool
	}{
		{http.StatusOK, func(e error) bool { return e == nil }},
		{http.StatusBadRequest, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) }},
		{http.StatusUnauthorized, func(e error) bool { return errors.Is(e, ErrNaoAutorizado) }},
		{http.StatusInternalServerError, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }},
	}
	for _, c := range casos {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(c.status)
			_, _ = w.Write([]byte(`{"gravados":1,"recusados":0}`))
		})
		err := clienteDe(t, srv).Eventos(context.Background(), tokenOk, impressao, []EventoDoAgente{{Codigo: "COLETA_FALHOU", OcorridoEm: time.Now()}})
		if !c.confere(err) {
			t.Errorf("status %d: erro inesperado %v", c.status, err)
		}
	}
}

func TestEventosSemNadaParaMandarNaoFazPedido(t *testing.T) {
	srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {})
	if err := clienteDe(t, srv).Eventos(context.Background(), tokenOk, impressao, nil); err != nil {
		t.Fatal(err)
	}
	if n.Load() != 0 {
		t.Fatal("lista vazia não manda pedido")
	}
}
