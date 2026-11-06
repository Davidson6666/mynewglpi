package servidor

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"errors"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// The legacy agent runs on Windows 7, whose list of trusted roots may be old. When (and ONLY when) the Windows verifier says "unknown
// authority", the agent tries once more with a small reserve of public roots built into the program. It never turns the verification off,
// never accepts a certificate of another name or an expired one, and never trusts anything beyond those four public roots.

// The SHA-256 of the DER of each embedded root, taken from the publishers' own sites (pki.goog, secure.globalsign.com, letsencrypt.org) on
// 2026-11-06, and for two of them also found in the trusted store of Windows 11.
var impressoesDasRaizes = map[string]string{
	"ebd41040e4bb3ec742c9e381d31ef2a41a48b6685c96e7cef3c1df6cd4331c99": "GlobalSign Root CA",
	"d947432abde7b7fa90fc2e6b59101b1280e0e1c7e4e40fa3c6887fff57a7f4cf": "GTS Root R1",
	"349dfa4058c5e263123b398ae795573c4e1313c83fe68f93556cd5e8031b3c7d": "GTS Root R4",
	"96bcec06264976f37460779acf28c5a7cfe8a3c0aae11a8ffcee05c0bddf08c6": "ISRG Root X1",
}

func TestAReservaTemSoAsQuatroRaizesPublicasConhecidas(t *testing.T) {
	certs, err := certificadosDeReserva()
	if err != nil {
		t.Fatal(err)
	}
	if len(certs) != 4 {
		t.Fatalf("a reserva tem %d certificados; devia ter 4", len(certs))
	}
	esperadas := map[string]string{}
	for k, v := range impressoesDasRaizes {
		esperadas[k] = v
	}
	for _, c := range certs {
		soma := sha256.Sum256(c.Raw)
		h := hex.EncodeToString(soma[:])
		nome, ok := esperadas[h]
		if !ok {
			t.Errorf("raiz inesperada na reserva: %s (%s)", c.Subject.CommonName, h)
			continue
		}
		delete(esperadas, h)
		if !c.IsCA {
			t.Errorf("%s não é de autoridade certificadora", nome)
		}
		if !strings.EqualFold(c.Subject.String(), c.Issuer.String()) {
			t.Errorf("%s não é uma raiz (assinada por outro)", nome)
		}
	}
	for h, nome := range esperadas {
		t.Errorf("faltou a raiz %s (%s)", nome, h)
	}
}

// ---------- A little certificate factory for the tests ----------

type autoridade struct {
	cert  *x509.Certificate
	chave *ecdsa.PrivateKey
}

func novaAutoridade(t *testing.T, nome string) autoridade {
	t.Helper()
	chave, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	modelo := &x509.Certificate{
		SerialNumber: big.NewInt(time.Now().UnixNano()), Subject: pkix.Name{CommonName: nome},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(24 * time.Hour),
		IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
	}
	der, err := x509.CreateCertificate(rand.Reader, modelo, modelo, &chave.PublicKey, chave)
	if err != nil {
		t.Fatal(err)
	}
	c, _ := x509.ParseCertificate(der)
	return autoridade{cert: c, chave: chave}
}

// servidorCom starts a TLS server whose certificate is issued by `a` for 127.0.0.1, valid between the two instants.
func (a autoridade) servidorCom(t *testing.T, de, ate time.Time, nome string) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	chave, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	modelo := &x509.Certificate{
		SerialNumber: big.NewInt(time.Now().UnixNano() + 1), Subject: pkix.Name{CommonName: nome},
		NotBefore: de, NotAfter: ate, KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		IPAddresses: []net.IP{net.ParseIP("127.0.0.1")},
	}
	if nome != "127.0.0.1" {
		modelo.IPAddresses = []net.IP{net.ParseIP("10.9.8.7")} // a certificate made for ANOTHER address
	}
	der, err := x509.CreateCertificate(rand.Reader, modelo, a.cert, &chave.PublicKey, a.chave)
	if err != nil {
		t.Fatal(err)
	}
	var n atomic.Int32
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n.Add(1)
		json201(w, tokenOk)
	}))
	srv.TLS = &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: chave}}}
	srv.StartTLS()
	t.Cleanup(srv.Close)
	return srv, &n
}

