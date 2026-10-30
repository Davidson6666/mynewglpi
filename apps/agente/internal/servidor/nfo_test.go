package servidor

import (
	"bytes"
	"context"
	"crypto/x509"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

// servidorDeNfo is a TLS server that keeps the raw body it receives and answers with the status it is given.
func servidorDeNfo(t *testing.T, status int) (*httptest.Server, *[]byte, *http.Header, *string) {
	t.Helper()
	var corpo []byte
	var cab http.Header
	var caminho string
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		corpo, _ = io.ReadAll(r.Body)
		cab = r.Header.Clone()
		caminho = r.Method + " " + r.URL.Path
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, `{"id":"x"}`)
	}))
	t.Cleanup(srv.Close)
	return srv, &corpo, &cab, &caminho
}

func clienteDoNfo(t *testing.T, srv *httptest.Server) *Cliente {
	t.Helper()
	base, _ := url.Parse(srv.URL)
	raizes := x509.NewCertPool()
	raizes.AddCert(srv.Certificate())
	return novo(base, "0.16.0", raizes)
}

func TestEnviarNfoMandaOGzipCruComOsCabecalhosDoAgente(t *testing.T) {
	srv, corpo, cab, caminho := servidorDeNfo(t, http.StatusCreated)
	gz := []byte{0x1f, 0x8b, 8, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17}
	if err := clienteDoNfo(t, srv).EnviarNfo(context.Background(), tokenOk, impressao, idDaAcao, gz); err != nil {
		t.Fatal(err)
	}
	if *caminho != "POST /api/agente/acoes/"+idDaAcao+"/nfo" {
		t.Errorf("pedido: %s", *caminho)
	}
	if !bytes.Equal(*corpo, gz) {
		t.Error("o corpo tem de ser exatamente o gzip, sem JSON em volta")
	}
	if cab.Get("Content-Type") != "application/gzip" {
		t.Errorf("tipo: %q", cab.Get("Content-Type"))
	}
	if cab.Get("Authorization") != "Bearer "+tokenOk || cab.Get("X-Agente-Impressao") != impressao {
		t.Errorf("faltam o token e a impressão digital nos cabeçalhos: %v", *cab)
	}
}

func TestEnviarNfoTraduzOsStatusDoServidor(t *testing.T) {
	gz := bytes.Repeat([]byte{0x1f}, 40)
	casos := []struct {
		status int
		quer   func(error) bool
		nome   string
	}{
		{http.StatusConflict, func(e error) bool { return errors.Is(e, ErrNfoJaEnviado) }, "409 é \"já enviado\""},
		{http.StatusUnauthorized, func(e error) bool { return errors.Is(e, ErrNaoAutorizado) }, "401"},
		{http.StatusNotFound, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) }, "404 é recusa final"},
		{http.StatusBadRequest, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) }, "400 é recusa final"},
		{http.StatusRequestEntityTooLarge, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) }, "413 é recusa final"},
		{http.StatusServiceUnavailable, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }, "503 pode ser tentado de novo"},
		{http.StatusUnprocessableEntity, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }, "422"},
	}
	for _, c := range casos {
		srv, _, _, _ := servidorDeNfo(t, c.status)
		err := clienteDoNfo(t, srv).EnviarNfo(context.Background(), tokenOk, impressao, idDaAcao, gz)
		if err == nil || !c.quer(err) {
			t.Errorf("%s: %v", c.nome, err)
		}
	}
}

func TestEnviarNfoRecusaAntesDaRedeIdImpressaoOuTamanhoForaDoCombinado(t *testing.T) {
	srv, _, _, caminho := servidorDeNfo(t, http.StatusCreated)
	c := clienteDoNfo(t, srv)
	gz := bytes.Repeat([]byte{0x1f}, 40)
	if c.EnviarNfo(context.Background(), tokenOk, impressao, "../x", gz) == nil {
		t.Error("id que não é UUID devia ser recusado")
	}
	if c.EnviarNfo(context.Background(), tokenOk, "curta", idDaAcao, gz) == nil {
		t.Error("impressão digital fora do formato devia ser recusada")
	}
	if c.EnviarNfo(context.Background(), tokenOk, impressao, idDaAcao, nil) == nil {
		t.Error("arquivo vazio devia ser recusado")
	}
	if c.EnviarNfo(context.Background(), tokenOk, impressao, idDaAcao, make([]byte, LimiteNfoCompactado+1)) == nil {
		t.Error("acima do limite devia ser recusado")
	}
	if *caminho != "" {
		t.Errorf("nada devia ter ido à rede, foi: %s", *caminho)
	}
}
