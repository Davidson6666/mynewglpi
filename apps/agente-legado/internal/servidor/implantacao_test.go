package servidor

import (
	"context"
	"cybertec/agente-legado/internal/versao"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

const codigoImpl = "ABCDEFGHJKMNPQRS"

func TestImplantarEnviaOCodigoONomeAImpressaoEAVersaoESemCredencial(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(w, `{"token":"`+tokenOk+`","intervaloBatimentoSegundos":300,"intervaloInventarioSegundos":86400,"pendente":true}`)
	})
	r, err := clienteDe(t, srv).Implantar(context.Background(), codigoImpl, "PC-RECEPCAO", impressao)
	if err != nil {
		t.Fatal(err)
	}
	if r.Token != tokenOk || !r.Pendente || r.IntervaloBatimentoSegundos != 300 {
		t.Errorf("resposta: %+v", r)
	}
	p := (*vistos)[0]
	if p.metodo != "POST" || p.caminho != "/api/agente/implantar" {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
	if len(p.corpo) != 5 || p.corpo["codigo"] != codigoImpl || p.corpo["nome"] != "PC-RECEPCAO" || p.corpo["impressao"] != impressao || p.corpo["versao"] != "0.2.0" || p.corpo["plataforma"] != versao.Plataforma() {
		t.Errorf("corpo fora do contrato: %v", p.corpo)
	}
	if p.cabecalhos.Get("Authorization") != "" || p.cabecalhos.Get("X-Agente-Impressao") != "" {
		t.Error("a implantação não leva credencial")
	}
}

func TestImplantarFazUmaSoRequisicaoEmQualquerFalha(t *testing.T) {
	casos := map[string]struct {
		status int
		corpo  string
		tipo   func(error) bool
	}{
		"400": {400, `{"mensagem":"Código inválido ou vencido."}`, func(e error) bool {
			var r *ErroRecusado
			return errors.As(e, &r) && r.Status == 400
		}},
		"409":            {409, `{"mensagem":"Esse código já cadastrou todas as máquinas que podia."}`, func(e error) bool { return errors.Is(e, ErrCodigoEsgotado) }},
		"429":            {429, `{}`, func(e error) bool { return errors.Is(e, ErrLimite) }},
		"302":            {302, ``, func(e error) bool { return errors.Is(e, ErrRedirecionamento) }},
		"500":            {500, `x`, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) && r.Status == 500 }},
		"201 sem json":   {201, `isto não é json`, func(e error) bool { var r *ErroResposta; return errors.As(e, &r) }},
		"201 token ruim": {201, `{"token":"abc","pendente":true}`, func(e error) bool { var r *ErroResposta; return errors.As(e, &r) }},
	}
	for nome, c := range casos {
		t.Run(nome, func(t *testing.T) {
			srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
				if c.status == 302 {
					w.Header().Set("Location", "https://outro.exemplo/")
				}
				w.WriteHeader(c.status)
				_, _ = io.WriteString(w, c.corpo)
			})
			_, err := clienteDe(t, srv).Implantar(context.Background(), codigoImpl, "PC", impressao)
			if err == nil || !c.tipo(err) {
				t.Fatalf("erro inesperado: %v", err)
			}
			if n.Load() != 1 {
				t.Errorf("o código é usado na primeira tentativa: deveria haver 1 requisição, houve %d", n.Load())
			}
		})
	}
}

func TestImplantarComImpressaoRuimNemChegaARede(t *testing.T) {
	srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { json201(w, tokenOk) })
	if _, err := clienteDe(t, srv).Implantar(context.Background(), codigoImpl, "PC", strings.Repeat("g", 64)); err == nil {
		t.Fatal("esperava erro")
	}
	if n.Load() != 0 {
		t.Errorf("houve %d requisições", n.Load())
	}
}
