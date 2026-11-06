package servidor

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"testing"
)

// The heartbeat answer may carry the number of the stable version (David, 2026-11-06): the client keeps it for the self-update. Anything
// that is not a plain version number is ignored, and an answer without it clears the last one.

func TestOBatimentoGuardaAVersaoQueOServidorAvisa(t *testing.T) {
	resposta := `{"ok":true,"atualizacao":{"versao":"0.20.1"}}`
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, resposta) })
	c := clienteDe(t, srv)
	if c.DicaDeAtualizacao() != "" {
		t.Fatal("antes de qualquer batimento não há aviso")
	}
	if err := c.Batimento(context.Background(), tokenOk, impressao); err != nil {
		t.Fatal(err)
	}
	if got := c.DicaDeAtualizacao(); got != "0.20.1" {
		t.Fatalf("aviso: %q", got)
	}
	// The next heartbeat without the hint clears it (the stable version was paused or is the one that runs).
	resposta = `{"ok":true}`
	if err := c.Batimento(context.Background(), tokenOk, impressao); err != nil {
		t.Fatal(err)
	}
	if got := c.DicaDeAtualizacao(); got != "" {
		t.Fatalf("sem aviso no batimento, o aviso antigo some: %q", got)
	}
}

func TestSoUmNumeroDeVersaoComumVale(t *testing.T) {
	for _, ruim := range []string{"", "0.20", "0.20.1.2", "v0.20.1", "0.20.1-beta", "../0.20.1", "0.20.1 ", " 0.20.1", "0.20.1\n", "abc", "0.20.1;calc", "99999999999999999999.0.0", "1.2.3\u0000"} {
		resposta := `{"ok":true,"atualizacao":{"versao":` + quote(ruim) + `}}`
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, resposta) })
		c := clienteDe(t, srv)
		if err := c.Batimento(context.Background(), tokenOk, impressao); err != nil {
			t.Fatal(err)
		}
		if got := c.DicaDeAtualizacao(); got != "" {
			t.Errorf("%q devia ser ignorado, ficou %q", ruim, got)
		}
	}
	// A body that is not even the expected shape never breaks the heartbeat.
	for _, estranho := range []string{`{"ok":true,"atualizacao":"0.20.1"}`, `{"ok":true,"atualizacao":null}`, `{"ok":true,"atualizacao":{"versao":5}}`, `não é json`, ``} {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, estranho) })
		c := clienteDe(t, srv)
		if err := c.Batimento(context.Background(), tokenOk, impressao); err != nil {
			t.Errorf("%q: o batimento não pode falhar por causa do aviso: %v", estranho, err)
		}
		if got := c.DicaDeAtualizacao(); got != "" {
			t.Errorf("%q: %q", estranho, got)
		}
	}
}

func quote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
