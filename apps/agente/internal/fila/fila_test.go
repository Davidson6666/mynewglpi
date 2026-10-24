package fila

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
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

var t0 = time.Date(2026, 10, 24, 12, 0, 0, 0, time.UTC)

type ambiente struct {
	caminho, chave string
	agora          time.Time
}

func novoAmbiente(t *testing.T) *ambiente {
	pasta := t.TempDir()
	return &ambiente{caminho: filepath.Join(pasta, "fila.dat"), chave: filepath.Join(pasta, "fila.chave"), agora: t0}
}

func (a *ambiente) abrir(t *testing.T, cofre cofreFalso) (*Fila, string) {
	t.Helper()
	f, problema, err := Abrir(a.caminho, a.chave, cofre, func() time.Time { return a.agora })
	if err != nil {
		t.Fatalf("Abrir: %v", err)
	}
	return f, problema
}

func item(n int, tamanho int, coletadoEm time.Time) Item {
	corpo := fmt.Sprintf(`{"n":%d,"p":"%s"}`, n, strings.Repeat("x", tamanho))
	return Item{Chave: fmt.Sprintf("00000000-0000-4000-8000-%012d", n), ColetadoEm: coletadoEm, Hash: fmt.Sprintf("h%d", n), Dados: []byte(corpo)}
}

func TestFilaVaziaNaPrimeiraVez(t *testing.T) {
	a := novoAmbiente(t)
	f, problema := a.abrir(t, cofreFalso{})
	if problema != "" || f.Tamanho() != 0 {
		t.Fatalf("problema=%q tamanho=%d", problema, f.Tamanho())
	}
	if _, ok := f.Primeiro(); ok {
		t.Fatal("fila vazia não tem primeiro")
	}
	if _, err := os.Stat(a.chave); err != nil {
		t.Fatalf("a chave devia ter sido criada: %v", err)
	}
	if _, err := os.Stat(a.caminho); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("fila vazia não deve deixar arquivo de itens")
	}
}

func TestDoMaisAntigoParaOMaisNovoESobreviveAoReinicio(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	for n := 1; n <= 3; n++ {
		if _, err := f.Enfileirar(item(n, 10, t0.Add(-time.Duration(4-n)*time.Hour))); err != nil {
			t.Fatal(err)
		}
	}
	// "Restart": a new queue object over the same files.
	g, problema := a.abrir(t, cofreFalso{})
	if problema != "" || g.Tamanho() != 3 {
		t.Fatalf("problema=%q tamanho=%d", problema, g.Tamanho())
	}
	for n := 1; n <= 3; n++ {
		it, ok := g.Primeiro()
		if !ok || it.Hash != fmt.Sprintf("h%d", n) {
			t.Fatalf("ordem errada na posição %d: %+v", n, it)
		}
		if string(it.Dados) != string(item(n, 10, t0).Dados) {
			t.Fatal("o conteúdo mudou no disco")
		}
		if err := g.Remover(); err != nil {
			t.Fatal(err)
		}
	}
	if _, ok := g.Primeiro(); ok {
		t.Fatal("devia esvaziar")
	}
	if _, err := os.Stat(a.caminho); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("fila esvaziada não deve deixar arquivo de itens")
	}
}

func TestPrimeiroNaoRemoveEARepeticaoTemAMesmaChave(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	_, _ = f.Enfileirar(item(1, 5, t0))
	p1, _ := f.Primeiro()
	p2, _ := f.Primeiro()
	if p1.Chave != p2.Chave || f.Tamanho() != 1 {
		t.Fatal("ler o primeiro não pode tirá-lo da fila nem trocar a chave de envio")
	}
	g, _ := a.abrir(t, cofreFalso{})
	p3, _ := g.Primeiro()
	if p3.Chave != p1.Chave {
		t.Fatal("depois do reinício a chave de envio tem que ser a mesma")
	}
}

func TestLimiteDeVinteItensDescartaOMaisAntigo(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	var total int
	for n := 1; n <= MaxItens+5; n++ {
		d, err := f.Enfileirar(item(n, 10, t0))
		if err != nil {
			t.Fatal(err)
		}
		total += d
	}
	if f.Tamanho() != MaxItens || total != 5 {
		t.Fatalf("tamanho=%d descartados=%d", f.Tamanho(), total)
	}
	primeiro, _ := f.Primeiro()
	if primeiro.Hash != "h6" {
		t.Fatalf("o descarte tem que começar pelo mais antigo; primeiro agora = %s", primeiro.Hash)
	}
}

