//go:build windows

package servico

import (
	"encoding/json"
	"testing"
	"time"
)

// The executor's reading on this machine, run as whoever runs the tests (not elevated): the disk failure prediction and the NVMe
// log may need LocalSystem and are only logged here; they are proven on a real installation.
func TestLeituraRealDaSaudePeloExecutor(t *testing.T) {
	inicio := time.Now()
	sp := lerSaudeDaMaquina()
	bruto, _ := json.Marshal(sp)
	t.Logf("leitura (%v): %s", time.Since(inicio).Round(time.Millisecond), bruto)
	if time.Since(inicio) > 90*time.Second {
		t.Error("a leitura passou do tempo que o agente espera")
	}
	if len(sp.Discos) == 0 {
		t.Error("devia achar ao menos o disco interno (o modelo se lê sem privilégio)")
	}
	if sp.Falhas == nil {
		t.Error("as contagens de eventos devem ser lidas (o log System se lê como usuário)")
	}
	if sp.BitLocker == nil {
		t.Error("o estado do BitLocker do disco do Windows devia ser lido pela propriedade do shell")
	}
	if sp.Bateria == nil {
		t.Log("bateria não lida (sem privilégio ou sem bateria)")
	}
}

func TestArquivoDeSaudeIdaEVolta(t *testing.T) {
	dados := t.TempDir()
	if _, _, ok := LerSaudePrivilegiada(dados); ok {
		t.Fatal("sem arquivo, sem leitura")
	}
	gravarSaude(dados)
	sp, quando, ok := LerSaudePrivilegiada(dados)
	if !ok || sp == nil || time.Since(quando) > time.Minute {
		t.Fatalf("devia ler o que acabou de gravar: %v %v", ok, quando)
	}
}
