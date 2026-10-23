//go:build windows

package servico

import (
	"os"
	"strings"
	"testing"
)

// The removal erases the token BEFORE it tries to remove the data folder and the program (the running program
// cannot always delete itself), and it stops with an error if the token stays. A source check, like the ones
// in internal/regras: installing needs an administrator, so the real removal is only run in the VM.
func TestRemoverApagaOTokenAntesDeMexerNaPastaENoPrograma(t *testing.T) {
	bruto, err := os.ReadFile("servico_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(bruto)
	i := strings.Index(src, "func Remover()")
	if i < 0 {
		t.Fatal("Remover não encontrado")
	}
	corpo := src[i:]
	if fim := strings.Index(corpo, "\nfunc pararEEsperar"); fim > 0 {
		corpo = corpo[:fim]
	}
	segredos := strings.Index(corpo, "ApagarSegredosLocais(")
	pasta := strings.Index(corpo, "os.RemoveAll(pasta)")
	if segredos < 0 || pasta < 0 || segredos > pasta {
		t.Fatalf("Remover deve apagar os segredos antes de apagar a pasta (segredos=%d, pasta=%d)", segredos, pasta)
	}
	depois := corpo[segredos:pasta]
	if !strings.Contains(depois, "return r, fmt.Errorf(") {
		t.Error("se o token não puder ser apagado, Remover deve parar com erro")
	}
}
