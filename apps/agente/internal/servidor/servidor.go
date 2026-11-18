// Package servidor is the agent's HTTP client for the server's contract (docs/agente-contrato.md).
//
// Network rules, all enforced here and checked by tests:
//   - HTTPS only. The server certificate is verified against the system roots. There is no flag, no
//     environment variable and no build option that turns the verification off or adds a root.
//   - The ONLY outgoing connection is to the configured server's host and port. A redirect is never
//     followed, and no proxy is used.
//   - The agent never listens: this package only dials out.
package servidor

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/pessoas"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Errors the caller reacts to.
var (
	// ErrNaoAutorizado is the server's 401: the token is unknown, revoked, or the machine is a copy.
	// The agent stops sending and does NOT enroll again by itself.
	ErrNaoAutorizado = errors.New("o servidor não reconhece este agente (401)")
	// ErrLimite is a 429: wait and try again later.
	ErrLimite = errors.New("o servidor pediu para esperar (429)")
	// ErrCodigoEsgotado is a 409 to a deployment code: it already registered every machine it could.
	// ErroSemIdentidade is an answer to "who am I" that is not the id of a machine.
	ErroSemIdentidade = &ErroResposta{Motivo: "identidade fora do contrato"}
	ErrCodigoEsgotado = errors.New("o código de implantação já cadastrou todas as máquinas que podia (409)")
	// ErrDestinoNaoPermitido is an attempt to connect anywhere but the configured server.
	ErrDestinoNaoPermitido = errors.New("conexão para fora do servidor configurado recusada")
	// ErrRedirecionamento is a 3xx answer: never followed.
	ErrRedirecionamento = errors.New("o servidor tentou redirecionar a conexão")
)

// ErroRecusado is a 400 or 413: the server refused the content. Sending the same body again is useless.
type ErroRecusado struct {
	Status   int
	Mensagem string
}

func (e *ErroRecusado) Error() string {
	if e.Mensagem != "" {
		return fmt.Sprintf("o servidor recusou o pedido (%d): %s", e.Status, e.Mensagem)
	}
	return fmt.Sprintf("o servidor recusou o pedido (%d)", e.Status)
}

// ErroDeCertificado says whether a connection failed because Windows does not trust the certificate of the server (unknown authority,
// invalid or expired certificate, wrong name), which is a different problem from a network that is down.
func ErroDeCertificado(err error) bool {
	var desconhecida x509.UnknownAuthorityError
	var invalido x509.CertificateInvalidError
	var nome x509.HostnameError
	var verificacao *tls.CertificateVerificationError
	return errors.As(err, &desconhecida) || errors.As(err, &invalido) || errors.As(err, &nome) || errors.As(err, &verificacao)
}

// ErroServidor is a 5xx or an unexpected status.
type ErroServidor struct{ Status int }

func (e *ErroServidor) Error() string { return fmt.Sprintf("falha do servidor (%d)", e.Status) }

// ErroRede is a connection failure, a timeout or a certificate problem.
type ErroRede struct{ Causa error }

func (e *ErroRede) Error() string { return "falha de rede: " + e.Causa.Error() }
func (e *ErroRede) Unwrap() error { return e.Causa }

// ErroResposta is an answer that does not follow the contract.
type ErroResposta struct{ Motivo string }

func (e *ErroResposta) Error() string { return "resposta fora do contrato: " + e.Motivo }

// RespostaRegistro is the 201 answer of the enrollment.
type RespostaRegistro struct {
	Token                       string `json:"token"`
	IntervaloBatimentoSegundos  int    `json:"intervaloBatimentoSegundos"`
	IntervaloInventarioSegundos int    `json:"intervaloInventarioSegundos"`
	// Pendente is only in the answer of a deployment: the machine waits for the team to approve it.
	Pendente bool `json:"pendente"`
}

var formatoToken = regexp.MustCompile(`^cba_[A-Za-z0-9_-]{43}$`)

// FormatoImpressao is the fingerprint format the server accepts.
var formatoImpressao = regexp.MustCompile(`^[0-9a-f]{64}$`)

