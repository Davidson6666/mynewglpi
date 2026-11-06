package servidor

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"cybertec/agente-legado/internal/versao"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const (
	tokenOk     = "cba_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq"
	impressao   = "abababababababababababababababababababababababababababababababab"
	codigoTeste = "ABCDEFGHJKMNPQRS"
)

type pedido struct {
	metodo, caminho string
	cabecalhos      http.Header
	corpo           map[string]any
}

// servidorFalso is a TLS server that records what it receives and answers like the contract.
func servidorFalso(t *testing.T, responder func(w http.ResponseWriter, r *http.Request)) (*httptest.Server, *atomic.Int32, *[]pedido) {
	t.Helper()
	var n atomic.Int32
	var vistos []pedido
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n.Add(1)
		bruto, _ := io.ReadAll(r.Body)
		var corpo map[string]any
		_ = json.Unmarshal(bruto, &corpo)
		vistos = append(vistos, pedido{r.Method, r.URL.Path, r.Header.Clone(), corpo})
		responder(w, r)
	}))
	t.Cleanup(srv.Close)
	return srv, &n, &vistos
}

// clienteDe trusts the test server's certificate (this ADDS a root for the test; verification stays on).
func clienteDe(t *testing.T, srv *httptest.Server) *Cliente {
	t.Helper()
	base, _ := url.Parse(srv.URL)
	raizes := x509.NewCertPool()
	raizes.AddCert(srv.Certificate())
	return novo(base, "0.2.0", raizes)
}

func json201(w http.ResponseWriter, token string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{"token": token, "intervaloBatimentoSegundos": 300, "intervaloInventarioSegundos": 86400})
}

func TestRegistrarEnviaSoOQueOContratoPede(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { json201(w, tokenOk) })
	r, err := clienteDe(t, srv).Registrar(context.Background(), codigoTeste, impressao)
	if err != nil {
		t.Fatal(err)
	}
	if r.Token != tokenOk || r.IntervaloBatimentoSegundos != 300 {
		t.Errorf("resposta: %+v", r)
	}
	p := (*vistos)[0]
	if p.metodo != "POST" || p.caminho != "/api/agente/registrar" {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
	if len(p.corpo) != 4 || p.corpo["codigo"] != codigoTeste || p.corpo["impressao"] != impressao || p.corpo["versao"] != "0.2.0" || p.corpo["plataforma"] != versao.Plataforma() {
		t.Errorf("corpo fora do contrato: %v", p.corpo)
	}
	if p.cabecalhos.Get("Authorization") != "" || p.cabecalhos.Get("X-Agente-Impressao") != "" {
		t.Error("o registro não leva credencial")
	}
}

func TestRegistrarFazUmaSoRequisicaoEmQualquerFalha(t *testing.T) {
	casos := map[string]struct {
		status int
		corpo  string
		tipo   func(error) bool
	}{
		"400": {400, `{"mensagem":"Código inválido ou vencido."}`, func(e error) bool {
			var r *ErroRecusado
			return errors.As(e, &r) && r.Status == 400 && r.Mensagem == "Código inválido ou vencido."
		}},
		"413":                        {413, `{}`, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) }},
		"429":                        {429, `{}`, func(e error) bool { return errors.Is(e, ErrLimite) }},
		"500":                        {500, `x`, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) && r.Status == 500 }},
		"503":                        {503, `x`, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }},
		"201 sem json":               {201, `isto não é json`, func(e error) bool { var r *ErroResposta; return errors.As(e, &r) }},
		"201 token ruim":             {201, `{"token":"abc","intervaloBatimentoSegundos":300}`, func(e error) bool { var r *ErroResposta; return errors.As(e, &r) }},
		"201 token de outro formato": {201, `{"token":"` + strings.Repeat("a", 60) + `"}`, func(e error) bool { var r *ErroResposta; return errors.As(e, &r) }},
	}
	for nome, c := range casos {
		t.Run(nome, func(t *testing.T) {
			srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(c.status)
				_, _ = io.WriteString(w, c.corpo)
			})
			_, err := clienteDe(t, srv).Registrar(context.Background(), codigoTeste, impressao)
			if err == nil || !c.tipo(err) {
				t.Fatalf("erro inesperado: %v", err)
			}
			if n.Load() != 1 {
				t.Errorf("o código é de uso único: deveria haver 1 requisição, houve %d", n.Load())
			}
		})
	}
}

