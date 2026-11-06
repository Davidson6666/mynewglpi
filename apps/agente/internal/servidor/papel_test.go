package servidor

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

// The wallpaper picture (2026-11-06): the agent downloads the picture of an action that was handed to it.

const idDaAcaoDoPapel = "1c337c5b-789d-4b2f-8bfe-784851aba397"

func TestImagemDaAcaoBaixaComACredencialDoAgente(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write([]byte("bytes-da-imagem"))
	})
	var recebido []byte
	err := clienteDe(t, srv).ImagemDaAcao(context.Background(), tokenOk, impressao, idDaAcaoDoPapel, 1000, func(r io.Reader) error {
		var e error
		recebido, e = io.ReadAll(r)
		return e
	})
	if err != nil {
		t.Fatal(err)
	}
	if string(recebido) != "bytes-da-imagem" {
		t.Errorf("recebeu %q", recebido)
	}
	p := (*vistos)[0]
	if p.metodo != "GET" || p.caminho != "/api/agente/acoes/"+idDaAcaoDoPapel+"/imagem" {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
	if p.cabecalhos.Get("Authorization") != "Bearer "+tokenOk || p.cabecalhos.Get("X-Agente-Impressao") != impressao {
		t.Errorf("credencial: %v", p.cabecalhos)
	}
}

func TestImagemDaAcaoEntregaNoMaximoOLimiteMaisUmByte(t *testing.T) {
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(strings.Repeat("x", 5000)))
	})
	var recebido []byte
	err := clienteDe(t, srv).ImagemDaAcao(context.Background(), tokenOk, impressao, idDaAcaoDoPapel, 1000, func(r io.Reader) error {
		recebido, _ = io.ReadAll(r)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(recebido) != 1001 { // the limit plus one byte: enough for the caller to see it is bigger than announced
		t.Errorf("entregou %d bytes, esperado 1001", len(recebido))
	}
}

func TestImagemDaAcaoRecusaStatusRuimSemChamarQuemConsome(t *testing.T) {
	for status, quer := range map[int]func(error) bool{
		http.StatusUnauthorized: func(e error) bool { return errors.Is(e, ErrNaoAutorizado) },
		http.StatusNotFound:     func(e error) bool { var x *ErroRecusado; return errors.As(e, &x) },
		http.StatusBadGateway:   func(e error) bool { var x *ErroServidor; return errors.As(e, &x) },
	} {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(status) })
		chamou := false
		err := clienteDe(t, srv).ImagemDaAcao(context.Background(), tokenOk, impressao, idDaAcaoDoPapel, 10, func(io.Reader) error {
			chamou = true
			return nil
		})
		if err == nil || !quer(err) || chamou {
			t.Errorf("status %d: err=%v chamou=%v", status, err, chamou)
		}
	}
}

func TestImagemDaAcaoRecusaIdEImpressaoForaDoFormatoSemFazerPedido(t *testing.T) {
	srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("x")) })
	c := clienteDe(t, srv)
	for _, id := range []string{"", "../acoes", idDaAcaoDoPapel + "/x", "não-é-uuid"} {
		if err := c.ImagemDaAcao(context.Background(), tokenOk, impressao, id, 10, func(io.Reader) error { return nil }); err == nil {
			t.Errorf("o id %q foi aceito", id)
		}
	}
	if err := c.ImagemDaAcao(context.Background(), tokenOk, "curta", idDaAcaoDoPapel, 10, func(io.Reader) error { return nil }); err == nil {
		t.Error("impressão digital curta foi aceita")
	}
	if n.Load() != 0 {
		t.Errorf("houve %d pedidos ao servidor", n.Load())
	}
}
