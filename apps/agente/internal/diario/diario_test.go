package diario

import (
	"bytes"
	"strings"
	"testing"
)

func TestOGanchoRecebeOEventoEOsParesDepoisDeEscrever(t *testing.T) {
	var buf bytes.Buffer
	d := Novo(&buf)
	var codigo string
	var pares []string
	d.Gancho = func(c string, p []string) {
		codigo, pares = c, p
		if !strings.Contains(buf.String(), "batimento_falhou") {
			t.Error("o gancho roda depois da linha escrita")
		}
	}
	d.Evento("batimento_falhou", "tipo", "rede")
	if codigo != "batimento_falhou" || len(pares) != 2 || pares[0] != "tipo" || pares[1] != "rede" {
		t.Fatalf("gancho: %q %v", codigo, pares)
	}
}

func TestSemGanchoOLogContinuaIgual(t *testing.T) {
	var buf bytes.Buffer
	d := Novo(&buf)
	d.Segredo("segredo-muito-secreto")
	d.Evento("teste", "valor", "segredo-muito-secreto")
	if strings.Contains(buf.String(), "segredo-muito-secreto") || !strings.Contains(buf.String(), "[segredo]") {
		t.Fatalf("o segredo devia sumir do log: %q", buf.String())
	}
}
