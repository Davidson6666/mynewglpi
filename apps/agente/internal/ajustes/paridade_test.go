package ajustes

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// The ids of the Go catalog and of packages/shared/src/ajustes.ts (AJUSTES_FASE_1 then AJUSTES_FASE_2) are the same, in the same order (the
// database table ajustes_catalogo is compared with the TypeScript list by the API tests).
func TestOsIDsSaoOsMesmosDoServidor(t *testing.T) {
	bruto, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "packages", "shared", "src", "ajustes.ts"))
	if err != nil {
		t.Fatal(err)
	}
	var ts []string
	for _, nome := range []string{"AJUSTES_FASE_1", "AJUSTES_FASE_2", "AJUSTES_FASE_3", "AJUSTES_FASE_3B"} {
		bloco := regexp.MustCompile(`(?s)export const ` + nome + ` = \[(.*?)\] as const`).FindStringSubmatch(string(bruto))
		if bloco == nil {
			t.Fatalf("não achei %s", nome)
		}
		for _, m := range regexp.MustCompile(`'([a-z0-9_]+)'`).FindAllStringSubmatch(bloco[1], -1) {
			ts = append(ts, m[1])
		}
	}
	if strings.Join(ts, ",") != strings.Join(IDs(), ",") {
		t.Fatalf("TypeScript: %v\nGo:         %v", ts, IDs())
	}
}
