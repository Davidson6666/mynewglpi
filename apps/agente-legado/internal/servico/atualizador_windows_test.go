//go:build windows

package servico

import (
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

// Who may touch the updater service: SYSTEM and the Administrators, and the AGENT service only to start it and ask its state.
func TestSDDLDoAtualizadorDaAoAgenteSoOIniciar(t *testing.T) {
	sid := SIDDoServico(Nome)
	sddl := SDDLAtualizador(sid)
	if _, err := windows.SecurityDescriptorFromString(sddl); err != nil {
		t.Fatalf("SDDL inválido: %v", err)
	}
	partes := strings.Split(strings.TrimPrefix(sddl, "D:"), "(")
	var doAgente string
	for _, p := range partes {
		if strings.HasSuffix(strings.TrimSuffix(p, ")"), sid) {
			doAgente = strings.TrimSuffix(p, ")")
		}
	}
	if doAgente == "" {
		t.Fatalf("o agente não está no SDDL: %s", sddl)
	}
	direitos := strings.Split(doAgente, ";")[2]
	// RP = start, LC = query status, RC = read the permissions. No stop (WP), no change (WD, WO, DC, SD), no delete.
	if direitos != "RPLCRC" {
		t.Errorf("direitos do agente sobre o atualizador: %q, esperado RPLCRC", direitos)
	}
	for _, perigoso := range []string{";;;WD)", ";;;BU)", ";;;AU)", ";;;IU)", ";;;NU)", ";;;LS)", ";;;NS)", ";;;LG)"} {
		if strings.Contains(sddl, perigoso) {
			t.Errorf("o SDDL dá acesso a um grupo amplo: %s", perigoso)
		}
	}
	if !strings.Contains(sddl, ";;;SY)") || !strings.Contains(sddl, ";;;BA)") {
		t.Errorf("faltam SYSTEM e Administradores: %s", sddl)
	}
}

func TestONomeDoAtualizadorNaoEOMesmoDoAgente(t *testing.T) {
	if NomeAtualizador == Nome || NomeAtualizador == "" {
		t.Fatalf("%q", NomeAtualizador)
	}
	if SIDDoServico(NomeAtualizador) == SIDDoServico(Nome) {
		t.Fatal("os dois serviços não podem ter o mesmo SID")
	}
}
