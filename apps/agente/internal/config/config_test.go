package config

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestValidarServidorAceitaSoHTTPS(t *testing.T) {
	bons := map[string]string{
		"https://chamados.exemplo.com.br":      "chamados.exemplo.com.br",
		"https://chamados.exemplo.com.br/":     "chamados.exemplo.com.br",
		"https://chamados.exemplo.com.br:8443": "chamados.exemplo.com.br:8443",
		"  https://172.24.144.1:8443  ":        "172.24.144.1:8443",
	}
	for entrada, host := range bons {
		u, err := ValidarServidor(entrada)
		if err != nil {
			t.Errorf("%q: erro inesperado: %v", entrada, err)
			continue
		}
		if u.Scheme != "https" || u.Host != host || u.Path != "" {
			t.Errorf("%q: normalizado para %v", entrada, u)
		}
	}
}

func TestValidarServidorRecusaTudoQueNaoSejaSoOServidor(t *testing.T) {
	ruins := []string{
		"",
		"http://chamados.exemplo.com.br",     // plain HTTP: there is no such mode
		"HTTP://chamados.exemplo.com.br",     //
		"ftp://chamados.exemplo.com.br",      //
		"chamados.exemplo.com.br",            // no scheme
		"//chamados.exemplo.com.br",          //
		"https://",                           // no host
		"https://usuario:senha@exemplo.com",  // credentials in the address
		"https://usuario@exemplo.com",        //
		"https://exemplo.com/api",            // path
		"https://exemplo.com/?x=1",           // query
		"https://exemplo.com/#frag",          // fragment
		"https://exemplo.com:0",              // bad port
		"https://exemplo.com:99999",          //
		"https://exemplo.com:abc",            //
		"https:chamados.exemplo.com.br",      // opaque
		"https://exemplo.com\r\nHost: outro", // header injection attempt
	}
	for _, entrada := range ruins {
		if _, err := ValidarServidor(entrada); !errors.Is(err, ErrServidorInvalido) {
			t.Errorf("%q: deveria ser recusado, veio %v", entrada, err)
		}
	}
}

func TestCarregarESalvar(t *testing.T) {
	pasta := t.TempDir()
	c := NovosCaminhos(pasta)
	if err := Salvar(c.Config, Config{Servidor: "https://exemplo.com"}); err != nil {
		t.Fatal(err)
	}
	got, err := Carregar(c.Config)
	if err != nil || got.Servidor != "https://exemplo.com" {
		t.Fatalf("got %+v, %v", got, err)
	}
	// A config.json edited by hand to plain HTTP is refused when loaded.
	if err := os.WriteFile(c.Config, []byte(`{"servidor":"http://exemplo.com"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Carregar(c.Config); !errors.Is(err, ErrServidorInvalido) {
		t.Fatalf("http editado à mão deveria ser recusado, veio %v", err)
	}
	// And so is saving it.
	if err := Salvar(c.Config, Config{Servidor: "http://exemplo.com"}); !errors.Is(err, ErrServidorInvalido) {
		t.Fatalf("salvar http deveria falhar, veio %v", err)
	}
}

func TestCaminhosFicamDentroDaPasta(t *testing.T) {
	pasta := filepath.Join("C:", "dados")
	c := NovosCaminhos(pasta)
	for _, p := range []string{c.Config, c.Token, c.Estado, c.Log} {
		if filepath.Dir(p) != pasta {
			t.Errorf("%s fora da pasta de dados", p)
		}
	}
}