func TestBatimentoLevaOTokenEAImpressaoNosCabecalhosESoAVersaoNoCorpo(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"ok":true}`)
	})
	if err := clienteDe(t, srv).Batimento(context.Background(), tokenOk, impressao); err != nil {
		t.Fatal(err)
	}
	p := (*vistos)[0]
	if p.metodo != "POST" || p.caminho != "/api/agente/batimento" {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
	if p.cabecalhos.Get("Authorization") != "Bearer "+tokenOk {
		t.Error("falta o token no cabeçalho Authorization")
	}
	if p.cabecalhos.Get("X-Agente-Impressao") != impressao {
		t.Error("falta a impressão digital no cabeçalho (e ela não vai no corpo)")
	}
	// The body is the version and NOTHING else: a heartbeat carries no inventory.
	if len(p.corpo) != 1 || p.corpo["versao"] != "0.2.0" {
		t.Errorf("o corpo do batimento deve ter só a versão: %v", p.corpo)
	}
	if _, tem := p.corpo["impressao"]; tem {
		t.Error("a impressão digital não vai no corpo")
	}
	if p.cabecalhos.Get("Content-Type") != "application/json" || !strings.HasPrefix(p.cabecalhos.Get("User-Agent"), "cybertec-agente/") {
		t.Errorf("cabeçalhos: %v", p.cabecalhos)
	}
}

func TestBatimentoTraduzOsCodigosDoContrato(t *testing.T) {
	casos := []struct {
		status int
		erro   func(error) bool
	}{
		{200, func(e error) bool { return e == nil }},
		{401, func(e error) bool { return errors.Is(e, ErrNaoAutorizado) }},
		{429, func(e error) bool { return errors.Is(e, ErrLimite) }},
		{400, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) }},
		{413, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) }},
		{500, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }},
		{502, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }},
		{404, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }},
	}
	for _, c := range casos {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(c.status)
			_, _ = io.WriteString(w, `{"mensagem":"x"}`)
		})
		err := clienteDe(t, srv).Batimento(context.Background(), tokenOk, impressao)
		if !c.erro(err) {
			t.Errorf("status %d: erro inesperado %v", c.status, err)
		}
	}
}

func TestSemRedeViraErroDeRedeESemVazarOToken(t *testing.T) {
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {})
	c := clienteDe(t, srv)
	srv.Close() // the network "goes down"
	err := c.Batimento(context.Background(), tokenOk, impressao)
	var rede *ErroRede
	if !errors.As(err, &rede) {
		t.Fatalf("esperava erro de rede, veio %v", err)
	}
	if strings.Contains(err.Error(), tokenOk) || strings.Contains(err.Error(), "Bearer") {
		t.Error("o erro não pode carregar o token")
	}
}

func TestContextoCanceladoInterrompe(t *testing.T) {
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { time.Sleep(2 * time.Second) })
	ctx, cancelar := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancelar()
	inicio := time.Now()
	err := clienteDe(t, srv).Batimento(ctx, tokenOk, impressao)
	if err == nil || time.Since(inicio) > time.Second {
		t.Fatalf("deveria ter sido interrompido: %v em %v", err, time.Since(inicio))
	}
}

func TestImpressaoForaDoFormatoNemChegaARede(t *testing.T) {
	srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {})
	c := clienteDe(t, srv)
	for _, ruim := range []string{"", "abc", strings.ToUpper(impressao), impressao + "0", "../" + impressao[3:]} {
		if err := c.Batimento(context.Background(), tokenOk, ruim); err == nil {
			t.Errorf("impressão %q aceita", ruim)
		}
		if _, err := c.Registrar(context.Background(), codigoTeste, ruim); err == nil {
			t.Errorf("registro com impressão %q aceito", ruim)
		}
	}
	if n.Load() != 0 {
		t.Errorf("houve %d requisições com impressão inválida", n.Load())
	}
}

// ---------- Network rules ----------

func TestRedirecionamentoNuncaESeguido(t *testing.T) {
	outro, acessosOutro, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { json201(w, tokenOk) })
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, outro.URL+"/api/agente/batimento", http.StatusTemporaryRedirect)
	})
	err := clienteDe(t, srv).Batimento(context.Background(), tokenOk, impressao)
	if !errors.Is(err, ErrRedirecionamento) {
		t.Fatalf("esperava ErrRedirecionamento, veio %v", err)
	}
	if acessosOutro.Load() != 0 {
		t.Fatal("o agente seguiu o redirecionamento e falou com outro servidor")
	}
	// Same for the enrollment (the code and the fingerprint must never be sent anywhere else).
	_, err = clienteDe(t, srv).Registrar(context.Background(), codigoTeste, impressao)
	if !errors.Is(err, ErrRedirecionamento) || acessosOutro.Load() != 0 {
		t.Fatalf("registro redirecionado: %v, acessos ao outro servidor: %d", err, acessosOutro.Load())
	}
}

func TestSoDiscaParaOServidorConfigurado(t *testing.T) {
	discar := dialerRestrito("servidor.exemplo.com:443")
	for _, endereco := range []string{
		"outro.exemplo.com:443", "servidor.exemplo.com:8443", "servidor.exemplo.com:80",
		"127.0.0.1:443", "servidor.exemplo.com.evil.com:443", "evil.com:443", "servidor.exemplo.com", "",
	} {
		conn, err := discar(context.Background(), "tcp", endereco)
		if conn != nil {
			conn.Close()
		}
		if !errors.Is(err, ErrDestinoNaoPermitido) {
			t.Errorf("%q: deveria ser recusado antes de abrir a conexão, veio %v", endereco, err)
		}
	}
}

func TestPortaPadraoEOQueOEnderecoDiz(t *testing.T) {
	cases := map[string]string{
		"https://exemplo.com":       "exemplo.com:443",
		"https://exemplo.com:8443":  "exemplo.com:8443",
		"https://172.24.144.1:8443": "172.24.144.1:8443",
	}
	for entrada, esperado := range cases {
		u, _ := url.Parse(entrada)
		if got := destino(u); got != esperado {
			t.Errorf("%s: %s, esperado %s", entrada, got, esperado)
		}
	}
}

func TestOClienteNaoUsaProxyNemSegueRedirecionamento(t *testing.T) {
	base, _ := url.Parse("https://exemplo.com")
	c := Novo(base, "0.2.0")
	tr, ok := c.http.Transport.(*http.Transport)
	if !ok {
		t.Fatal("transporte inesperado")
	}
	if tr.Proxy != nil {
		t.Error("o agente não usa proxy: a única conexão é para o servidor configurado")
	}
	if c.http.CheckRedirect == nil {
		t.Fatal("falta a política de redirecionamento")
	}
	if err := c.http.CheckRedirect(&http.Request{}, nil); !errors.Is(err, http.ErrUseLastResponse) {
		t.Error("o redirecionamento deve ser recusado")
	}
}

// ---------- Certificate verification ----------

func TestCertificadoNaoConfiavelEhRecusado(t *testing.T) {
	srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { json201(w, tokenOk) })
	base, _ := url.Parse(srv.URL)
	// The PRODUCTION constructor: system roots only. The test server's certificate is not among them.
	c := Novo(base, "0.2.0")
	err := c.Batimento(context.Background(), tokenOk, impressao)
	var rede *ErroRede
	if !errors.As(err, &rede) {
		t.Fatalf("esperava erro de rede por certificado, veio %v", err)
	}
	var desconhecido x509.UnknownAuthorityError
	var invalido x509.CertificateInvalidError
	if !errors.As(err, &desconhecido) && !errors.As(err, &invalido) && !strings.Contains(err.Error(), "certificate") {
		t.Errorf("o erro deveria ser de certificado: %v", err)
	}
	if n.Load() != 0 {
		t.Fatal("a requisição chegou ao servidor mesmo com certificado não confiável: a verificação está desligada")
	}
	_, err = c.Registrar(context.Background(), codigoTeste, impressao)
	if err == nil || n.Load() != 0 {
		t.Fatal("o registro (com o código) não pode ser enviado a um servidor com certificado não confiável")
	}
}

func TestNomeDoServidorTemQueBaterComOCertificado(t *testing.T) {
	srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { json201(w, tokenOk) })
	u, _ := url.Parse(srv.URL)
	// The test certificate is valid for 127.0.0.1 and example.com, not for "localhost". Even trusting
	// the certificate, the name must match.
	base := &url.URL{Scheme: "https", Host: "localhost:" + u.Port()}
	raizes := x509.NewCertPool()
	raizes.AddCert(srv.Certificate())
	c := novo(base, "0.2.0", raizes)
	if err := c.Batimento(context.Background(), tokenOk, impressao); err == nil {
		t.Fatal("o nome não bate com o certificado e mesmo assim conectou")
	}
	if n.Load() != 0 {
		t.Fatal("a requisição chegou ao servidor: o nome do certificado não está sendo verificado")
	}
}

func TestTLSAbaixoDe12EhRecusado(t *testing.T) {
	var n atomic.Int32
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { n.Add(1) }))
	srv.TLS = &tls.Config{MaxVersion: tls.VersionTLS11}
	srv.StartTLS()
	defer srv.Close()
	if err := clienteDe(t, srv).Batimento(context.Background(), tokenOk, impressao); err == nil || n.Load() != 0 {
		t.Fatalf("TLS 1.1 deveria ser recusado: %v (requisições: %d)", err, n.Load())
	}
}

func TestConfiguracaoTLSDoClienteDeProducao(t *testing.T) {
	base, _ := url.Parse("https://exemplo.com")
	c := Novo(base, "0.2.0")
	cfg := c.http.Transport.(*http.Transport).TLSClientConfig
	if cfg.InsecureSkipVerify {
		t.Fatal("a verificação do certificado está desligada")
	}
	if cfg.MinVersion < tls.VersionTLS12 {
		t.Errorf("versão mínima de TLS = %x", cfg.MinVersion)
	}
	if cfg.RootCAs != nil {
		t.Error("o cliente de produção usa as raízes do sistema (RootCAs nulo), nenhuma raiz própria")
	}
	if cfg.VerifyPeerCertificate != nil || cfg.VerifyConnection != nil || cfg.GetClientCertificate != nil {
		t.Error("a verificação não pode ser substituída nem complementada por código próprio")
	}
}

func TestRespostaGrandeNaoEstouraAMemoria(t *testing.T) {
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		_, _ = io.WriteString(w, strings.Repeat("x", 5<<20))
	})
	err := clienteDe(t, srv).Batimento(context.Background(), tokenOk, impressao)
	var r *ErroRecusado
	if !errors.As(err, &r) {
		t.Fatalf("esperava recusado, veio %v", err)
	}
	if len(r.Mensagem) > 200 {
		t.Error("a mensagem do servidor deve ser limitada")
	}
}

func TestMensagemDoServidorSemCaracteresDeControle(t *testing.T) {
	got := mensagemDe([]byte(`{"mensagem":"linha1\nlinha2\u0007fim"}`))
	if strings.ContainsAny(got, "\n\r\x07") {
		t.Errorf("caracteres de controle: %q", got)
	}
}

// ---------- Inventory ----------

func TestInventarioLevaOEnvelopeDoContratoETokenEImpressaoNosCabecalhos(t *testing.T) {
	srv, _, vistos := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"gravado":true}`))
	})
	quando := time.Date(2026, 10, 23, 12, 0, 0, 0, time.UTC)
	gravado, err := clienteDe(t, srv).Inventario(context.Background(), tokenOk, impressao, "7b1e2d6e-1111-4222-8333-444455556666", quando, []byte(`{"agente":{"versao":"0.3.0"}}`))
	if err != nil || !gravado {
		t.Fatalf("gravado=%v err=%v", gravado, err)
	}
	p := (*vistos)[0]
	if p.metodo != "POST" || p.caminho != "/api/agente/inventario" {
		t.Errorf("pedido: %s %s", p.metodo, p.caminho)
	}
	if p.cabecalhos.Get("Authorization") != "Bearer "+tokenOk || p.cabecalhos.Get("X-Agente-Impressao") != impressao {
		t.Errorf("cabeçalhos: %v", p.cabecalhos)
	}
	var chaves []string
	for k := range p.corpo {
		chaves = append(chaves, k)
	}
	if len(chaves) != 3 || p.corpo["chaveEnvio"] != "7b1e2d6e-1111-4222-8333-444455556666" || p.corpo["coletadoEm"] != "2026-10-23T12:00:00Z" || p.corpo["dados"] == nil {
		t.Errorf("corpo: %v", p.corpo)
	}
	// Nothing about who the machine is travels in the body: the server finds it by the token.
	for _, proibido := range []string{"maquinaId", "clienteId", "agenteId", "token", "impressao"} {
		if _, existe := p.corpo[proibido]; existe {
			t.Errorf("o corpo não pode ter %q", proibido)
		}
	}
}

