package servidor

import (
	"context"
	"net/http"
	"net/url"
	"testing"
)

// Server move (2026-11-18): before switching to the new address, the agent asks it "are you the system, and are you up?". The answer
// has to be 200 with {"ok":true}; the question carries no credential at all.

func TestSaudeSoAceita200ComOkVerdadeiro(t *testing.T) {
	casos := []struct {
		nome   string
		status int
		corpo  string
		quer   bool
	}{
		{"saudável", 200, `{"ok":true}`, true},
		{"200 mas ok falso", 200, `{"ok":false}`, false},
		{"página qualquer com 200", 200, `<html>Bem-vindo</html>`, false},
		{"erro do servidor", 500, `{"ok":true}`, false},
		{"proxy ruim", 502, ``, false},
		{"não autorizado", 401, `{"ok":true}`, false},
	}
	for _, c := range casos {
		t.Run(c.nome, func(t *testing.T) {
			srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(c.status)
				_, _ = w.Write([]byte(c.corpo))
			})
			if got := clienteDe(t, srv).Saude(context.Background()); got != c.quer {
				t.Fatalf("Saude = %v, queria %v", got, c.quer)
			}
			p := (*vistos)[0]
			if p.metodo != "GET" || p.caminho != "/api/saude" {
				t.Errorf("a sonda pediu %s %s", p.metodo, p.caminho)
			}
		})
	}
}

func TestSaudeNaoLevaNenhumaCredencial(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte(`{"ok":true}`)) })
	if !clienteDe(t, srv).Saude(context.Background()) {
		t.Fatal("deveria estar saudável")
	}
	cab := (*vistos)[0].cabecalhos
	for _, nome := range []string{"Authorization", "X-Agente-Impressao", "Cookie"} {
		if cab.Get(nome) != "" {
			t.Errorf("a sonda mandou %s: não pode levar credencial", nome)
		}
	}
}

func TestSaudeNaoSegueRedirecionamento(t *testing.T) {
	destinoVisitado := false
	outro, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		destinoVisitado = true
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, outro.URL+"/api/saude", http.StatusFound)
	})
	if clienteDe(t, srv).Saude(context.Background()) {
		t.Fatal("um redirecionamento não pode contar como o servidor novo")
	}
	if destinoVisitado {
		t.Fatal("a sonda seguiu o redirecionamento")
	}
}

func TestSaudeFalhaComServidorDesligado(t *testing.T) {
	srv, _, _ := servidorFalso(t, func(http.ResponseWriter, *http.Request) {})
	c := clienteDe(t, srv)
	srv.Close()
	if c.Saude(context.Background()) {
		t.Fatal("servidor desligado não pode contar como saudável")
	}
}

func TestSaudeConfereOCertificado(t *testing.T) {
	// The production client (system roots) does not trust the test server's certificate: the probe must fail, not skip the check.
	srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte(`{"ok":true}`)) })
	base, _ := url.Parse(srv.URL)
	if Novo(base, "0.25.0").Saude(context.Background()) {
		t.Fatal("conectou com um certificado que o Windows não conhece")
	}
	if n.Load() != 0 {
		t.Fatal("a requisição chegou ao servidor: o certificado não está sendo verificado")
	}
}