// ValidarToken checks the token format (used before anything is stored).
func ValidarToken(t string) bool { return formatoToken.MatchString(t) }

// Cliente talks to one server.
type Cliente struct {
	base   *url.URL
	http   *http.Client
	versao string
	// dica is the number of the stable version the last heartbeat announced ("" = none).
	mu   sync.Mutex
	dica string
}

// Novo builds the production client: system roots, no other option.
func Novo(base *url.URL, versaoDoAgente string) *Cliente {
	return novo(base, versaoDoAgente, nil)
}

// novo is the one constructor. `raizes` is reachable only from this package (the tests give the
// test server's certificate as a trusted root; that ADDS trust for a test, it never turns the
// verification off). The production constructor passes nil: the system roots.
func novo(base *url.URL, versaoDoAgente string, raizes *x509.CertPool) *Cliente {
	tr := &http.Transport{
		// No proxy: the only destination is the configured server.
		Proxy:       nil,
		DialContext: dialerRestrito(destino(base)),
		TLSClientConfig: &tls.Config{
			MinVersion: tls.VersionTLS12,
			RootCAs:    raizes,
		},
		TLSHandshakeTimeout:    15 * time.Second,
		ResponseHeaderTimeout:  30 * time.Second,
		ExpectContinueTimeout:  time.Second,
		MaxResponseHeaderBytes: 16 << 10,
		// A heartbeat every five minutes gains nothing from keeping a connection open.
		DisableKeepAlives: true,
		ForceAttemptHTTP2: true,
	}
	return &Cliente{
		base:   base,
		versao: versaoDoAgente,
		http: &http.Client{
			Transport: tr,
			Timeout:   60 * time.Second,
			// A redirect is never followed: the answer is returned as it is and treated as an error.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}

// destino is host:port of the server (port 443 when the address has none).
func destino(base *url.URL) string {
	porta := base.Port()
	if porta == "" {
		porta = "443"
	}
	return net.JoinHostPort(base.Hostname(), porta)
}

// dialerRestrito dials the allowed host:port and nothing else.
func dialerRestrito(permitido string) func(context.Context, string, string) (net.Conn, error) {
	d := &net.Dialer{Timeout: 15 * time.Second}
	return func(ctx context.Context, rede, endereco string) (net.Conn, error) {
		if !strings.EqualFold(endereco, permitido) {
			return nil, ErrDestinoNaoPermitido
		}
		return d.DialContext(ctx, rede, endereco)
	}
}

// Registrar exchanges an installation code for the machine token (POST /api/agente/registrar).
// It makes exactly ONE request: the code is single-use, so a retry would only burn it.
func (c *Cliente) Registrar(ctx context.Context, codigo, impressao string) (RespostaRegistro, error) {
	var r RespostaRegistro
	if !formatoImpressao.MatchString(impressao) {
		return r, &ErroResposta{Motivo: "impressão digital inválida"}
	}
	corpo := map[string]string{"codigo": codigo, "impressao": impressao, "versao": c.versao}
	status, dados, err := c.enviar(ctx, "/api/agente/registrar", corpo, nil)
	if err != nil {
		return r, err
	}
	switch {
	case status == http.StatusCreated:
		if err := json.Unmarshal(dados, &r); err != nil {
			return RespostaRegistro{}, &ErroResposta{Motivo: "corpo ilegível"}
		}
		if !ValidarToken(r.Token) {
			return RespostaRegistro{}, &ErroResposta{Motivo: "token fora do formato"}
		}
		return r, nil
	case status == http.StatusTooManyRequests:
		return r, ErrLimite
	case status == http.StatusBadRequest || status == http.StatusRequestEntityTooLarge:
		return r, &ErroRecusado{Status: status, Mensagem: mensagemDe(dados)}
	case status >= 300 && status < 400:
		return r, ErrRedirecionamento
	default:
		return r, &ErroServidor{Status: status}
	}
}

// Implantar deploys the machine by a customer code (POST /api/agente/implantar, stage 5 step 7): the server picks the customer and
// the unit from the code, creates the machine WAITING for the team and answers with the token. Like Registrar it makes exactly
// ONE request (the code is used by the first try). `nome` is the name of the computer, as the person at the machine knows it.
func (c *Cliente) Implantar(ctx context.Context, codigo, nome, impressao string) (RespostaRegistro, error) {
	var r RespostaRegistro
	if !formatoImpressao.MatchString(impressao) {
		return r, &ErroResposta{Motivo: "impressão digital inválida"}
	}
	corpo := map[string]string{"codigo": codigo, "nome": nome, "impressao": impressao, "versao": c.versao}
	status, dados, err := c.enviar(ctx, "/api/agente/implantar", corpo, nil)
	if err != nil {
		return r, err
	}
	switch {
	case status == http.StatusCreated:
		if err := json.Unmarshal(dados, &r); err != nil {
			return RespostaRegistro{}, &ErroResposta{Motivo: "corpo ilegível"}
		}
		if !ValidarToken(r.Token) {
			return RespostaRegistro{}, &ErroResposta{Motivo: "token fora do formato"}
		}
		return r, nil
	case status == http.StatusTooManyRequests:
		return r, ErrLimite
	case status == http.StatusConflict:
		return r, ErrCodigoEsgotado
	case status == http.StatusBadRequest || status == http.StatusRequestEntityTooLarge:
		return r, &ErroRecusado{Status: status, Mensagem: mensagemDe(dados)}
	case status >= 300 && status < 400:
		return r, ErrRedirecionamento
	default:
		return r, &ErroServidor{Status: status}
	}
}

// Saude asks the server "are you up?" (GET /api/saude), with no credential, and answers true only for 200 with {"ok":true}. It is the
// check made before the agent moves to a new server address (2026-11-18): a redirect, a page that is not the system, an error or a
// certificate that Windows does not know all count as "no". It uses the same restricted client as every other call.
func (c *Cliente) Saude(ctx context.Context) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base.JoinPath("/api/saude").String(), nil)
	if err != nil {
		return false
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "cybertec-agente/"+c.versao)
	resp, err := c.http.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return false
	}
	var corpo struct {
		Ok bool `json:"ok"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1024)).Decode(&corpo); err != nil {
		return false
	}
	return corpo.Ok
}

// Batimento tells the server "I am alive" (POST /api/agente/batimento). The body is the version and
// nothing else: it never carries inventory.
func (c *Cliente) Batimento(ctx context.Context, token, impressao string) error {
	if !formatoImpressao.MatchString(impressao) {
		return &ErroResposta{Motivo: "impressão digital inválida"}
	}
	cab := map[string]string{
		"Authorization":      "Bearer " + token,
		"X-Agente-Impressao": impressao,
	}
	status, dados, err := c.enviar(ctx, "/api/agente/batimento", map[string]string{"versao": c.versao}, cab)
	if err != nil {
		return err
	}
	switch {
	case status == http.StatusOK:
		c.guardarDica(dados)
		return nil
	case status == http.StatusUnauthorized:
		return ErrNaoAutorizado
	case status == http.StatusTooManyRequests:
		return ErrLimite
	case status == http.StatusBadRequest || status == http.StatusRequestEntityTooLarge:
		return &ErroRecusado{Status: status, Mensagem: mensagemDe(dados)}
	case status >= 300 && status < 400:
		return ErrRedirecionamento
	default:
		return &ErroServidor{Status: status}
	}
}

// formatoDaVersao is a plain version number: nothing else is ever taken from the hint of the heartbeat.
var formatoDaVersao = regexp.MustCompile(`^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$`)

// guardarDica keeps the stable version the heartbeat announced (or clears it when there is none or when the answer is anything else
// than a plain version number). The heartbeat itself never fails because of it.
func (c *Cliente) guardarDica(dados []byte) {
	var r struct {
		Atualizacao *struct {
			Versao string `json:"versao"`
		} `json:"atualizacao"`
	}
	dica := ""
	if json.Unmarshal(dados, &r) == nil && r.Atualizacao != nil && formatoDaVersao.MatchString(r.Atualizacao.Versao) {
		dica = r.Atualizacao.Versao
	}
	c.mu.Lock()
	c.dica = dica
	c.mu.Unlock()
}

// DicaDeAtualizacao is the number of the stable version the last heartbeat announced when it is not the one this agent runs ("" when
// there is none). It only says WHEN to ask for the signed offer; it is never trusted as the offer.
func (c *Cliente) DicaDeAtualizacao() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.dica
}

// LimiteInventarioBytes is what the server accepts as a body (docs/agente-contrato.md: 512 KB). The agent
// does not even send a bigger one.
const LimiteInventarioBytes = 512 * 1024

// Inventario sends one inventory (POST /api/agente/inventario). `dados` is the JSON of the inventory
// already inside the contract. The same `chave` must be used again in any resend of the same
// inventory, so that the server does not duplicate it. It answers whether something new was stored
// (false means the server already had it: it is delivered all the same).
func (c *Cliente) Inventario(ctx context.Context, token, impressao, chave string, coletadoEm time.Time, dados []byte) (bool, error) {
	if !formatoImpressao.MatchString(impressao) {
		return false, &ErroResposta{Motivo: "impressão digital inválida"}
	}
	if len(dados) > LimiteInventarioBytes-1024 {
		return false, &ErroRecusado{Status: http.StatusRequestEntityTooLarge, Mensagem: "inventário grande demais (não enviado)"}
	}
	cab := map[string]string{
		"Authorization":      "Bearer " + token,
		"X-Agente-Impressao": impressao,
	}
	corpo := struct {
		ChaveEnvio string          `json:"chaveEnvio"`
		ColetadoEm string          `json:"coletadoEm"`
		Dados      json.RawMessage `json:"dados"`
	}{chave, coletadoEm.UTC().Format(time.RFC3339), dados}
	status, resp, err := c.enviar(ctx, "/api/agente/inventario", corpo, cab)
	if err != nil {
		return false, err
	}
	switch {
	case status == http.StatusOK:
		var r struct {
			Gravado *bool `json:"gravado"`
		}
		if json.Unmarshal(resp, &r) != nil || r.Gravado == nil {
			return false, &ErroResposta{Motivo: "resposta do inventário fora do contrato"}
		}
		return *r.Gravado, nil
	case status == http.StatusUnauthorized:
		return false, ErrNaoAutorizado
	case status == http.StatusTooManyRequests:
		return false, ErrLimite
	case status == http.StatusBadRequest || status == http.StatusRequestEntityTooLarge:
		return false, &ErroRecusado{Status: status, Mensagem: mensagemDe(resp)}
	case status >= 300 && status < 400:
		return false, ErrRedirecionamento
	default:
		return false, &ErroServidor{Status: status}
	}
}

// ErroSemOferta is not an error of the connection: the server has no version to offer (204, or a distribution that is paused).
var ErroSemOferta = errors.New("o servidor não tem versão para oferecer")

// OfertaAtualizacao is the 200 answer of the update query: the signed manifest text and its signature, exactly as published.
type OfertaAtualizacao struct {
	Manifesto  string `json:"manifesto"`
	Assinatura string `json:"assinatura"`
}

// LimiteOfertaBytes bounds the answer of the query (the manifest is a few hundred bytes).
const LimiteOfertaBytes = 8 << 10

// Atualizacao asks whether there is a version for this agent (GET /api/agente/atualizacao). It only asks: what is offered is
// checked by internal/atualizacao and never trusted for being on the server.
func (c *Cliente) Atualizacao(ctx context.Context, token, impressao, plataforma string) (OfertaAtualizacao, error) {
	var o OfertaAtualizacao
	resp, err := c.pedir(ctx, http.MethodGet, "/api/agente/atualizacao?plataforma="+url.QueryEscape(plataforma), nil, token, impressao, 60*time.Second)
	if err != nil {
		return o, err
	}
	defer resp.Body.Close()
	dados, err := io.ReadAll(io.LimitReader(resp.Body, LimiteOfertaBytes))
	if err != nil {
		return o, &ErroRede{Causa: err}
	}
	switch {
	case resp.StatusCode == http.StatusOK:
		if json.Unmarshal(dados, &o) != nil || o.Manifesto == "" || o.Assinatura == "" {
			return OfertaAtualizacao{}, &ErroResposta{Motivo: "oferta de atualização fora do contrato"}
		}
		return o, nil
	case resp.StatusCode == http.StatusNoContent:
		return o, ErroSemOferta
	default:
		return o, erroDoStatus(resp.StatusCode, dados)
	}
}

// BaixarArquivo downloads the file of the stable version (GET /api/agente/atualizacao/arquivo) and hands the bytes to
// `consumir`, never more than `limite` of them. The file is verified by the caller, on the bytes it received.
func (c *Cliente) BaixarArquivo(ctx context.Context, token, impressao, plataforma, versao string, limite int64, consumir func(io.Reader) error) error {
	caminho := "/api/agente/atualizacao/arquivo?plataforma=" + url.QueryEscape(plataforma) + "&versao=" + url.QueryEscape(versao)
	resp, err := c.pedir(ctx, http.MethodGet, caminho, nil, token, impressao, 15*time.Minute)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		dados, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
		return erroDoStatus(resp.StatusCode, dados)
	}
	return consumir(io.LimitReader(resp.Body, limite+1))
}

// RelatarAtualizacao tells the server how an attempt ended (POST /api/agente/atualizacao/resultado). The reason is a code.
func (c *Cliente) RelatarAtualizacao(ctx context.Context, token, impressao, origem, alvo, resultado, motivo string) error {
	corpo := map[string]string{"versaoOrigem": origem, "versaoAlvo": alvo, "resultado": resultado, "motivo": motivo}
	cab := map[string]string{
		"Authorization":      "Bearer " + token,
		"X-Agente-Impressao": impressao,
	}
	if !formatoImpressao.MatchString(impressao) {
		return &ErroResposta{Motivo: "impressão digital inválida"}
	}
	status, dados, err := c.enviar(ctx, "/api/agente/atualizacao/resultado", corpo, cab)
	if err != nil {
		return err
	}
	if status == http.StatusOK {
		return nil
	}
	return erroDoStatus(status, dados)
}

// erroDoStatus turns an unexpected status into the error the caller reacts to.
func erroDoStatus(status int, dados []byte) error {
	switch {
	case status == http.StatusUnauthorized:
		return ErrNaoAutorizado
	case status == http.StatusTooManyRequests:
		return ErrLimite
	case status == http.StatusBadRequest || status == http.StatusRequestEntityTooLarge || status == http.StatusNotFound:
		return &ErroRecusado{Status: status, Mensagem: mensagemDe(dados)}
	case status >= 300 && status < 400:
		return ErrRedirecionamento
	default:
		return &ErroServidor{Status: status}
	}
}

// pedir makes a request with the agent's credentials and returns the response (the caller closes it).
func (c *Cliente) pedir(ctx context.Context, metodo, caminho string, corpo []byte, token, impressao string, limite time.Duration) (*http.Response, error) {
	return c.pedirComTipo(ctx, metodo, caminho, "", corpo, token, impressao, limite)
}

// pedirComTipo is pedir with the Content-Type of the body (empty = none).
func (c *Cliente) pedirComTipo(ctx context.Context, metodo, caminho, tipo string, corpo []byte, token, impressao string, limite time.Duration) (*http.Response, error) {
	if !formatoImpressao.MatchString(impressao) {
		return nil, &ErroResposta{Motivo: "impressão digital inválida"}
	}
	ref, err := url.Parse(caminho)
	if err != nil {
		return nil, err
	}
	alvo := c.base.JoinPath(ref.Path)
	alvo.RawQuery = ref.RawQuery
	req, err := http.NewRequestWithContext(ctx, metodo, alvo.String(), bytes.NewReader(corpo))
	if err != nil {
		return nil, err
	}
	if tipo != "" {
		req.Header.Set("Content-Type", tipo)
	}
	req.Header.Set("Accept", "application/json, application/octet-stream")
	req.Header.Set("User-Agent", "cybertec-agente/"+c.versao)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("X-Agente-Impressao", impressao)
	cliente := *c.http // same transport (the only allowed destination); only the time limit differs
	cliente.Timeout = limite
	resp, err := cliente.Do(req)
	if err != nil {
		return nil, &ErroRede{Causa: erroSemURL(err)}
	}
	return resp, nil
}

func (c *Cliente) enviar(ctx context.Context, caminho string, corpo any, cabecalhos map[string]string) (int, []byte, error) {
	bruto, err := json.Marshal(corpo)
	if err != nil {
		return 0, nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base.JoinPath(caminho).String(), bytes.NewReader(bruto))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "cybertec-agente/"+c.versao)
	for k, v := range cabecalhos {
		req.Header.Set(k, v)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		// The error text can hold the address, never a header or the body.
		return 0, nil, &ErroRede{Causa: erroSemURL(err)}
	}
	defer resp.Body.Close()
	dados, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if err != nil {
		return 0, nil, &ErroRede{Causa: err}
	}
	return resp.StatusCode, dados, nil
}

// erroSemURL unwraps *url.Error so the message does not repeat the whole URL.
func erroSemURL(err error) error {
	var ue *url.Error
	if errors.As(err, &ue) {
		return ue.Err
	}
	return err
}

// mensagemDe reads the server's pt-BR "mensagem", limited and without control characters.
func mensagemDe(dados []byte) string {
	var m struct {
		Mensagem string `json:"mensagem"`
	}
	if json.Unmarshal(dados, &m) != nil {
		return ""
	}
	s := strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, m.Mensagem)
	if len(s) > 200 {
		s = s[:200]
	}
	return s
}

// ---------- Remote actions (stage 5, step 8) ----------

// RespostaAcoes is what the server answers when the agent waits for work (GET /api/agente/acoes). Ativas false = the customer has
// the remote actions off. There is never more than one action, and it is only the CODE of one of the catalog (internal/acoes).
type RespostaAcoes struct {
	Ativas bool           `json:"ativas"`
	Acoes  []acoes.Pedido `json:"acoes"`
}

// limiteRespostaAcoes bounds what is read from an answer: one action is a few dozen bytes.
const limiteRespostaAcoes = 16 << 10

// Acoes waits for work for up to `espera` seconds (stage 5, step 8). The connection is outbound and held by the SERVER: nothing
// listens on the machine. The answer is checked against the contract: more than one action, or an action outside the catalog, is
// an answer of a server that does not follow it, and is not run.
func (c *Cliente) Acoes(ctx context.Context, token, impressao string, espera int) (RespostaAcoes, error) {
	var r RespostaAcoes
	limite := time.Duration(espera)*time.Second + 30*time.Second
	resp, err := c.pedir(ctx, http.MethodGet, "/api/agente/acoes?espera="+strconv.Itoa(espera), nil, token, impressao, limite)
	if err != nil {
		return r, err
	}
	defer resp.Body.Close()
	dados, err := io.ReadAll(io.LimitReader(resp.Body, limiteRespostaAcoes))
	if err != nil {
		return r, &ErroRede{Causa: err}
	}
	if resp.StatusCode != http.StatusOK {
		return r, erroDoStatus(resp.StatusCode, dados)
	}
	if json.Unmarshal(dados, &r) != nil || len(r.Acoes) > 1 {
		return RespostaAcoes{}, &ErroResposta{Motivo: "resposta de ações fora do contrato"}
	}
	return r, nil
}

// RelatarAcao tells the server how an action ended (POST /api/agente/acoes/:id/resultado). `res.Codigo` is a short word.
func (c *Cliente) RelatarAcao(ctx context.Context, token, impressao, id string, res acoes.Resultado) error {
	if !formatoImpressao.MatchString(impressao) || !acoes.IDValido(id) {
		return &ErroResposta{Motivo: "impressão digital ou id inválido"}
	}
	cab := map[string]string{
		"Authorization":      "Bearer " + token,
		"X-Agente-Impressao": impressao,
	}
	status, dados, err := c.enviar(ctx, "/api/agente/acoes/"+id+"/resultado", res, cab)
	if err != nil {
		return err
	}
	if status == http.StatusOK {
		return nil
	}
	return erroDoStatus(status, dados)
}

// LimiteNfoCompactado is the largest gzip the server takes for a msinfo32 file (it repeats the limit).
const LimiteNfoCompactado = 64 << 20

// tempoDoEnvioDoNfo is how long one upload of the msinfo32 file may take (the file is a few MB, the link of a shop may be slow).
const tempoDoEnvioDoNfo = 3 * time.Minute

// ErrNfoJaEnviado is the server saying it already has the file of this action (409): for the agent it is as good as sent.
var ErrNfoJaEnviado = errors.New("o servidor já tem o arquivo desta ação")

// EnviarNfo sends the gzip of the msinfo32 file of an action (POST /api/agente/acoes/:id/nfo, the gzip itself as the body). The
// server checks it; 404, 400 and 413 are final answers (*ErroRecusado), 409 is ErrNfoJaEnviado, anything else may be tried again.
func (c *Cliente) EnviarNfo(ctx context.Context, token, impressao, id string, gz []byte) error {
	if !formatoImpressao.MatchString(impressao) || !acoes.IDValido(id) {
		return &ErroResposta{Motivo: "impressão digital ou id inválido"}
	}
	if len(gz) == 0 || len(gz) > LimiteNfoCompactado {
		return &ErroResposta{Motivo: "tamanho do arquivo fora do combinado"}
	}
	resp, err := c.pedirComTipo(ctx, http.MethodPost, "/api/agente/acoes/"+id+"/nfo", "application/gzip", gz, token, impressao, tempoDoEnvioDoNfo)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	dados, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	switch resp.StatusCode {
	case http.StatusCreated, http.StatusOK:
		return nil
	case http.StatusConflict:
		return ErrNfoJaEnviado
	}
	return erroDoStatus(resp.StatusCode, dados)
}

// ImagemDaAcao downloads the wallpaper picture of an action that was handed to this agent (GET /api/agente/acoes/:id/imagem). The id goes
// into the address, so only a UUID is accepted. At most limite+1 bytes reach `consumir`: enough for the caller to see that the picture is
// bigger than announced. 404, 400 and 413 are final answers (*ErroRecusado); anything else may be tried again.
func (c *Cliente) ImagemDaAcao(ctx context.Context, token, impressao, id string, limite int64, consumir func(io.Reader) error) error {
	if !formatoImpressao.MatchString(impressao) || !acoes.IDValido(id) {
		return &ErroResposta{Motivo: "impressão digital ou id inválido"}
	}
	resp, err := c.pedir(ctx, http.MethodGet, "/api/agente/acoes/"+id+"/imagem", nil, token, impressao, 2*time.Minute)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		dados, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
		return erroDoStatus(resp.StatusCode, dados)
	}
	return consumir(io.LimitReader(resp.Body, limite+1))
}

// Pessoas tells the server who uses this computer (POST /api/agente/pessoas): names and sectors typed at the installation, up to five.
// The server accepts it only while the machine waits for approval; 409 (already approved) and 422 (the list is not valid) are final
// answers for this list and come back as *ErroRecusado, so the caller stops trying with the same list.
func (c *Cliente) Pessoas(ctx context.Context, token, impressao string, lista []pessoas.Pessoa) error {
	if !formatoImpressao.MatchString(impressao) {
		return &ErroResposta{Motivo: "impressão digital inválida"}
	}
	if lista == nil {
		lista = []pessoas.Pessoa{}
	}
	cab := map[string]string{
		"Authorization":      "Bearer " + token,
		"X-Agente-Impressao": impressao,
	}
	status, dados, err := c.enviar(ctx, "/api/agente/pessoas", map[string]any{"pessoas": lista}, cab)
	if err != nil {
		return err
	}
	switch status {
	case http.StatusOK:
		return nil
	case http.StatusConflict, http.StatusUnprocessableEntity:
		return &ErroRecusado{Status: status, Mensagem: mensagemDe(dados)}
	default:
		return erroDoStatus(status, dados)
	}
}

// EventoDoAgente is one problem the agent reports: a fixed code and the moment. Nothing else.
type EventoDoAgente struct {
	Codigo     string
	OcorridoEm time.Time
}

// Eventos sends a batch of events to the server (POST /api/agente/eventos). A 400 comes back as *ErroRecusado (the batch is not valid and
// the same one would be refused again).
func (c *Cliente) Eventos(ctx context.Context, token, impressao string, lote []EventoDoAgente) error {
	if len(lote) == 0 {
		return nil
	}
	if !formatoImpressao.MatchString(impressao) {
		return &ErroResposta{Motivo: "impressão digital inválida"}
	}
	itens := make([]map[string]string, 0, len(lote))
	for _, e := range lote {
		itens = append(itens, map[string]string{"codigo": e.Codigo, "ocorridoEm": e.OcorridoEm.UTC().Format(time.RFC3339)})
	}
	cab := map[string]string{
		"Authorization":      "Bearer " + token,
		"X-Agente-Impressao": impressao,
	}
	status, dados, err := c.enviar(ctx, "/api/agente/eventos", map[string]any{"eventos": itens}, cab)
	if err != nil {
		return err
	}
	if status == http.StatusOK {
		return nil
	}
	return erroDoStatus(status, dados)
}

// Identidade asks the server for the id of this agent's OWN machine (GET /api/agente/eu), for the desktop shortcut. Anything that is
// not a UUID is an answer outside the contract.
func (c *Cliente) Identidade(ctx context.Context, token, impressao string) (string, error) {
	resp, err := c.pedir(ctx, http.MethodGet, "/api/agente/eu", nil, token, impressao, 60*time.Second)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	dados, err := io.ReadAll(io.LimitReader(resp.Body, 4<<10))
	if err != nil {
		return "", &ErroRede{Causa: err}
	}
	if resp.StatusCode != http.StatusOK {
		return "", erroDoStatus(resp.StatusCode, dados)
	}
	var r struct {
		MaquinaID string `json:"maquinaId"`
	}
	if json.Unmarshal(dados, &r) != nil || !acoes.IDValido(r.MaquinaID) {
		return "", &ErroResposta{Motivo: "identidade fora do contrato"}
	}
	return r.MaquinaID, nil
}

// LinkPc asks the server for the link that opens the portal of THIS computer (POST /api/agente/link-pc). The server answers only for an
// approved machine with a valid agent, and the link works once for a few minutes. What comes back is checked before anybody opens it:
// https, a host the agent already trusts (the server's own, or the one of the portal set by an administrator), the path /pc and only the
// secret in the fragment. 409 (the team has not approved the machine yet) and 429 (too many links) come back as *ErroRecusado, and
// 401 as ErrNaoAutorizado, so the caller can tell the person in plain words.
func (c *Cliente) LinkPc(ctx context.Context, token, impressao string, hostsExtras ...string) (string, error) {
	bruto, err := c.pedirLinkPc(ctx, token, impressao)
	if err != nil {
		return "", err
	}
	hosts := append([]string{c.base.Host}, hostsExtras...)
	if err := ValidarLinkPc(bruto, hosts...); err != nil {
		return "", err
	}
	return bruto, nil
}

// pedirLinkPc makes the request and returns the address as the server wrote it, NOT yet checked (LinkPc checks it).
func (c *Cliente) pedirLinkPc(ctx context.Context, token, impressao string) (string, error) {
	if !formatoImpressao.MatchString(impressao) {
		return "", &ErroResposta{Motivo: "impressão digital inválida"}
	}
	cab := map[string]string{
		"Authorization":      "Bearer " + token,
		"X-Agente-Impressao": impressao,
	}
	status, dados, err := c.enviar(ctx, "/api/agente/link-pc", map[string]any{}, cab)
	if err != nil {
		return "", err
	}
	switch status {
	case http.StatusOK:
		var r struct {
			URL string `json:"url"`
		}
		if json.Unmarshal(dados, &r) != nil {
			return "", &ErroResposta{Motivo: "link fora do contrato"}
		}
		return r.URL, nil
	case http.StatusConflict, http.StatusTooManyRequests:
		return "", &ErroRecusado{Status: status, Mensagem: mensagemDe(dados)}
	default:
		return "", erroDoStatus(status, dados)
	}
}