func TestInventarioGravadoFalsoContaComoEntregue(t *testing.T) {
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte(`{"gravado":false}`)) })
	gravado, err := clienteDe(t, srv).Inventario(context.Background(), tokenOk, impressao, "k", time.Now(), []byte(`{}`))
	if err != nil || gravado {
		t.Errorf("gravado=%v err=%v", gravado, err)
	}
}

func TestInventarioTraduzOsCodigosDoContrato(t *testing.T) {
	casos := []struct {
		status int
		corpo  string
		quer   func(error) bool
	}{
		{401, `{"mensagem":"Agente não autorizado."}`, func(e error) bool { return errors.Is(e, ErrNaoAutorizado) }},
		{429, `{}`, func(e error) bool { return errors.Is(e, ErrLimite) }},
		{400, `{"mensagem":"corpo fora do contrato"}`, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) && r.Status == 400 }},
		{413, `{}`, func(e error) bool { var r *ErroRecusado; return errors.As(e, &r) && r.Status == 413 }},
		{500, `{}`, func(e error) bool { var r *ErroServidor; return errors.As(e, &r) }},
		{200, `{"ok":true}`, func(e error) bool { var r *ErroResposta; return errors.As(e, &r) }},
		{200, `não é json`, func(e error) bool { var r *ErroResposta; return errors.As(e, &r) }},
	}
	for _, c := range casos {
		srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(c.status)
			_, _ = w.Write([]byte(c.corpo))
		})
		_, err := clienteDe(t, srv).Inventario(context.Background(), tokenOk, impressao, "k", time.Now(), []byte(`{}`))
		if err == nil || !c.quer(err) {
			t.Errorf("status %d: erro %v", c.status, err)
		}
	}
}