func TestLimiteDeDoisMegabytesDescartaOMaisAntigo(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	// Five items of about 500 KB: only the last three fit in 2 MB.
	var descartados int
	for n := 1; n <= 5; n++ {
		d, err := f.Enfileirar(item(n, 500_000, t0))
		if err != nil {
			t.Fatal(err)
		}
		descartados += d
	}
	if f.bytes() > MaxBytes {
		t.Fatalf("passou do limite: %d", f.bytes())
	}
	if f.Tamanho() != 4 || descartados != 1 {
		t.Fatalf("tamanho=%d descartados=%d", f.Tamanho(), descartados)
	}
	primeiro, _ := f.Primeiro()
	if primeiro.Hash != "h2" {
		t.Fatalf("primeiro = %s", primeiro.Hash)
	}
}

func TestItemSozinhoMaiorQueOLimiteNaoFicaNaFila(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	_, _ = f.Enfileirar(item(1, 10, t0))
	d, err := f.Enfileirar(item(2, MaxBytes+10, t0))
	if err != nil || d != 2 || f.Tamanho() != 0 {
		t.Fatalf("d=%d tamanho=%d err=%v", d, f.Tamanho(), err)
	}
}

func TestSeteDiasDepoisDaColetaOItemExpira(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	_, _ = f.Enfileirar(item(1, 10, t0.Add(-6*24*time.Hour-23*time.Hour)))
	_, _ = f.Enfileirar(item(2, 10, t0))
	if f.Tamanho() != 2 {
		t.Fatal("com menos de 7 dias o item ainda vale")
	}
	a.agora = t0.Add(2 * time.Hour) // the first item is now more than 7 days old
	if it, ok := f.Primeiro(); !ok || it.Hash != "h2" {
		t.Fatalf("o item de mais de 7 dias devia ter sumido; primeiro = %+v", it)
	}
	// And it also goes when the queue is opened after the restart.
	a.agora = t0.Add(8 * 24 * time.Hour)
	g, _ := a.abrir(t, cofreFalso{})
	if g.Tamanho() != 0 {
		t.Fatalf("tudo tinha mais de 7 dias, restaram %d", g.Tamanho())
	}
	if _, err := os.Stat(a.caminho); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("o arquivo de uma fila toda vencida tem que sair do disco")
	}
}

func TestArquivoCorrompidoEApagadoEAFilaComecaVazia(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	_, _ = f.Enfileirar(item(1, 10, t0))
	dados, _ := os.ReadFile(a.caminho)
	dados[len(dados)-3] ^= 0xff // one bit flipped: the authentication of the encryption must catch it
	if err := os.WriteFile(a.caminho, dados, 0o600); err != nil {
		t.Fatal(err)
	}
	g, problema := a.abrir(t, cofreFalso{})
	if problema != ProblemaFilaIlegivel || g.Tamanho() != 0 {
		t.Fatalf("problema=%q tamanho=%d", problema, g.Tamanho())
	}
	if _, err := os.Stat(a.caminho); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("o arquivo corrompido tem que ser apagado")
	}
	// The queue works again and does not loop on the problem.
	if _, err := g.Enfileirar(item(2, 10, t0)); err != nil {
		t.Fatal(err)
	}
	h, problema := a.abrir(t, cofreFalso{})
	if problema != "" || h.Tamanho() != 1 {
		t.Fatalf("depois da limpeza: problema=%q tamanho=%d", problema, h.Tamanho())
	}
}

func TestLixoEArquivoVazioNaoQuebram(t *testing.T) {
	for nome, conteudo := range map[string][]byte{
		"vazio":       {},
		"lixo":        []byte("isto não é uma fila"),
		"cabecalho":   append([]byte("CBAQ1\n"), bytes.Repeat([]byte{1}, 5)...),
		"outro-tipo":  append([]byte("CBAK1\n"), bytes.Repeat([]byte{1}, 60)...),
		"sem-cabeca":  bytes.Repeat([]byte{7}, 200),
		"cabecalhook": append([]byte("CBAQ1\n"), bytes.Repeat([]byte{9}, 200)...),
	} {
		t.Run(nome, func(t *testing.T) {
			a := novoAmbiente(t)
			f, _ := a.abrir(t, cofreFalso{})
			_ = f
			if err := os.WriteFile(a.caminho, conteudo, 0o600); err != nil {
				t.Fatal(err)
			}
			g, problema := a.abrir(t, cofreFalso{})
			if problema != ProblemaFilaIlegivel || g.Tamanho() != 0 {
				t.Fatalf("problema=%q tamanho=%d", problema, g.Tamanho())
			}
		})
	}
}

