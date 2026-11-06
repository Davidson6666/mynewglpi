package versao

import (
	"runtime"
	"testing"
)

// The legacy agent says which build it is (64 or 32 bits): the server offers it only the update of that build.
func TestAPlataformaDoAgenteLegadoDependeDoTamanhoDaPalavra(t *testing.T) {
	esperada := map[string]string{"amd64": "windows-legado-amd64", "386": "windows-legado-386"}[runtime.GOARCH]
	if esperada == "" {
		t.Skipf("arquitetura %s não é uma plataforma do agente legado", runtime.GOARCH)
	}
	if Plataforma() != esperada {
		t.Errorf("Plataforma() = %q, esperava %q", Plataforma(), esperada)
	}
}

func TestOProgramaLegadoNuncaSeDizPlataformaComum(t *testing.T) {
	if Plataforma() == "windows-amd64" {
		t.Error("o agente legado nunca pode se apresentar como a plataforma do agente comum")
	}
}
