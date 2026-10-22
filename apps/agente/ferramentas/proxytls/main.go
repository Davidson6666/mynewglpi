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
	ca, caChave, err := carregarOuCriarCA(*pasta)
	if err != nil {
		fmt.Fprintln(os.Stderr, "autoridade:", err)
		os.Exit(1)
	}
	cert, err := emitirServidor(ca, caChave, strings.Split(*nomes, ","))
	if err != nil {
		fmt.Fprintln(os.Stderr, "certificado:", err)
		os.Exit(1)
	}
	proxy := httputil.NewSingleHostReverseProxy(alvo)
	antes := proxy.Director
	proxy.Director = func(r *http.Request) {
		antes(r)
		if h, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
			r.Header.Set("X-Forwarded-For", h)
		}
	}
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

func carregarOuCriarCA(pasta string) (*x509.Certificate, *ecdsa.PrivateKey, error) {
	if err := os.MkdirAll(pasta, 0o700); err != nil {
		return nil, nil, err
	}
	pemCA, pemChave := filepath.Join(pasta, "ca.pem"), filepath.Join(pasta, "ca-key.pem")
	if bc, err := os.ReadFile(pemCA); err == nil {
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
