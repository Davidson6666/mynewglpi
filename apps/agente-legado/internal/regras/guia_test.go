package regras

import (
	"cybertec/agente-legado/internal/estado"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// The technician reads a code on the screen when an installation fails ("gravar_endereco-5") and looks it up in the guide. Every
// step code that the program can print has to be listed in docs/instalacao-agente-legado.md, and the guide cannot list a code the program
// does not have (a stale or invented code would only confuse).
func TestTodoCodigoDeFalhaDoInstaladorEstaNoGuiaDoTecnico(t *testing.T) {
	re := regexp.MustCompile(`falha\.De\("([a-z_]+)"`)
	usados := map[string]bool{
		// The two fallbacks of the guided flow (a failure that is not a named step) and the registration.
		"situacao": true, "instalar": true, "registro": true,
	}
	for _, a := range codigoDeProducao(t) {
		for _, m := range re.FindAllStringSubmatch(semComentarios(a), -1) {
			usados[m[1]] = true
		}
	}
	guia, err := os.ReadFile(filepath.Join(raiz, "..", "..", "docs", "instalacao-agente-legado.md"))
	if err != nil {
		t.Fatal(err)
	}
	// The codes of the guide are the first column of its table, written between backticks after the heading of the list.
	i := strings.Index(string(guia), "### Códigos que aparecem na tela")
	if i < 0 {
		t.Fatal("o guia não tem a lista \"Códigos que aparecem na tela\"")
	}
	trecho := string(guia)[i:]
	if j := strings.Index(trecho[5:], "\n#"); j >= 0 {
		trecho = trecho[:j+5]
	}
	listados := map[string]bool{}
	for _, m := range regexp.MustCompile("(?m)^\\| `([a-z_]+)(?:-N)?` \\|").FindAllStringSubmatch(trecho, -1) {
		listados[m[1]] = true
	}
	var faltam, sobram []string
	for c := range usados {
		if !listados[c] {
			faltam = append(faltam, c)
		}
	}
	for c := range listados {
		if !usados[c] {
			sobram = append(sobram, c)
		}
	}
	sort.Strings(faltam)
	sort.Strings(sobram)
	if len(faltam) > 0 {
		t.Errorf("códigos que o programa pode mostrar e o guia não lista: %v", faltam)
	}
	if len(sobram) > 0 {
		t.Errorf("códigos do guia que o programa não tem: %v", sobram)
	}
}

// The guide quotes the lines of `agente status`; they have to be the real ones (internal/estado prints them).
func TestOGuiaCitaAsFrasesReaisDoStatus(t *testing.T) {
	guia, err := os.ReadFile(filepath.Join(raiz, "..", "..", "docs", "instalacao-agente-legado.md"))
	if err != nil {
		t.Fatal(err)
	}
	for _, frase := range []string{estado.FraseFila, estado.FraseNaoEnviado, estado.FraseUltimoEnvio} {
		if !strings.Contains(string(guia), frase) {
			t.Errorf("o guia não cita a frase real do status: %q", frase)
		}
	}
}
