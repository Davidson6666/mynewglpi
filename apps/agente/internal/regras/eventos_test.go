package regras

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"

	"cybertec/agente/internal/eventos"
)

// The events of the diagnosis (David, 2026-11-15): the agent sends only a fixed code and a moment. These rules keep that so.

// A code the agent may send must be on the list of the server (packages/shared/src/diagnostico.ts), or the server refuses the whole batch.
func TestOsCodigosDoAgenteSaoOsMesmosDoServidor(t *testing.T) {
	bruto, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "packages", "shared", "src", "diagnostico.ts"))
	if err != nil {
		t.Skip("o pacote compartilhado não está ao lado (teste roda só no repositório inteiro)")
	}
	m := regexp.MustCompile(`(?s)CODIGOS_ENVIADOS_PELO_AGENTE\s*=\s*\[(.*?)\]`).FindSubmatch(bruto)
	if m == nil {
		t.Fatal("não achei CODIGOS_ENVIADOS_PELO_AGENTE em diagnostico.ts")
	}
	var doServidor []string
	for _, c := range regexp.MustCompile(`'([A-Z_]+)'`).FindAllSubmatch(m[1], -1) {
		doServidor = append(doServidor, string(c[1]))
	}
	doAgente := append([]string(nil), eventos.CodigosDoAgente...)
	sort.Strings(doServidor)
	sort.Strings(doAgente)
	if strings.Join(doServidor, ",") != strings.Join(doAgente, ",") {
		t.Fatalf("as listas de códigos diferem:\nservidor: %v\nagente:   %v", doServidor, doAgente)
	}
}

// The package of the events never reads the machine, runs a program or opens the network: it only holds codes in a file.
func TestOPacoteDeEventosNaoLeAMaquinaNemFalaComARede(t *testing.T) {
	proibidos := []string{"os/exec", "net", "net/http", "syscall", "golang.org/x/sys/windows", "cybertec/agente/internal/coleta_windows"}
	for _, a := range codigoDeProducao(t) {
		if !strings.HasPrefix(a.caminho, "internal/eventos/") {
			continue
		}
		for _, imp := range importacoes(a) {
			for _, p := range proibidos {
				if imp == p {
					t.Errorf("%s importa %s", a.caminho, imp)
				}
			}
		}
	}
}