func TestChaveQueNaoAbreApagaTudoEComecaDeNovo(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	_, _ = f.Enfileirar(item(1, 10, t0))
	// Another account (or a restored disk): the key cannot be opened.
	g, problema := a.abrir(t, cofreFalso{falhaAoRevelar: true})
	if problema != ProblemaChaveIlegivel || g.Tamanho() != 0 {
		t.Fatalf("problema=%q tamanho=%d", problema, g.Tamanho())
	}
	if _, err := os.Stat(a.caminho); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("os itens cifrados com a chave perdida têm que sair do disco")
	}
	if _, err := g.Enfileirar(item(2, 10, t0)); err != nil {
		t.Fatal(err)
	}
	// With the new key everything works.
	h, problema := a.abrir(t, cofreFalso{})
	if problema != "" || h.Tamanho() != 1 {
		t.Fatalf("problema=%q tamanho=%d", problema, h.Tamanho())
	}
}

func TestArquivoDaChaveEstragadoEDetectado(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	_, _ = f.Enfileirar(item(1, 10, t0))
	if err := os.WriteFile(a.chave, []byte("CBAK1\ncurto"), 0o600); err != nil {
		t.Fatal(err)
	}
	g, problema := a.abrir(t, cofreFalso{})
	if problema != ProblemaChaveIlegivel || g.Tamanho() != 0 {
		t.Fatalf("problema=%q tamanho=%d", problema, g.Tamanho())
	}
}

func TestOArquivoNaoTemNenhumDadoEmTextoPuroNemAChaveEmClaro(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	marca := "NOME-DE-PROGRAMA-SECRETO-123456789"
	it := item(1, 10, t0)
	it.Dados = []byte(`{"software":[{"nome":"` + marca + `"}],"anydesk":{"id":"123456789"}}`)
	if _, err := f.Enfileirar(it); err != nil {
		t.Fatal(err)
	}
	dados, _ := os.ReadFile(a.caminho)
	for _, procurado := range []string{marca, "123456789", "software", "anydesk", it.Chave, it.Hash} {
		if bytes.Contains(dados, []byte(procurado)) {
			t.Fatalf("o arquivo da fila tem %q em texto puro", procurado)
		}
	}
	// The key is not in the clear on disk either: it is the real random key that the queue uses.
	protegida, _ := os.ReadFile(a.chave)
	if bytes.Contains(protegida, f.chave) {
		t.Fatal("a chave está em claro no arquivo da chave")
	}
}

func TestCadaGravacaoUsaUmNonceNovo(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	_, _ = f.Enfileirar(item(1, 10, t0))
	um, _ := os.ReadFile(a.caminho)
	_, _ = f.Enfileirar(item(2, 10, t0))
	dois, _ := os.ReadFile(a.caminho)
	n := len(cabecalhoFila)
	if bytes.Equal(um[n:n+12], dois[n:n+12]) {
		t.Fatal("repetir o nonce com a mesma chave quebra o GCM")
	}
}

// The queue has no field for the machine token, and nothing else that could carry it. A new field
// is a decision of the David, not a detail: this test makes it visible.
func TestOItemNaoTemCampoParaOTokenNemParaMaisNada(t *testing.T) {
	var nomes []string
	tipo := reflect.TypeOf(Item{})
	for i := 0; i < tipo.NumField(); i++ {
		nomes = append(nomes, tipo.Field(i).Name)
	}
	esperado := []string{"Chave", "ColetadoEm", "Hash", "Dados"}
	if !reflect.DeepEqual(nomes, esperado) {
		t.Fatalf("campos do item = %v, esperado %v", nomes, esperado)
	}
	tf := reflect.TypeOf(Fila{})
	for i := 0; i < tf.NumField(); i++ {
		if strings.Contains(strings.ToLower(tf.Field(i).Name), "token") {
			t.Fatalf("a fila não pode guardar token: campo %s", tf.Field(i).Name)
		}
	}
}

func TestItemInvalidoERecusado(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	if _, err := f.Enfileirar(Item{Chave: "", Dados: []byte("{}")}); err == nil {
		t.Fatal("sem chave tem que recusar")
	}
	if _, err := f.Enfileirar(Item{Chave: "x"}); err == nil {
		t.Fatal("sem dados tem que recusar")
	}
}

