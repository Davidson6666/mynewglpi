// Command proxytls is a TEST tool, never shipped with the agent. It puts HTTPS in front of the
// development API so that the agent can be tested end to end WITHOUT any exception in the agent:
// the agent verifies the certificate like in production, and the test machine is told to trust a
// test certificate authority created here (and only there).
//
//	proxytls --escutar :8443 --destino http://127.0.0.1:3300 --nomes 172.24.144.1,localhost --pasta C:\teste\tls
//
// It writes <pasta>\ca.pem (give this to the test machine; it is a public certificate) and keeps the
// authority's private key in <pasta>\ca-key.pem (stays on this computer, never copied anywhere).
// Remove the authority from the test machine when the tests end (or restore its checkpoint).
//
// RULE (David, 2026-10-24): this tool NEVER re-issues a certificate in silence. The server certificate is kept in
// <pasta>\servidor.pem and reused at every start. When it has to be issued again (the addresses changed, it is about to
// expire, the authority changed), the tool STOPS with exit code 3, writes the reason in <pasta>\AVISO-REEMISSAO.txt and waits
// for the person to start it again with --confirmo-reemitir. The first issue, when nothing exists yet, is announced but needs
// no confirmation. A new authority means the test machine has to be told to trust it again, so it is treated the same way.
package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"errors"
	"flag"
	"fmt"
	"math/big"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func main() {
	escutar := flag.String("escutar", ":8443", "endereço onde escutar (HTTPS)")
	destino := flag.String("destino", "http://127.0.0.1:3300", "API de desenvolvimento (HTTP, só nesta máquina)")
	nomes := flag.String("nomes", "localhost,127.0.0.1", "nomes e IPs do certificado do servidor, separados por vírgula")
	pasta := flag.String("pasta", "", "pasta para ca.pem e ca-key.pem (obrigatória)")
	confirmo := flag.Bool("confirmo-reemitir", false, "confirma que o certificado (ou a autoridade) pode ser emitido de novo")
	flag.Parse()
	if *pasta == "" {
		fmt.Fprintln(os.Stderr, "informe --pasta")
		os.Exit(2)
	}
	alvo, err := url.Parse(*destino)
	if err != nil || alvo.Scheme != "http" || (alvo.Hostname() != "127.0.0.1" && alvo.Hostname() != "localhost") {
		fmt.Fprintln(os.Stderr, "o destino precisa ser http://127.0.0.1:porta (a API local)")
		os.Exit(2)
	}
	cert, avisos, err := prepararCertificado(*pasta, strings.Split(*nomes, ","), time.Now(), *confirmo)
	for _, a := range avisos {
		fmt.Println(a)
	}
	var parar *PrecisaConfirmar
	if errors.As(err, &parar) {
		fmt.Fprintln(os.Stderr, parar.Error())
		os.Exit(3)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "certificado:", err)
		os.Exit(1)
	}
	proxy := &httputil.ReverseProxy{Rewrite: func(r *httputil.ProxyRequest) {
		r.SetURL(alvo)
		// The API sees the address of the machine that called, not the proxy's.
		r.SetXForwarded()
	}}
	srv := &http.Server{
		Addr:              *escutar,
		Handler:           proxy,
		TLSConfig:         &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12},
		ReadHeaderTimeout: 15 * time.Second,
	}
	fmt.Println("HTTPS em", *escutar, "->", alvo.String())
	fmt.Println("CA para a máquina de teste:", filepath.Join(*pasta, "ca.pem"))
	if err := srv.ListenAndServeTLS("", ""); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

// PrecisaConfirmar is the stop of the rule: the certificate would have to be issued again and nobody confirmed.
type PrecisaConfirmar struct{ Motivos []string }

func (p *PrecisaConfirmar) Error() string {
	return "PARADO: o certificado de teste precisa ser emitido de novo e isso exige confirmação. Motivo: " +
		strings.Join(p.Motivos, "; ") + ". Nada foi emitido. Para continuar, rode de novo com --confirmo-reemitir."
}

const (
	arquivoAviso  = "AVISO-REEMISSAO.txt"
	folgaDeUso    = 24 * time.Hour // a certificate that dies within a day counts as "has to be issued again"
	arquivoServer = "servidor.pem"
	arquivoChaveS = "servidor-key.pem"
)

