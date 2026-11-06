//go:build windows

package fila

import (
	"bytes"
	"os"
	"testing"
	"time"

	"cybertec/agente-legado/internal/segredo"
)

// With the real DPAPI (the vault of the service account) the queue survives a restart, and the key on disk is not
// the key in use. Which account may open it is proved in the VM (docs/etapa-5.md): the service account only.
func TestFilaComODPAPIDeVerdadeSobreviveAoReinicio(t *testing.T) {
	a := novoAmbiente(t)
	agora := func() time.Time { return a.agora }
	f, problema, err := Abrir(a.caminho, a.chave, segredo.DPAPI{}, agora)
	if err != nil || problema != "" {
		t.Fatalf("abrir: %v %q", err, problema)
	}
	if _, err := f.Enfileirar(item(1, 100, t0)); err != nil {
		t.Fatal(err)
	}
	protegida, _ := os.ReadFile(a.chave)
	if bytes.Contains(protegida, f.chave) {
		t.Fatal("a chave está em claro no arquivo")
	}
	g, problema, err := Abrir(a.caminho, a.chave, segredo.DPAPI{}, agora)
	if err != nil || problema != "" || g.Tamanho() != 1 {
		t.Fatalf("reabrir: %v %q tamanho=%d", err, problema, g.Tamanho())
	}
	if p, _ := g.Primeiro(); p.Hash != "h1" {
		t.Fatalf("primeiro: %+v", p)
	}
}
