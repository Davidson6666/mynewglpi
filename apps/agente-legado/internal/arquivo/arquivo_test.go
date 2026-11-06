package arquivo

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRegravarNoLugarTrocaOTextoECortaOQueSobra(t *testing.T) {
	caminho := filepath.Join(t.TempDir(), "atalho.url")
	if err := os.WriteFile(caminho, []byte("um texto bem comprido que vai ficar curto"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := RegravarNoLugar(caminho, []byte("curto")); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(caminho); string(b) != "curto" {
		t.Errorf("conteúdo: %q", b)
	}
	if err := RegravarNoLugar(caminho, []byte("agora um texto maior que o anterior")); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(caminho); string(b) != "agora um texto maior que o anterior" {
		t.Errorf("conteúdo: %q", b)
	}
}

func TestRegravarNoLugarNaoCriaArquivoNemUsaTemporario(t *testing.T) {
	pasta := t.TempDir()
	caminho := filepath.Join(pasta, "nao-existe.url")
	if err := RegravarNoLugar(caminho, []byte("x")); err == nil {
		t.Error("arquivo que não existe devia dar erro, não ser criado")
	}
	if itens, _ := os.ReadDir(pasta); len(itens) != 0 {
		t.Errorf("a pasta devia continuar vazia: %v", itens)
	}
}
