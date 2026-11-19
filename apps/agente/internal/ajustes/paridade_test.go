package ajustes

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// The ids of the Go catalog and of packages/shared/src/ajustes.ts are the same, in the same order (the database table ajustes_catalogo is
// compared with the TypeScript list by the API tests).
func TestOsIDsSaoOsMesmosDoServidor(t *testing.T) {
	bruto, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "packages", "shared", "src", "ajustes.ts"))
	if err != nil {
		t.Fatal(err)
	}
	bloco := regexp.MustCompile(`(?s)export const AJUSTES_FASE_1 = \[(.*?)\] as const`).FindStringSubmatch(string(bruto))
	if bloco == nil {
		t.Fatal("não achei AJUSTES_FASE_1")
	}
	var ts []string
	for _, m := range regexp.MustCompile(`'([a-z0-9_]+)'`).FindAllStringSubmatch(bloco[1], -1) {
		ts = append(ts, m[1])
	}
	if strings.Join(ts, ",") != strings.Join(IDs(), ",") {
		t.Fatalf("TypeScript: %v\nGo:         %v", ts, IDs())
	}
}
