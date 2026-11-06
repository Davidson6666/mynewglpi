package servidor

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestAtualizacaoPerguntaComACredencialEDevolveOTextoComoVeio(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"manifesto":"{\"versao\":\"0.6.0\"}","assinatura":"c2ln"}`))
	})
	o, err := clienteDe(t, srv).Atualizacao(context.Background(), tokenOk, impressao, "windows-amd64")
	if err != nil {
		t.Fatal(err)
	}
	if o.Manifesto != `{"versao":"0.6.0"}` || o.Assinatura != "c2ln" {
		t.Errorf("oferta: %+v", o)
	}
	p := (*vistos)[0]
	if p.metodo != "GET" || p.caminho != "/api/agente/atualizacao" {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
	if p.cabecalhos.Get("Authorization") != "Bearer "+tokenOk || p.cabecalhos.Get("X-Agente-Impressao") != impressao {
		t.Error("faltou a credencial do agente")
	}
}

func TestAtualizacaoSemOfertaEOutrosStatus(t *testing.T) {
	casos := []struct {
		nome   string
		status int
		corpo  string
		quer   func(error) bool
	}{
		{"204 é sem oferta", http.StatusNoContent, "", func(e error) bool { return errors.Is(e, ErroSemOferta) }},
		{"401", http.StatusUnauthorized, `{"mensagem":"x"}`, func(e error) bool { return errors.Is(e, ErrNaoAutorizado) }},
		{"429", http.StatusTooManyRequests, `{}`, func(e error) bool { return errors.Is(e, ErrLimite) }},
		{"302 não segue", http.StatusFound, ``, func(e error) bool { return errors.Is(e, ErrRedirecionamento) }},
		{"500", http.StatusInternalServerError, ``, func(e error) bool { var x *ErroServidor; return errors.As(e, &x) }},
		{"200 sem os campos", http.StatusOK, `{"manifesto":""}`, func(e error) bool { var x *ErroResposta; return errors.As(e, &x) }},
		{"200 que não é json", http.StatusOK, `lixo`, func(e error) bool { var x *ErroResposta; return errors.As(e, &x) }},
	}
	for _, c := range casos {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
			if c.status == http.StatusFound {
				w.Header().Set("Location", "https://outro.exemplo/")
			}
			w.WriteHeader(c.status)
			_, _ = w.Write([]byte(c.corpo))
		})
		_, err := clienteDe(t, srv).Atualizacao(context.Background(), tokenOk, impressao, "windows-amd64")
		if err == nil || !c.quer(err) {
			t.Errorf("%s: err=%v", c.nome, err)
		}
	}
}

func TestBaixarArquivoLimitaOQueEntregaAoConsumidor(t *testing.T) {
	grande := bytes.Repeat([]byte("a"), 5000)
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/octet-stream")
		_, _ = w.Write(grande)
	})
	var recebido []byte
	err := clienteDe(t, srv).BaixarArquivo(context.Background(), tokenOk, impressao, "windows-amd64", "0.6.0", 1000, func(r io.Reader) error {
		var err error
		recebido, err = io.ReadAll(r)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(recebido) != 1001 { // the limit plus one byte: enough for the caller to see that the file is bigger than announced
		t.Errorf("entregou %d bytes, esperado 1001", len(recebido))
	}
	p := (*vistos)[0]
	if p.caminho != "/api/agente/atualizacao/arquivo" {
		t.Errorf("caminho: %s", p.caminho)
	}
}

func TestBaixarArquivoRecusaStatusRuim(t *testing.T) {
	for status, quer := range map[int]func(error) bool{
		http.StatusUnauthorized: func(e error) bool { return errors.Is(e, ErrNaoAutorizado) },
		http.StatusNotFound:     func(e error) bool { var x *ErroRecusado; return errors.As(e, &x) },
		http.StatusBadGateway:   func(e error) bool { var x *ErroServidor; return errors.As(e, &x) },
	} {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(status) })
		chamou := false
		err := clienteDe(t, srv).BaixarArquivo(context.Background(), tokenOk, impressao, "windows-amd64", "0.6.0", 10, func(io.Reader) error {
			chamou = true
			return nil
		})
		if err == nil || !quer(err) || chamou {
			t.Errorf("status %d: err=%v chamou=%v", status, err, chamou)
		}
	}
}

func TestRelatarAtualizacaoEnviaSoCodigos(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	err := clienteDe(t, srv).RelatarAtualizacao(context.Background(), tokenOk, impressao, "0.5.0", "0.6.0", "recusada", "hash_diferente")
	if err != nil {
		t.Fatal(err)
	}
	p := (*vistos)[0]
	if p.metodo != "POST" || p.caminho != "/api/agente/atualizacao/resultado" {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
	if len(p.corpo) != 4 || p.corpo["versaoOrigem"] != "0.5.0" || p.corpo["versaoAlvo"] != "0.6.0" || p.corpo["resultado"] != "recusada" || p.corpo["motivo"] != "hash_diferente" {
		t.Errorf("corpo fora do contrato: %v", p.corpo)
	}
	if p.cabecalhos.Get("Authorization") != "Bearer "+tokenOk {
		t.Error("faltou a credencial")
	}
}

func TestPedidosDeAtualizacaoSoVaoParaOServidorConfigurado(t *testing.T) {
	// The restricted dialer is the same transport as every other call: nothing here may reach another host.
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	c := clienteDe(t, srv)
	if _, err := c.Atualizacao(context.Background(), tokenOk, "curta", "windows-amd64"); err == nil || !strings.Contains(err.Error(), "impressão") {
		t.Errorf("impressão inválida tinha que ser recusada antes de qualquer pedido: %v", err)
	}
}
