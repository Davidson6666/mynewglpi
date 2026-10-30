package servidor

import (
	"context"
	"errors"
	"io"
	"net/http"
	"testing"

	"cybertec/agente/internal/acoes"
)

const idDaAcao = "1c337c5b-789d-4b2f-8bfe-784851aba397"

func TestAcoesPedeComEsperaECredencialESoLeUmaAcaoDoCatalogo(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"ativas":true,"acoes":[{"id":"`+idDaAcao+`","acao":"reiniciar","prazoSegundos":300}]}`)
	})
	r, err := clienteDe(t, srv).Acoes(context.Background(), tokenOk, impressao, 20)
	if err != nil {
		t.Fatal(err)
	}
	if !r.Ativas || len(r.Acoes) != 1 || r.Acoes[0].ID != idDaAcao || r.Acoes[0].Acao != acoes.Reiniciar || r.Acoes[0].Prazo != 300 {
		t.Errorf("resposta: %+v", r)
	}
	p := (*vistos)[0]
	if p.metodo != "GET" || p.caminho != "/api/agente/acoes" || p.cabecalhos.Get("Authorization") != "Bearer "+tokenOk || p.cabecalhos.Get("X-Agente-Impressao") != impressao {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
}

func TestAcoesComMaisDeUmaAcaoOuLixoNaoSaoAceitas(t *testing.T) {
	corpos := []string{
		`{"ativas":true,"acoes":[{"id":"` + idDaAcao + `","acao":"reiniciar"},{"id":"` + idDaAcao + `","acao":"rede_limpar_dns"}]}`,
		`isto não é json`,
	}
	for _, c := range corpos {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, c) })
		_, err := clienteDe(t, srv).Acoes(context.Background(), tokenOk, impressao, 0)
		var re *ErroResposta
		if !errors.As(err, &re) {
			t.Errorf("%q: %v", c, err)
		}
	}
}

func TestAcoesTraduzOsCodigosDoContrato(t *testing.T) {
	casos := map[int]func(error) bool{
		401: func(e error) bool { return errors.Is(e, ErrNaoAutorizado) },
		429: func(e error) bool { return errors.Is(e, ErrLimite) },
		302: func(e error) bool { return errors.Is(e, ErrRedirecionamento) },
		500: func(e error) bool { var r *ErroServidor; return errors.As(e, &r) },
	}
	for status, confere := range casos {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
			if status == 302 {
				w.Header().Set("Location", "https://outro.exemplo/")
			}
			w.WriteHeader(status)
		})
		if _, err := clienteDe(t, srv).Acoes(context.Background(), tokenOk, impressao, 0); err == nil || !confere(err) {
			t.Errorf("%d: %v", status, err)
		}
	}
}

func TestRelatarAcaoEnviaSoOResultadoEOCodigo(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `{"ok":true}`) })
	err := clienteDe(t, srv).RelatarAcao(context.Background(), tokenOk, impressao, idDaAcao, acoes.Resultado{Resultado: acoes.ResultadoOK, Codigo: "ok", Numeros: map[string]int64{"arquivos": 7}})
	if err != nil {
		t.Fatal(err)
	}
	p := (*vistos)[0]
	if p.metodo != "POST" || p.caminho != "/api/agente/acoes/"+idDaAcao+"/resultado" || p.corpo["resultado"] != "concluida" || p.corpo["codigo"] != "ok" {
		t.Errorf("pedido: %s %s %v", p.metodo, p.caminho, p.corpo)
	}
}

func TestRelatarAcaoComIdOuImpressaoRuinsNemChegaARede(t *testing.T) {
	srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, `{"ok":true}`) })
	c := clienteDe(t, srv)
	for _, id := range []string{"../../x", "", idDaAcao + "/../x", "ZZZ"} {
		if err := c.RelatarAcao(context.Background(), tokenOk, impressao, id, acoes.Resultado{Resultado: acoes.ResultadoOK, Codigo: "ok"}); err == nil {
			t.Errorf("id %q devia ser recusado", id)
		}
	}
	if n.Load() != 0 {
		t.Errorf("houve %d requisições", n.Load())
	}
}

func TestIdentidadeLeOCodigoDaPropriaMaquina(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"maquinaId":"`+idDaAcao+`"}`)
	})
	id, err := clienteDe(t, srv).Identidade(context.Background(), tokenOk, impressao)
	if err != nil || id != idDaAcao {
		t.Fatalf("%q %v", id, err)
	}
	p := (*vistos)[0]
	if p.metodo != "GET" || p.caminho != "/api/agente/eu" || p.cabecalhos.Get("Authorization") != "Bearer "+tokenOk {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
}

func TestIdentidadeComRespostaForaDoContratoOuErroDoServidor(t *testing.T) {
	for _, c := range []struct {
		status int
		corpo  string
		tipo   func(error) bool
	}{
		{200, `{"maquinaId":"../../x"}`, func(e error) bool { var r *ErroResposta; return errors.As(e, &r) }},
		{200, `não é json`, func(e error) bool { var r *ErroResposta; return errors.As(e, &r) }},
		{401, `{}`, func(e error) bool { return errors.Is(e, ErrNaoAutorizado) }},
		{500, `x`, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }},
	} {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(c.status)
			_, _ = io.WriteString(w, c.corpo)
		})
		if _, err := clienteDe(t, srv).Identidade(context.Background(), tokenOk, impressao); err == nil || !c.tipo(err) {
			t.Errorf("%d %q: %v", c.status, c.corpo, err)
		}
	}
}

func TestAcoesLeONomeNovoEOReinicioDoRenomear(t *testing.T) {
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"ativas":true,"acoes":[{"id":"`+idDaAcao+`","acao":"renomear_computador","prazoSegundos":300,"nomeNovo":"VENDAS-01","reiniciarDepois":true}]}`)
	})
	r, err := clienteDe(t, srv).Acoes(context.Background(), tokenOk, impressao, 0)
	if err != nil {
		t.Fatal(err)
	}
	p := r.Acoes[0]
	if p.Acao != acoes.RenomearComputador || p.NomeNovo != "VENDAS-01" || !p.ReiniciarDepois || p.Prazo != 300 {
		t.Errorf("pedido: %+v", p)
	}
}
