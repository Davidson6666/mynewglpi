package atualizacao

import (
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func baixarDe(r release) func(io.Writer) (Motivo, error) {
	return func(w io.Writer) (Motivo, error) { return CopiarConferindo(r.manifesto, bytes.NewReader(r.arquivo), w) }
}

func listar(t *testing.T, dir string) []string {
	t.Helper()
	itens, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var nomes []string
	for _, i := range itens {
		nomes = append(nomes, i.Name())
	}
	return nomes
}

func TestPrepararGravaOArquivoOManifestoEAAssinatura(t *testing.T) {
	r := novaRelease(t, "0.6.0")
	dir := filepath.Join(t.TempDir(), "atualizacao")
	if motivo, err := Preparar(dir, r.oferta(), baixarDe(r)); motivo != MotivoNenhum || err != nil {
		t.Fatalf("motivo=%q err=%v", motivo, err)
	}
	if got := strings.Join(listar(t, dir), ","); got != "agente.novo,manifesto.json,manifesto.sig" {
		t.Fatalf("arquivos: %s", got)
	}
	o, err := LerOferta(dir)
	if err != nil || o != r.oferta() {
		t.Fatalf("oferta lida: %+v err=%v", o, err)
	}
	f, err := AbrirArquivoPreparado(dir, r.manifesto)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	b, _ := io.ReadAll(f)
	if !bytes.Equal(b, r.arquivo) {
		t.Fatal("o arquivo preparado não é o baixado")
	}
}

func TestPrepararQueFalhaNaoDeixaNadaEntreOsArquivos(t *testing.T) {
	r := novaRelease(t, "0.6.0")
	dir := filepath.Join(t.TempDir(), "atualizacao")
	adulterado := append([]byte{}, r.arquivo...)
	adulterado[0] ^= 1
	motivo, _ := Preparar(dir, r.oferta(), func(w io.Writer) (Motivo, error) {
		return CopiarConferindo(r.manifesto, bytes.NewReader(adulterado), w)
	})
	if motivo != MotivoHashDiferente {
		t.Fatalf("motivo=%q", motivo)
	}
	if n := listar(t, dir); len(n) != 0 {
		t.Fatalf("sobrou: %v", n)
	}
	motivo, err := Preparar(dir, r.oferta(), func(w io.Writer) (Motivo, error) { return MotivoDownloadFalhou, errors.New("caiu") })
	if motivo != MotivoDownloadFalhou || err == nil || len(listar(t, dir)) != 0 {
		t.Fatalf("motivo=%q err=%v sobrou=%v", motivo, err, listar(t, dir))
	}
}

func TestPrepararSubstituiUmaOfertaAntigaSemTocarNoResultado(t *testing.T) {
	r1, r2 := novaRelease(t, "0.6.0"), novaRelease(t, "0.7.0")
	dir := filepath.Join(t.TempDir(), "atualizacao")
	if _, err := Preparar(dir, r1.oferta(), baixarDe(r1)); err != nil {
		t.Fatal(err)
	}
	if err := GravarResultado(dir, Resultado{"0.5.0", "0.6.0", "aplicada", "ok"}); err != nil {
		t.Fatal(err)
	}
	if _, err := Preparar(dir, r2.oferta(), baixarDe(r2)); err != nil {
		t.Fatal(err)
	}
	o, _ := LerOferta(dir)
	if o != r2.oferta() {
		t.Fatal("a oferta nova não substituiu a antiga")
	}
	if _, ok := LerResultado(dir); !ok {
		t.Fatal("o resultado do updater não pode ser apagado ao preparar outra oferta")
	}
}

// The staging folder is writable by a service with little privilege: what the updater reads from it is untrusted input.
func TestLerOfertaNaoSegueLinkNemAceitaArquivoGrandeOuPasta(t *testing.T) {
	dir := t.TempDir()
	// A folder where the manifest should be.
	if err := os.Mkdir(filepath.Join(dir, NomeManifesto), 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := LerOferta(dir); err == nil {
		t.Error("uma pasta no lugar do manifesto tem que ser recusada")
	}
	_ = os.Remove(filepath.Join(dir, NomeManifesto))

	// An oversized manifest.
	if err := os.WriteFile(filepath.Join(dir, NomeManifesto), bytes.Repeat([]byte("a"), 5000), 0o600); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(dir, NomeAssinatura), []byte("x"), 0o600)
	if _, err := LerOferta(dir); err == nil {
		t.Error("um manifesto enorme tem que ser recusado")
	}

	// A link where the manifest should be (needs the right to create links; skipped when the system does not allow it).
	alvo := filepath.Join(t.TempDir(), "outro.txt")
	_ = os.WriteFile(alvo, []byte("segredo"), 0o600)
	_ = os.Remove(filepath.Join(dir, NomeManifesto))
	if err := os.Symlink(alvo, filepath.Join(dir, NomeManifesto)); err == nil {
		if _, err := LerOferta(dir); err == nil {
			t.Error("um link no lugar do manifesto tem que ser recusado")
		}
		// And the cleaner removes the link itself? No: it leaves anything that is not a regular file alone.
		Limpar(dir)
		if _, err := os.Lstat(filepath.Join(dir, NomeManifesto)); err != nil {
			t.Error("a limpeza não pode mexer em algo que não é arquivo comum")
		}
		if b, _ := os.ReadFile(alvo); string(b) != "segredo" {
			t.Error("a limpeza chegou ao alvo do link")
		}
	}
}

func TestAbrirArquivoPreparadoRecusaMaiorQueOManifesto(t *testing.T) {
	r := novaRelease(t, "0.6.0")
	dir := t.TempDir()
	_ = os.WriteFile(filepath.Join(dir, NomeArquivo), append(r.arquivo, 'x'), 0o600)
	if f, err := AbrirArquivoPreparado(dir, r.manifesto); err == nil {
		f.Close()
		t.Fatal("um arquivo maior que o manifesto anuncia tem que ser recusado antes de ser lido")
	}
}

func TestResultadoSoAceitaCamposDaListaFechada(t *testing.T) {
	bom := Resultado{"0.5.0", "0.6.0", "revertida", "nao_subiu_a_tempo"}
	dir := t.TempDir()
	if err := GravarResultado(dir, bom); err != nil {
		t.Fatal(err)
	}
	if r, ok := LerResultado(dir); !ok || r != bom {
		t.Fatalf("%+v %v", r, ok)
	}
	ApagarResultado(dir)
	if _, ok := LerResultado(dir); ok {
		t.Fatal("o resultado devia ter sido apagado")
	}
	for _, ruim := range []Resultado{
		{"0.5.0", "0.6.0", "talvez", "ok"},
		{"0.5.0", "0.6.0", "aplicada", `C:\Windows\x`},
		{"abc", "0.6.0", "aplicada", "ok"},
		{"0.5.0", "0.6.0-rc", "aplicada", "ok"},
	} {
		if err := GravarResultado(dir, ruim); err == nil {
			t.Errorf("gravou um resultado inválido: %+v", ruim)
		}
	}
	// A file written by someone else with an unknown key or a bad value is ignored by the reader.
	_ = os.WriteFile(filepath.Join(dir, NomeResultado), []byte(`{"versaoOrigem":"0.5.0","versaoAlvo":"0.6.0","resultado":"aplicada","motivo":"ok","extra":1}`), 0o600)
	if _, ok := LerResultado(dir); ok {
		t.Error("chave desconhecida no resultado tem que ser ignorada")
	}
	_ = os.WriteFile(filepath.Join(dir, NomeResultado), []byte(`{"versaoOrigem":"0.5.0","versaoAlvo":"0.6.0","resultado":"aplicada","motivo":"qualquer coisa"}`), 0o600)
	if _, ok := LerResultado(dir); ok {
		t.Error("motivo fora da lista tem que ser ignorado")
	}
}
