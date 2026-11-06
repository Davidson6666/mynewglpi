package servidor

import (
	"crypto/x509"
	"embed"
	"encoding/pem"
	"errors"
	"io/fs"
	"sort"
)

// The legacy agent (Windows 7 / Server 2008 R2) may run on a Windows whose list of trusted roots is old. The Windows verifier stays the
// first and only judge; when it answers "unknown authority", the client tries ONE more time with this small reserve of public roots, built
// into the program. Four roots, from the publishers' own sites on 2026-11-06 (fingerprints pinned in raizes_test.go):
//   - GlobalSign Root CA (the root that signs GTS Root R4, the chain of the server on Render today; old and present on Windows 7)
//   - GTS Root R1 and GTS Root R4 (Google Trust Services, who issue the certificate of the server on Render)
//   - ISRG Root X1 (Let's Encrypt, in case the server changes issuer)
//
// Nothing else is trusted, a certificate of another name or an expired one is still refused (that is not "unknown authority"), and there
// is no way to add a root or to turn the verification off (internal/regras).
//
//go:embed raizes/*.pem
var arquivosDasRaizes embed.FS

// certificadosDeReserva reads the embedded roots.
func certificadosDeReserva() ([]*x509.Certificate, error) {
	entradas, err := fs.ReadDir(arquivosDasRaizes, "raizes")
	if err != nil {
		return nil, err
	}
	nomes := make([]string, 0, len(entradas))
	for _, e := range entradas {
		nomes = append(nomes, e.Name())
	}
	sort.Strings(nomes)
	var certs []*x509.Certificate
	for _, nome := range nomes {
		bruto, err := fs.ReadFile(arquivosDasRaizes, "raizes/"+nome)
		if err != nil {
			return nil, err
		}
		bloco, _ := pem.Decode(bruto)
		if bloco == nil || bloco.Type != "CERTIFICATE" {
			return nil, errors.New("raiz embutida ilegível: " + nome)
		}
		c, err := x509.ParseCertificate(bloco.Bytes)
		if err != nil {
			return nil, errors.New("raiz embutida inválida: " + nome)
		}
		certs = append(certs, c)
	}
	return certs, nil
}

// raizesDeReserva is the pool of the reserve (nil if the embedded files cannot be read: then there is simply no reserve).
func raizesDeReserva() *x509.CertPool {
	certs, err := certificadosDeReserva()
	if err != nil || len(certs) == 0 {
		return nil
	}
	pool := x509.NewCertPool()
	for _, c := range certs {
		pool.AddCert(c)
	}
	return pool
}

// semAutoridadeConhecida says whether a request failed only because the verifier did not know the issuer of the certificate. A wrong
// name, an expired certificate, a refused usage or any other failure is NOT this, and gets no second try.
func semAutoridadeConhecida(err error) bool {
	var desconhecida x509.UnknownAuthorityError
	return errors.As(err, &desconhecida)
}
