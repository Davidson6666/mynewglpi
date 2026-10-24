//go:build windows

package coleta_windows

import (
	"errors"
	"fmt"
	"testing"

	"golang.org/x/sys/windows"
)

// The code that goes to the log carries the Windows error NUMBER and nothing else (never a name, never who is logged in).
func TestNumeroDoErroDaSessaoEOSoONumero(t *testing.T) {
	if got := numeroDoErro(windows.ERROR_ACCESS_DENIED); got != "5" {
		t.Errorf("acesso negado = %q", got)
	}
	if got := numeroDoErro(fmt.Errorf("embrulhado: %w", windows.ERROR_ACCESS_DENIED)); got != "5" {
		t.Errorf("embrulhado = %q", got)
	}
	if got := numeroDoErro(errors.New("sem número")); got != "x" {
		t.Errorf("sem número = %q", got)
	}
}

// Nobody logged in and "Windows refused" are different things: only the second one carries a problem code. On a machine with a
// session (like this one while the tests run) the call works as the user of the session.
func TestUsuarioDaSessaoSoDaCodigoQuandoOWindowsRecusa(t *testing.T) {
	nome, problema := usuarioDaSessao()
	if nome != nil && problema != "" {
		t.Errorf("com nome lido não pode haver código de problema: %q", problema)
	}
	if problema != "" {
		// A refusal is acceptable only in this exact shape: a fixed prefix and the error number.
		ok := false
		for _, prefixo := range []string{"usuario_sessoes_nao_lidas_", "usuario_nome_nao_lido_"} {
			if len(problema) > len(prefixo) && problema[:len(prefixo)] == prefixo {
				ok = true
			}
		}
		if !ok {
			t.Errorf("código de problema fora do formato: %q", problema)
		}
	}
}
