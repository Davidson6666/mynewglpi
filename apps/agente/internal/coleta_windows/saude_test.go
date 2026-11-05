//go:build windows

package coleta_windows

import (
	"encoding/json"
	"testing"
	"time"
)

// The collector's half of the health on this machine (a notebook with Windows 11, UEFI and TPM 2.0). It runs as whoever runs the
// tests; the restricted service account is proven on a real installation.
func TestSaudeRealDoColetor(t *testing.T) {
	w := Novo("0.19.0-teste", time.Now())
	inv, problemas := w.Coletar()
	t.Logf("problemas: %v", problemas)
	s := inv.Saude
	if s == nil || s.Uso == nil || s.Windows == nil || s.Win11 == nil {
		t.Fatalf("a metade do coletor devia vir inteira: %+v", s)
	}
	bruto, _ := json.Marshal(s)
	t.Logf("saúde (coletor): %s", bruto)
	if s.Uso.DiasLigado == nil || *s.Uso.DiasLigado < 0 {
		t.Error("dias ligado não lido")
	}
	if s.Uso.MemoriaUsoPercent == nil || *s.Uso.MemoriaUsoPercent <= 0 || *s.Uso.MemoriaUsoPercent > 100 {
		t.Errorf("memória em uso: %v", s.Uso.MemoriaUsoPercent)
	}
	if s.Uso.Inicializacao == nil {
		t.Error("a lista de inicialização tem que ser uma lista (vazia ou não)")
	}
	if s.Win11.Uefi == nil || !*s.Win11.Uefi {
		t.Errorf("esta máquina é UEFI: %v", s.Win11.Uefi)
	}
	if s.Win11.Tpm2 == nil || !*s.Win11.Tpm2 {
		t.Errorf("esta máquina tem TPM 2.0: %v", s.Win11.Tpm2)
	}
	if s.Win11.SecureBoot == nil {
		t.Error("Secure Boot não lido")
	}
	if s.Windows.Ativado == nil || s.Windows.FirewallLigado == nil || s.Windows.ReinicioPendente == nil {
		t.Errorf("estado do Windows incompleto: %+v", s.Windows)
	}
	// The executor's half never comes from the collector.
	if s.Discos != nil || s.Falhas != nil || s.Bateria != nil || s.Windows.UltimaAtualizacao != nil || s.Windows.BitLocker != nil {
		t.Error("o coletor não lê discos, eventos, bateria, atualização nem BitLocker")
	}
}
