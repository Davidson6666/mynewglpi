package servidor

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

const codigoDoLink = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde"

func respostaComLink(srvURL string) func(w http.ResponseWriter, r *http.Request) {
	return func(w http.ResponseWriter, r *http.Request) {
		host := strings.TrimPrefix(srvURL, "https://")
		_, _ = io.WriteString(w, `{"url":"https://`+host+`/pc#token=`+codigoDoLink+`","expiraEm":"2026-10-28T12:00:00.000Z"}`)
	}
}

func TestLinkPcPedeComACredencialDoAgenteEDevolveOLinkDoProprioServidor(t *testing.T) {
	var srvURL string
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { respostaComLink(srvURL)(w, r) })
	srvURL = srv.URL
	link, err := clienteDe(t, srv).LinkPc(context.Background(), tokenOk, impressao)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(link, "/pc#token="+codigoDoLink) {
		t.Errorf("link: %q", link)
	}
	p := (*vistos)[0]
	if p.metodo != "POST" || p.caminho != "/api/agente/link-pc" || p.cabecalhos.Get("Authorization") != "Bearer "+tokenOk || p.cabecalhos.Get("X-Agente-Impressao") != impressao {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
	if len(p.corpo) != 0 {
		t.Errorf("o corpo vai vazio: o servidor sabe qual é a máquina pela credencial: %v", p.corpo)
	}
}

func TestLinkPcTraduzAsRespostasDoServidor(t *testing.T) {
	casos := []struct {
		status  int
		confere func(error) bool
	}{
		{401, func(e error) bool { return errors.Is(e, ErrNaoAutorizado) }},
		{409, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) && r.Status == 409 }},
		{429, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) && r.Status == 429 }},
		{500, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }},
	}
	for _, c := range casos {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(c.status)
			_, _ = io.WriteString(w, `{"mensagem":"Esta máquina ainda aguarda a aprovação da equipe."}`)
		})
		if _, err := clienteDe(t, srv).LinkPc(context.Background(), tokenOk, impressao); err == nil || !c.confere(err) {
			t.Errorf("status %d: %v", c.status, err)
		}
	}
}

func TestLinkPcRecusaUmEnderecoQueNaoEOEsperado(t *testing.T) {
	hostOk := "glpi.exemplo.com.br"
	bons := []string{"https://" + hostOk + "/pc#token=" + codigoDoLink}
	for _, b := range bons {
		if err := ValidarLinkPc(b, hostOk); err != nil {
			t.Errorf("%q devia passar: %v", b, err)
		}
	}
	ruins := []string{
		"", "http://" + hostOk + "/pc#token=" + codigoDoLink, // not https
		"https://outro.exemplo.com.br/pc#token=" + codigoDoLink, // another site
		"https://" + hostOk + "/outro#token=" + codigoDoLink,    // another path
		"https://" + hostOk + "/pc?x=1#token=" + codigoDoLink,   // a query
		"https://usuario:senha@" + hostOk + "/pc#token=" + codigoDoLink,
		"https://" + hostOk + "/pc",                                    // no secret
		"https://" + hostOk + "/pc#token=curto",                        // too short
		"https://" + hostOk + "/pc#token=" + codigoDoLink + "&x=1",     // more than the secret
		"https://" + hostOk + "/pc#outro=" + codigoDoLink,              // wrong name
		"https://" + hostOk + "/pc#token=" + codigoDoLink + "\r\nX: y", // injection
		"javascript:alert(1)", "file:///C:/x",
	}
	for _, r := range ruins {
		if err := ValidarLinkPc(r, hostOk); err == nil {
			t.Errorf("%q devia ser recusado", r)
		}
	}
}

func TestLinkPcAceitaOHostDoPortalConfiguradoMasNaoOutro(t *testing.T) {
	portal, _ := url.Parse("https://portal.exemplo.com.br")
	link := "https://portal.exemplo.com.br/pc#token=" + codigoDoLink
	if err := ValidarLinkPc(link, "servidor.exemplo.com.br", portal.Host); err != nil {
		t.Errorf("o host do portal configurado devia valer: %v", err)
	}
	if err := ValidarLinkPc(link, "servidor.exemplo.com.br"); err == nil {
		t.Error("sem o host do portal na lista, o link devia ser recusado")
	}
}

func TestLinkPcRecusaRespostaQueNaoETraduzivel(t *testing.T) {
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `não é json`) })
	if _, err := clienteDe(t, srv).LinkPc(context.Background(), tokenOk, impressao); err == nil {
		t.Error("devia recusar uma resposta que não é JSON")
	}
	srv2, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"url":"https://mal.exemplo.com.br/pc#token=`+codigoDoLink+`"}`)
	})
	if _, err := clienteDe(t, srv2).LinkPc(context.Background(), tokenOk, impressao); err == nil {
		t.Error("devia recusar um link para outro endereço")
	}
}
