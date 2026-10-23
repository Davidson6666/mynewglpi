package servico

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cybertec/agente/internal/config"
)

func criar(t *testing.T, caminho, conteudo string) {
	t.Helper()
	if err := os.WriteFile(caminho, []byte(conteudo), 0o600); err != nil {
		t.Fatal(err)
	}
}

func existe(caminho string) bool {
	_, err := os.Stat(caminho)
	return err == nil
}

func TestApagarSegredosLocaisApagaOTokenEOQueGuardaCopiaDele(t *testing.T) {
	pasta := t.TempDir()
	c := config.NovosCaminhos(pasta)
	criar(t, c.Token, "blob-protegido")
	criar(t, c.Token+".tmp", "meia-gravacao-do-token")
	criar(t, c.Estado, "{}")
	criar(t, c.Config, `{"servidor":"https://exemplo.invalid"}`)
	criar(t, c.Log, "log")

	if err := ApagarSegredosLocais(pasta); err != nil {
		t.Fatalf("apagar: %v", err)
	}
	for _, f := range []string{c.Token, c.Token + ".tmp", c.Estado} {
		if existe(f) {
			t.Errorf("%s continua no disco", f)
		}
	}
	// Only the secrets go here: the rest of the folder is removed by the caller afterwards.
	for _, f := range []string{c.Config, c.Log} {
		if !existe(f) {
			t.Errorf("%s não devia ser apagado por esta função", f)
		}
	}
}

func TestApagarSegredosLocaisSemNadaParaApagarNaoDaErro(t *testing.T) {
	if err := ApagarSegredosLocais(t.TempDir()); err != nil {
		t.Fatalf("pasta vazia: %v", err)
	}
	if err := ApagarSegredosLocais(filepath.Join(t.TempDir(), "nao-existe")); err != nil {
		t.Fatalf("pasta inexistente: %v", err)
	}
}

// If the token cannot be erased the function says so: a removal must never report success with a token on the disk.
func TestApagarSegredosLocaisFalhaAltoSeOTokenNaoSai(t *testing.T) {
	pasta := t.TempDir()
	c := config.NovosCaminhos(pasta)
	// A non-empty folder where the token file should be: os.Remove refuses it.
	if err := os.Mkdir(c.Token, 0o700); err != nil {
		t.Fatal(err)
	}
	criar(t, filepath.Join(c.Token, "preso"), "x")
	err := ApagarSegredosLocais(pasta)
	if err == nil {
		t.Fatal("o token continua no disco e a função não reclamou")
	}
	if !strings.Contains(err.Error(), "token") {
		t.Errorf("a mensagem deveria falar do token: %v", err)
	}
}
