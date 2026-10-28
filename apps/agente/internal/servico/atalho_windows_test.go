//go:build windows

package servico

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The permission of the shortcut is applied to a real file (the owner may always change the permissions of its own file, so this needs
// no administrator) and read back: the service's SID is there, Everyone and Authenticated Users are not.
func TestAplicarPermissaoDoAtalhoEmArquivoReal(t *testing.T) {
	caminho := filepath.Join(t.TempDir(), "Abrir chamado Cybertec.url")
	if err := os.WriteFile(caminho, []byte("[InternetShortcut]\r\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	sid := SIDDoServico(Nome)
	if err := aplicarDACL(caminho, SDDLAtalho(sid)); err != nil {
		t.Fatalf("aplicar: %v", err)
	}
	got, err := DACLDe(caminho)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got, sid) {
		t.Errorf("o SID do serviço devia estar na permissão do atalho: %s", got)
	}
	if !strings.HasPrefix(got, "D:P") {
		t.Errorf("a permissão devia ser protegida (sem herança): %s", got)
	}
	for _, proibido := range []string{";WD)", ";AU)", ";IU)"} {
		if strings.Contains(got, proibido) {
			t.Errorf("acesso demais (%s): %s", proibido, got)
		}
	}
}