// prepararCertificado applies the rule: reuse what exists; issue by itself only when NOTHING exists yet; in every other case
// where an issue is needed, stop (PrecisaConfirmar) unless `confirmo`.
func prepararCertificado(pasta string, nomes []string, agora time.Time, confirmo bool) (tls.Certificate, []string, error) {
	var avisos []string
	if err := os.MkdirAll(pasta, 0o700); err != nil {
		return tls.Certificate{}, avisos, err
	}
	caPem, caChave := filepath.Join(pasta, "ca.pem"), filepath.Join(pasta, "ca-key.pem")
	srvPem, srvChave := filepath.Join(pasta, arquivoServer), filepath.Join(pasta, arquivoChaveS)
	temCA := existe(caPem) || existe(caChave)
	temServidor := existe(srvPem) || existe(srvChave)

	var motivos []string
	var ca *x509.Certificate
	var chaveCA *ecdsa.PrivateKey
	if temCA {
		c, k, err := lerCA(caPem, caChave)
		switch {
		case err != nil:
			motivos = append(motivos, "a autoridade de teste não pôde ser lida ("+err.Error()+")")
		case agora.Add(folgaDeUso).After(c.NotAfter):
			motivos = append(motivos, "a autoridade de teste venceu ou vence em menos de um dia (a máquina de teste teria de confiar em uma nova)")
		default:
			ca, chaveCA = c, k
		}
	} else if temServidor {
		motivos = append(motivos, "existe um certificado de servidor mas não existe a autoridade que o assinou")
	}
	novaAutoridade := ca == nil && (temCA || temServidor)

	if ca != nil {
		c, motivo := lerServidor(srvPem, srvChave, ca, nomes, agora)
		if motivo == "" {
			avisos = append(avisos, "Certificado de servidor reaproveitado (nada foi emitido).")
			return c, avisos, nil
		}
		if temServidor {
			motivos = append(motivos, motivo)
		}
	}
	if len(motivos) > 0 && !confirmo {
		aviso := &PrecisaConfirmar{Motivos: motivos}
		_ = os.WriteFile(filepath.Join(pasta, arquivoAviso), []byte(aviso.Error()+"\n"), 0o600)
		return tls.Certificate{}, avisos, aviso
	}
	_ = os.Remove(filepath.Join(pasta, arquivoAviso))

	if ca == nil {
		if novaAutoridade {
			avisos = append(avisos, "CONFIRMADO: criando uma nova autoridade de teste (a máquina de teste precisa confiar nela de novo).")
		} else {
			avisos = append(avisos, "Primeira emissão: criando a autoridade de teste.")
		}
		var err error
		ca, chaveCA, err = criarCA(pasta)
		if err != nil {
			return tls.Certificate{}, avisos, err
		}
	}
	if len(motivos) > 0 {
		avisos = append(avisos, "CONFIRMADO: emitindo o certificado de servidor de novo. Motivo: "+strings.Join(motivos, "; "))
	} else {
		avisos = append(avisos, "Primeira emissão: criando o certificado de servidor.")
	}
	cert, err := emitirServidor(ca, chaveCA, nomes)
	if err != nil {
		return tls.Certificate{}, avisos, err
	}
	if err := guardarServidor(srvPem, srvChave, cert); err != nil {
		return tls.Certificate{}, avisos, err
	}
	return cert, avisos, nil
}

func existe(caminho string) bool { _, err := os.Stat(caminho); return err == nil }

// lerServidor returns the saved certificate when it can still be used for exactly these names; otherwise, the reason it cannot.
func lerServidor(pemCert, pemChave string, ca *x509.Certificate, nomes []string, agora time.Time) (tls.Certificate, string) {
	par, err := tls.LoadX509KeyPair(pemCert, pemChave)
	if err != nil {
		return tls.Certificate{}, "o certificado de servidor guardado não pôde ser lido"
	}
	folha, err := x509.ParseCertificate(par.Certificate[0])
	if err != nil {
		return tls.Certificate{}, "o certificado de servidor guardado não pôde ser lido"
	}
	if err := folha.CheckSignatureFrom(ca); err != nil {
		return tls.Certificate{}, "o certificado de servidor guardado não foi assinado por esta autoridade"
	}
	if agora.Add(folgaDeUso).After(folha.NotAfter) {
		return tls.Certificate{}, "o certificado de servidor venceu ou vence em menos de um dia"
	}
	for _, n := range nomes {
		n = strings.TrimSpace(n)
		if n == "" {
			continue
		}
		if err := folha.VerifyHostname(n); err != nil {
			return tls.Certificate{}, "o endereço " + n + " não está no certificado guardado (o endereço mudou)"
		}
	}
	return par, ""
}