func (a autoridade) reserva() *x509.CertPool {
	p := x509.NewCertPool()
	p.AddCert(a.cert)
	return p
}

func registrarEm(t *testing.T, srv *httptest.Server, reserva *x509.CertPool) error {
	t.Helper()
	base, _ := url.Parse(srv.URL)
	c := novoComReserva(base, "1.0.0", nil, reserva)
	ctx, cancelar := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancelar()
	_, err := c.Registrar(ctx, codigoTeste, impressao)
	return err
}

func TestSoSeAWindowsNaoConheceAAutoridadeAReservaEntra(t *testing.T) {
	ca := novaAutoridade(t, "Raiz de teste")
	srv, pedidos := ca.servidorCom(t, time.Now().Add(-time.Hour), time.Now().Add(time.Hour), "127.0.0.1")
	if err := registrarEm(t, srv, ca.reserva()); err != nil {
		t.Fatalf("com a raiz na reserva devia funcionar: %v", err)
	}
	// The code is single-use: the retry must come before anything was sent, so the server sees ONE request.
	if pedidos.Load() != 1 {
		t.Errorf("o servidor viu %d pedidos; devia ver exatamente 1", pedidos.Load())
	}
}

func TestAutoridadeForaDaReservaContinuaRecusada(t *testing.T) {
	ca := novaAutoridade(t, "Raiz de teste")
	outra := novaAutoridade(t, "Outra raiz")
	srv, pedidos := ca.servidorCom(t, time.Now().Add(-time.Hour), time.Now().Add(time.Hour), "127.0.0.1")
	err := registrarEm(t, srv, outra.reserva())
	if err == nil {
		t.Fatal("um servidor de uma autoridade fora da reserva foi aceito")
	}
	var rede *ErroRede
	if !errors.As(err, &rede) {
		t.Errorf("devia ser falha de rede, veio: %v", err)
	}
	if pedidos.Load() != 0 {
		t.Errorf("nada devia ter sido enviado, e o servidor viu %d pedidos", pedidos.Load())
	}
	// And with no reserve at all it is refused too (the usual path).
	if registrarEm(t, srv, nil) == nil {
		t.Error("sem reserva, o certificado desconhecido foi aceito")
	}
}

func TestCertificadoVencidoOuDeOutroNomeNaoPassaMesmoComARaizNaReserva(t *testing.T) {
	ca := novaAutoridade(t, "Raiz de teste")

	vencido, pedidosA := ca.servidorCom(t, time.Now().Add(-48*time.Hour), time.Now().Add(-time.Hour), "127.0.0.1")
	if registrarEm(t, vencido, ca.reserva()) == nil {
		t.Error("um certificado vencido foi aceito")
	}
	deOutroNome, pedidosB := ca.servidorCom(t, time.Now().Add(-time.Hour), time.Now().Add(time.Hour), "outro-endereco")
	if registrarEm(t, deOutroNome, ca.reserva()) == nil {
		t.Error("um certificado feito para outro endereço foi aceito")
	}
	if pedidosA.Load()+pedidosB.Load() != 0 {
		t.Errorf("nada devia ter chegado aos servidores (viram %d e %d pedidos)", pedidosA.Load(), pedidosB.Load())
	}
}

func TestSemRaizesDeReservaOClienteDeTesteContinuaComoAntes(t *testing.T) {
	// The client of the other tests (novo) has no reserve at all.
	srv, _, _ := servidorFalso(t, func(w http.ResponseWriter, r *http.Request) { json201(w, tokenOk) })
	base, _ := url.Parse(srv.URL)
	if _, err := novo(base, "1.0.0", nil).Registrar(context.Background(), codigoTeste, impressao); err == nil {
		t.Error("sem a raiz do servidor de teste, o certificado desconhecido foi aceito")
	}
}
