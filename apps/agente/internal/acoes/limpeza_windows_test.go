//go:build windows

package acoes

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// A junction (what a person or a program can make without any privilege) pointing to a folder outside: the cleanup never goes
// through it, even when everything behind it is old.
func TestLimparPastaNaoAtravessaJunction(t *testing.T) {
	raiz := t.TempDir()
	fora := t.TempDir()
	escrever(t, filepath.Join(fora, "importante.docx"), 400*time.Hour)
	juncao := filepath.Join(raiz, "juncao")
	if out, err := exec.Command("cmd", "/c", "mklink", "/J", juncao, fora).CombinedOutput(); err != nil {
		t.Fatalf("mklink /J: %v %s", err, out)
	}
	escrever(t, filepath.Join(raiz, "velho.tmp"), 48*time.Hour)
	arquivos, _ := LimparPasta(raiz, time.Now().Add(-24*time.Hour))
	if arquivos != 1 {
		t.Errorf("removidos: %d (esperava só o velho.tmp)", arquivos)
	}
	if _, err := os.Stat(filepath.Join(fora, "importante.docx")); err != nil {
		t.Fatal("um arquivo FORA da pasta foi apagado através de uma junction")
	}
	if _, err := os.Lstat(juncao); err != nil {
		t.Error("a junction em si não devia ter sido removida")
	}
}
