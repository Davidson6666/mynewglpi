package pessoas

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLerSeparaNomeESetorELimpaOQueAPessoaDigitou(t *testing.T) {
	casos := []struct {
		bruto string
		quer  Pessoa
	}{
		{"Maria da Silva|Financeiro", Pessoa{Nome: "Maria da Silva", Setor: "Financeiro"}},
		{"  João Souza  |  Recepção  ", Pessoa{Nome: "João Souza", Setor: "Recepção"}},
		{"Ana Paula", Pessoa{Nome: "Ana Paula"}},
		{"Ana Paula|", Pessoa{Nome: "Ana Paula"}},
		{"Zé\x00 da\tLoja|T\x07I", Pessoa{Nome: "Zé daLoja", Setor: "TI"}},
		// The third field is the e-mail, written in lower case; the sector may be empty.
		{"Maria da Silva|Financeiro|Maria.Silva@Teste.LOCAL", Pessoa{Nome: "Maria da Silva", Setor: "Financeiro", Email: "maria.silva@teste.local"}},
		{"Ana Paula||ana@teste.local", Pessoa{Nome: "Ana Paula", Email: "ana@teste.local"}},
		{"Ana Paula|TI|  ", Pessoa{Nome: "Ana Paula", Setor: "TI"}},
	}
	for _, c := range casos {
		got, err := Ler(c.bruto)
		if err != nil || got != c.quer {
			t.Errorf("%q: %+v %v (queria %+v)", c.bruto, got, err, c.quer)
		}
	}
}

func TestLerRecusaEmailQueNaoParecemEmail(t *testing.T) {
	for _, ruim := range []string{
		"Maria|TI|sem-arroba", "Maria|TI|a@b", "Maria|TI|dois@@teste.local", "Maria|TI|com espaco@teste.local",
		"Maria|TI|@teste.local", "Maria|TI|maria@.test", "Carlos|Caixa|Frente|x@teste.local",
		"Maria|TI|" + strings.Repeat("a", 120) + "@teste.local",
	} {
		if _, err := Ler(ruim); !errors.Is(err, ErrLista) {
			t.Errorf("%q devia ser recusado: %v", ruim, err)
		}
	}
	// The limit is counted in letters: 120 fit, 121 do not.
	if _, err := Ler("Maria|TI|" + strings.Repeat("a", 120-len("@e.co")) + "@e.co"); err != nil {
		t.Errorf("e-mail de 120 letras: %v", err)
	}
	if _, err := Ler("Maria|TI|" + strings.Repeat("a", 121-len("@e.co")) + "@e.co"); !errors.Is(err, ErrLista) {
		t.Errorf("e-mail de 121 letras devia ser recusado: %v", err)
	}
}

func TestLerContaLetrasENaoBytes(t *testing.T) {
	// 80 letters with accents are 160 bytes: still fine. 81 are not.
	if _, err := Ler(strings.Repeat("é", 80)); err != nil {
		t.Errorf("80 letras com acento: %v", err)
	}
	for _, ruim := range []string{"", "A", " A ", strings.Repeat("é", 81), "Maria|" + strings.Repeat("s", 61), "|Financeiro"} {
		if _, err := Ler(ruim); !errors.Is(err, ErrLista) {
			t.Errorf("%q devia ser recusado: %v", ruim, err)
		}
	}
	if _, err := Ler("Maria|" + strings.Repeat("é", 60)); err != nil {
		t.Errorf("setor de 60 letras: %v", err)
	}
}

func TestLerTodasAceitaListaVaziaEAteCincoPessoas(t *testing.T) {
	if l, err := LerTodas(nil); err != nil || len(l) != 0 {
		t.Fatalf("vazia: %v %v", l, err)
	}
	cinco := []string{"Pessoa Um", "Pessoa Dois", "Pessoa Três", "Pessoa Quatro", "Pessoa Cinco"}
	if l, err := LerTodas(cinco); err != nil || len(l) != 5 {
		t.Fatalf("cinco: %v %v", l, err)
	}
	if _, err := LerTodas(append(cinco, "Pessoa Seis")); !errors.Is(err, ErrLista) {
		t.Errorf("seis devia ser recusado: %v", err)
	}
	if _, err := LerTodas([]string{"Pessoa Um", "X"}); !errors.Is(err, ErrLista) {
		t.Errorf("uma ruim devia recusar a lista toda: %v", err)
	}
}