func guardarServidor(pemCert, pemChave string, cert tls.Certificate) error {
	k, ok := cert.PrivateKey.(*ecdsa.PrivateKey)
	if !ok {
		return errors.New("chave do servidor inesperada")
	}
	kder, err := x509.MarshalECPrivateKey(k)
	if err != nil {
		return err
	}
	if err := os.WriteFile(pemCert, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: cert.Certificate[0]}), 0o644); err != nil {
		return err
	}
	return os.WriteFile(pemChave, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: kder}), 0o600)
}

func lerCA(pemCA, pemChave string) (*x509.Certificate, *ecdsa.PrivateKey, error) {
	bc, err := os.ReadFile(pemCA)
	if err != nil {
		return nil, nil, err
	}
	bk, err := os.ReadFile(pemChave)
	if err != nil {
		return nil, nil, err
	}
	cb, _ := pem.Decode(bc)
	kb, _ := pem.Decode(bk)
	if cb == nil || kb == nil {
		return nil, nil, errors.New("arquivos da autoridade ilegíveis")
	}
	c, err := x509.ParseCertificate(cb.Bytes)
	if err != nil {
		return nil, nil, err
	}
	k, err := x509.ParseECPrivateKey(kb.Bytes)
	return c, k, err
}

func criarCA(pasta string) (*x509.Certificate, *ecdsa.PrivateKey, error) {
	pemCA, pemChave := filepath.Join(pasta, "ca.pem"), filepath.Join(pasta, "ca-key.pem")
	chave, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, nil, err
	}
	modelo := &x509.Certificate{
		SerialNumber:          serie(),
		Subject:               pkix.Name{CommonName: "Cybertec TESTE - autoridade de teste do agente", Organization: []string{"Somente teste"}},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().AddDate(0, 0, 30), // 30 days: it dies by itself
		IsCA:                  true,
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
		MaxPathLenZero:        true,
	}
	der, err := x509.CreateCertificate(rand.Reader, modelo, modelo, &chave.PublicKey, chave)
	if err != nil {
		return nil, nil, err
	}
	c, err := x509.ParseCertificate(der)
	if err != nil {
		return nil, nil, err
	}
	kder, err := x509.MarshalECPrivateKey(chave)
	if err != nil {
		return nil, nil, err
	}
	if err := os.WriteFile(pemCA, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o644); err != nil {
		return nil, nil, err
	}
	if err := os.WriteFile(pemChave, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: kder}), 0o600); err != nil {
		return nil, nil, err
	}
	return c, chave, nil
}

func emitirServidor(ca *x509.Certificate, caChave *ecdsa.PrivateKey, nomes []string) (tls.Certificate, error) {
	chave, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	modelo := &x509.Certificate{
		SerialNumber: serie(),
		Subject:      pkix.Name{CommonName: "servidor de teste"},
		NotBefore:    time.Now().Add(-time.Hour),
		NotAfter:     time.Now().AddDate(0, 0, 7),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	for _, n := range nomes {
		n = strings.TrimSpace(n)
		if n == "" {
			continue
		}
		if ip := net.ParseIP(n); ip != nil {
			modelo.IPAddresses = append(modelo.IPAddresses, ip)
		} else {
			modelo.DNSNames = append(modelo.DNSNames, n)
		}
	}
	der, err := x509.CreateCertificate(rand.Reader, modelo, ca, &chave.PublicKey, caChave)
	if err != nil {
		return tls.Certificate{}, err
	}
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: chave}, nil
}

func serie() *big.Int {
	n, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 120))
	return n
}