func TestApagarTiraOsDoisArquivos(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	_, _ = f.Enfileirar(item(1, 10, t0))
	if err := f.Apagar(); err != nil {
		t.Fatal(err)
	}
	for _, c := range []string{a.caminho, a.chave} {
		if _, err := os.Stat(c); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("%s devia ter sido apagado", c)
		}
	}
	if f.Tamanho() != 0 {
		t.Fatal("a fila em memória também esvazia")
	}
	if err := f.Apagar(); err != nil {
		t.Fatalf("apagar duas vezes não pode falhar: %v", err)
	}
}

func TestOsArquivosSaoSoDoDono(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	_, _ = f.Enfileirar(item(1, 10, t0))
	for _, c := range []string{a.caminho, a.chave} {
		if _, err := os.Stat(c); err != nil {
			t.Fatal(err)
		}
	}
	// No temporary file is left behind by the atomic write.
	entradas, _ := os.ReadDir(filepath.Dir(a.caminho))
	for _, e := range entradas {
		if strings.HasSuffix(e.Name(), ".tmp") {
			t.Fatalf("sobrou arquivo temporário: %s", e.Name())
		}
	}
}

// A file that decrypts but holds an item without key or data is not trusted: the delivery key is what
// keeps the server from storing an inventory twice, so an item without one must never go out.
func TestItemSemChaveNoDiscoInvalidaAFila(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	f.itens = []Item{{Chave: "", ColetadoEm: t0, Dados: []byte(`{"a":1}`)}}
	if err := f.gravar(); err != nil {
		t.Fatal(err)
	}
	g, problema := a.abrir(t, cofreFalso{})
	if problema != ProblemaFilaIlegivel || g.Tamanho() != 0 {
		t.Fatalf("problema=%q tamanho=%d", problema, g.Tamanho())
	}
	f.itens = []Item{{Chave: "k", ColetadoEm: t0, Dados: nil}}
	if err := f.gravar(); err != nil {
		t.Fatal(err)
	}
	h, problema := a.abrir(t, cofreFalso{})
	if problema != ProblemaFilaIlegivel || h.Tamanho() != 0 {
		t.Fatalf("sem dados: problema=%q tamanho=%d", problema, h.Tamanho())
	}
}

// A file with another format version is not read as if it were this one, even if the rest is intact.
func TestOutraVersaoDoFormatoNaoELida(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	_, _ = f.Enfileirar(item(1, 10, t0))
	dados, _ := os.ReadFile(a.caminho)
	copy(dados, []byte("CBAQ2\n"))
	if err := os.WriteFile(a.caminho, dados, 0o600); err != nil {
		t.Fatal(err)
	}
	g, problema := a.abrir(t, cofreFalso{})
	if problema != ProblemaFilaIlegivel || g.Tamanho() != 0 {
		t.Fatalf("problema=%q tamanho=%d", problema, g.Tamanho())
	}
}

func TestUltimoEEsvaziar(t *testing.T) {
	a := novoAmbiente(t)
	f, _ := a.abrir(t, cofreFalso{})
	if _, ok := f.Ultimo(); ok {
		t.Fatal("fila vazia não tem último")
	}
	_, _ = f.Enfileirar(item(1, 10, t0))
	_, _ = f.Enfileirar(item(2, 10, t0))
	if u, ok := f.Ultimo(); !ok || u.Hash != "h2" {
		t.Fatalf("último = %+v", u)
	}
	if err := f.Esvaziar(); err != nil || f.Tamanho() != 0 {
		t.Fatalf("esvaziar: %v tamanho=%d", err, f.Tamanho())
	}
	if _, err := os.Stat(a.caminho); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("esvaziar tem que tirar o arquivo dos itens")
	}
	if _, err := os.Stat(a.chave); err != nil {
		t.Fatal("esvaziar mantém a chave")
	}
}

func TestFilaEmMemoriaTemOsMesmosLimitesESemDisco(t *testing.T) {
	a := novoAmbiente(t)
	f := EmMemoria(func() time.Time { return a.agora })
	for n := 1; n <= MaxItens+3; n++ {
		if _, err := f.Enfileirar(item(n, 10, t0)); err != nil {
			t.Fatal(err)
		}
	}
	if f.Tamanho() != MaxItens {
		t.Fatalf("tamanho=%d", f.Tamanho())
	}
	if p, _ := f.Primeiro(); p.Hash != "h4" {
		t.Fatalf("primeiro=%s", p.Hash)
	}
	if err := f.Remover(); err != nil {
		t.Fatal(err)
	}
	if err := f.Apagar(); err != nil {
		t.Fatal(err)
	}
	entradas, _ := os.ReadDir(filepath.Dir(a.caminho))
	if len(entradas) != 0 {
		t.Fatalf("a fila em memória não pode criar arquivo: %d", len(entradas))
	}
}
