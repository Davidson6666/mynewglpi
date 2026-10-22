package segredo

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

// cofreFalso "encrypts" by reversing, so a test can tell plaintext from the stored form.
type cofreFalso struct{ falhaAoRevelar bool }

func (cofreFalso) Proteger(t []byte) ([]byte, error) {
	r := make([]byte, len(t))
	for i := range t {
		r[len(t)-1-i] = t[i] ^ 0x5a
	}
	return r, nil
}

func (c cofreFalso) Revelar(x []byte) ([]byte, error) {
	if c.falhaAoRevelar {
		return nil, errors.New("outra conta")
	}
	r := make([]byte, len(x))
	for i := range x {
		r[len(x)-1-i] = x[i] ^ 0x5a
	}
	return r, nil
}

const tokenDeTeste = "cba_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq"

func TestTokenNaoFicaEmTextoPuroNoDisco(t *testing.T) {
	a := ArquivoToken{Caminho: filepath.Join(t.TempDir(), "token.dpapi"), Cofre: cofreFalso{}}
	if err := a.Gravar(tokenDeTeste); err != nil {
		t.Fatal(err)
	}
	bruto, err := os.ReadFile(a.Caminho)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(bruto, []byte(tokenDeTeste)) || bytes.Contains(bruto, []byte("cba_")) {
		t.Fatal("o token aparece em texto puro no arquivo")
	}
	got, err := a.Ler()
	if err != nil || got != tokenDeTeste {
		t.Fatalf("ida e volta: %q %v", got, err)
	}
}

func TestSemArquivoDizSemToken(t *testing.T) {
	a := ArquivoToken{Caminho: filepath.Join(t.TempDir(), "nao-existe"), Cofre: cofreFalso{}}
	if _, err := a.Ler(); !errors.Is(err, ErrSemToken) {
		t.Fatalf("esperava ErrSemToken, veio %v", err)
	}
}

func TestArquivoEstranhoOuCorrompidoNaoViraToken(t *testing.T) {
	pasta := t.TempDir()
	for nome, conteudo := range map[string][]byte{
		"vazio":     {},
		"texto":     []byte(tokenDeTeste),
		"cabecalho": []byte("CBAT1\n"),
		"lixo":      []byte("CBAT1\n\x00\x01\x02"),
	} {
		caminho := filepath.Join(pasta, nome)
		if err := os.WriteFile(caminho, conteudo, 0o600); err != nil {
			t.Fatal(err)
		}
		a := ArquivoToken{Caminho: caminho, Cofre: cofreFalso{}}
		got, err := a.Ler()
		if nome == "lixo" {
			// The fake vault accepts anything that has the header; what matters is that it never
			// returns the file as if it were the token.
			if got == tokenDeTeste {
				t.Errorf("%s: devolveu o token", nome)
			}
			continue
		}
		if err == nil {
			t.Errorf("%s: deveria falhar, devolveu %q", nome, got)
		}
	}
}

func TestOutraContaNaoAbre(t *testing.T) {
	caminho := filepath.Join(t.TempDir(), "token.dpapi")
	if err := (ArquivoToken{Caminho: caminho, Cofre: cofreFalso{}}).Gravar(tokenDeTeste); err != nil {
		t.Fatal(err)
	}
	got, err := ArquivoToken{Caminho: caminho, Cofre: cofreFalso{falhaAoRevelar: true}}.Ler()
	if err == nil || got != "" {
		t.Fatalf("outra conta não deveria abrir: %q %v", got, err)
	}
	if bytes.Contains([]byte(err.Error()), []byte("cba_")) {
		t.Error("a mensagem de erro não pode carregar o token")
	}
}

func TestGravarNaoDeixaArquivoTemporario(t *testing.T) {
	pasta := t.TempDir()
	a := ArquivoToken{Caminho: filepath.Join(pasta, "token.dpapi"), Cofre: cofreFalso{}}
	for i := 0; i < 3; i++ {
		if err := a.Gravar(tokenDeTeste); err != nil {
			t.Fatal(err)
		}
	}
	itens, _ := os.ReadDir(pasta)
	if len(itens) != 1 {
		t.Errorf("sobrou lixo na pasta: %v", itens)
	}
}