func TestSalvarECarregarDaOMesmaLista(t *testing.T) {
	caminho := filepath.Join(t.TempDir(), "pessoas.json")
	if _, existe, err := Carregar(caminho); existe || err != nil {
		t.Fatalf("arquivo que não existe: %v %v", existe, err)
	}
	lista := []Pessoa{{Nome: "Maria da Silva", Setor: "Financeiro", Email: "maria@teste.local"}, {Nome: "João Souza"}}
	if err := Salvar(caminho, lista); err != nil {
		t.Fatal(err)
	}
	got, existe, err := Carregar(caminho)
	if err != nil || !existe || len(got) != 2 || got[0] != lista[0] || got[1] != lista[1] {
		t.Fatalf("%+v %v %v", got, existe, err)
	}
	// Even an empty list is a list: the installer was asked and nobody was named.
	if err := Salvar(caminho, nil); err != nil {
		t.Fatal(err)
	}
	if got, existe, err := Carregar(caminho); err != nil || !existe || len(got) != 0 {
		t.Errorf("lista vazia: %+v %v %v", got, existe, err)
	}
}

func TestCarregarRecusaArquivoQueOServidorRecusaria(t *testing.T) {
	pasta := t.TempDir()
	escrever := func(nome, conteudo string) string {
		c := filepath.Join(pasta, nome)
		if err := os.WriteFile(c, []byte(conteudo), 0o600); err != nil {
			t.Fatal(err)
		}
		return c
	}
	ruins := map[string]string{
		"nao-json.json":   "isto não é json",
		"nome-curto.json": `{"pessoas":[{"nome":"A"}]}`,
		"seis.json":       `{"pessoas":[{"nome":"Aa"},{"nome":"Bb"},{"nome":"Cc"},{"nome":"Dd"},{"nome":"Ee"},{"nome":"Ff"}]}`,
		"grande.json":     `{"pessoas":[]}` + strings.Repeat(" ", 20<<10),
	}
	for nome, conteudo := range ruins {
		if _, _, err := Carregar(escrever(nome, conteudo)); err == nil {
			t.Errorf("%s devia ser recusado", nome)
		}
	}
	// A file saved by Notepad starts with a byte order mark: not a reason to refuse it.
	if l, existe, err := Carregar(escrever("bom.json", "\xEF\xBB\xBF"+`{"pessoas":[{"nome":"Maria Souza","setor":"TI"}]}`)); err != nil || !existe || len(l) != 1 {
		t.Errorf("com BOM: %v %v %v", l, existe, err)
	}
}

func TestSalvarRecusaMaisDeCinco(t *testing.T) {
	seis := make([]Pessoa, 6)
	for i := range seis {
		seis[i] = Pessoa{Nome: "Pessoa"}
	}
	if err := Salvar(filepath.Join(t.TempDir(), "p.json"), seis); !errors.Is(err, ErrLista) {
		t.Errorf("devia recusar seis: %v", err)
	}
}

func TestImpressaoMudaQuandoAListaMudaEFicaIgualQuandoNao(t *testing.T) {
	a := []Pessoa{{Nome: "Maria Souza", Setor: "TI"}}
	b := []Pessoa{{Nome: "Maria Souza", Setor: "TI"}}
	c := []Pessoa{{Nome: "Maria Souza", Setor: "Financeiro"}}
	if Impressao(a) != Impressao(b) {
		t.Error("a mesma lista devia ter a mesma impressão")
	}
	if Impressao(a) == Impressao(c) || Impressao(a) == Impressao(nil) {
		t.Error("listas diferentes devem ter impressões diferentes")
	}
	if len(Impressao(a)) != 16 {
		t.Errorf("impressão: %q", Impressao(a))
	}
}
