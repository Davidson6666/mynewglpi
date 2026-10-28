package servidor

import (
	"context"
	"errors"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"testing"
)

const (
	impressaoA = "1111111111111111111111111111111111111111111111111111111111111111"
	impressaoB = "2222222222222222222222222222222222222222222222222222222222222222"
)

// TestIntegracaoComAAPIReal talks to the REAL API (started by teste-integracao/integracao.mjs on
// the test database), through an HTTPS front whose certificate this test trusts. It proves that the
// agent's client and the server's contract agree: enrollment, heartbeat, single-use code, clone
// detection and revocation. Skipped unless AGENTE_API_URL and the two codes are set.
func TestIntegracaoComAAPIReal(t *testing.T) {
	api, cod1, cod2 := os.Getenv("AGENTE_API_URL"), os.Getenv("AGENTE_CODIGO"), os.Getenv("AGENTE_CODIGO2")
	if api == "" || cod1 == "" || cod2 == "" {
		t.Skip("precisa da API de teste: rode teste-integracao/integracao.mjs")
	}
	alvo, err := url.Parse(api)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewTLSServer(httputil.NewSingleHostReverseProxy(alvo))
	defer srv.Close()
	c := clienteDe(t, srv)
	ctx := context.Background()

	// --- Machine 1: enrollment, heartbeat, code used twice, clone ---
	r, err := c.Registrar(ctx, cod1, impressaoA)
	if err != nil {
		t.Fatalf("registro: %v", err)
	}
	if r.IntervaloBatimentoSegundos != 300 || r.IntervaloInventarioSegundos != 86400 || !ValidarToken(r.Token) {
		t.Fatalf("resposta fora do contrato: %+v", r)
	}
	if err := c.Batimento(ctx, r.Token, impressaoA); err != nil {
		t.Fatalf("batimento: %v", err)
	}
	var recusado *ErroRecusado
	if _, err := c.Registrar(ctx, cod1, impressaoB); !errors.As(err, &recusado) || recusado.Status != 400 {
		t.Fatalf("o código usado duas vezes deveria ser recusado (400): %v", err)
	}
	// The same token with another fingerprint: a copy. Refused, and the original is revoked too.
	if err := c.Batimento(ctx, r.Token, impressaoB); !errors.Is(err, ErrNaoAutorizado) {
		t.Fatalf("cópia deveria dar 401: %v", err)
	}
	if err := c.Batimento(ctx, r.Token, impressaoA); !errors.Is(err, ErrNaoAutorizado) {
		t.Fatalf("o agente original deveria estar revogado (401): %v", err)
	}
	// A token nobody knows.
	if err := c.Batimento(ctx, "cba_"+string(make([]byte, 0))+"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", impressaoA); !errors.Is(err, ErrNaoAutorizado) {
		t.Fatalf("token desconhecido deveria dar 401: %v", err)
	}

	// --- Machine 2: left registered and alive, for the database check ---
	r2, err := c.Registrar(ctx, cod2, impressaoA)
	if err != nil {
		t.Fatalf("registro 2: %v", err)
	}
	for i := 0; i < 3; i++ {
		if err := c.Batimento(ctx, r2.Token, impressaoA); err != nil {
			t.Fatalf("batimento 2: %v", err)
		}
	}

	// --- The portal of this computer (docs/acesso-pelo-pc.md): the real server makes the link of ITS machine ---
	bruto, err := c.pedirLinkPc(ctx, r2.Token, impressaoA)
	if err != nil {
		t.Fatalf("link do portal do computador: %v", err)
	}
	// The test API runs with an http address (APP_URL); in production it is https, which ValidarLinkPc requires.
	u, err := url.Parse(bruto)
	if err != nil || u.Path != "/pc" || u.RawQuery != "" {
		t.Fatalf("link fora do contrato: %q", bruto)
	}
	u.Scheme = "https"
	if err := ValidarLinkPc(u.String(), u.Host); err != nil {
		t.Fatalf("o link do servidor devia passar na validação do agente: %v", err)
	}
}