func TestInventarioGrandeDemaisOuImpressaoRuimNemChegamARede(t *testing.T) {
	srv, n, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte(`{"gravado":true}`)) })
	c := clienteDe(t, srv)
	grande := []byte(`{"x":"` + strings.Repeat("a", LimiteInventarioBytes) + `"}`)
	if _, err := c.Inventario(context.Background(), tokenOk, impressao, "k", time.Now(), grande); err == nil {
		t.Error("inventário acima do limite foi enviado")
	}
	if _, err := c.Inventario(context.Background(), tokenOk, "curta", "k", time.Now(), []byte(`{}`)); err == nil {
		t.Error("impressão fora do formato foi aceita")
	}
	if n.Load() != 0 {
		t.Errorf("%d requisições chegaram ao servidor", n.Load())
	}
}

func TestInventarioNaoSeguePedidoParaOutroEnderecoNemVazaOToken(t *testing.T) {
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "https://outro.exemplo.invalid/x", http.StatusFound)
	})
	_, err := clienteDe(t, srv).Inventario(context.Background(), tokenOk, impressao, "k", time.Now(), []byte(`{}`))
	if !errors.Is(err, ErrRedirecionamento) {
		t.Errorf("erro: %v", err)
	}
	if err != nil && strings.Contains(err.Error(), tokenOk) {
		t.Error("o erro contém o token")
	}
}
