package servico

import (
	"strings"
	"testing"
)

// The SID of the well-known TrustedInstaller service, as `sc showsid TrustedInstaller` prints it.
// If our computation matches it, it is the algorithm Windows uses.
func TestSIDDoServicoBateComOVetorConhecido(t *testing.T) {
	const esperado = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"
	if got := SIDDoServico("TrustedInstaller"); got != esperado {
		t.Fatalf("SID = %s, esperado %s", got, esperado)
	}
	// Windows upper-cases the name first.
	if SIDDoServico("trustedinstaller") != esperado {
		t.Error("o nome deve ser convertido para maiúsculas antes do cálculo")
	}
}

func TestSIDDoNossoServicoTemOFormatoDeContaVirtual(t *testing.T) {
	sid := SIDDoServico(Nome)
	partes := strings.Split(sid, "-")
	if !strings.HasPrefix(sid, "S-1-5-80-") || len(partes) != 9 {
		t.Fatalf("formato: %s", sid)
	}
	if Conta != `NT SERVICE\CybertecAgente` {
		t.Errorf("a conta do serviço mudou: %s", Conta)
	}
}

func TestPermissoesDaPastaDeDadosNaoDaoAcessoAUsuariosComuns(t *testing.T) {
	sddl := SDDLDados(SIDDoServico(Nome))
	for _, proibido := range []string{";BU)", ";WD)", ";AU)", ";IU)", ";LS)", ";NS)", ";S-1-5-32-545)"} {
		if strings.Contains(sddl, proibido) {
			t.Errorf("a pasta de dados dá acesso a %s: %s", proibido, sddl)
		}
	}
	if !strings.HasPrefix(sddl, "D:P") {
		t.Errorf("a permissão deve ser protegida (sem herança): %s", sddl)
	}
	for _, esperado := range []string{";SY)", ";BA)", SIDDoServico(Nome) + ")"} {
		if !strings.Contains(sddl, esperado) {
			t.Errorf("falta %s em %s", esperado, sddl)
		}
	}
}

func TestPermissoesDoAtalhoDeixamOServicoGravarSoNeleEUsuariosSoLerem(t *testing.T) {
	sid := SIDDoServico(Nome)
	sddl := SDDLAtalho(sid)
	if !strings.HasPrefix(sddl, "D:P") {
		t.Errorf("a permissão deve ser protegida (sem herança): %s", sddl)
	}
	// The service needs read AND write on this file (its restricted token checks its own SID); not full control, not the owner.
	if !strings.Contains(sddl, "(A;;GRGW;;;"+sid+")") || strings.Contains(sddl, "FA;;;"+sid) {
		t.Errorf("o serviço deve ter leitura e gravação, não controle total: %s", sddl)
	}
	// Everybody opens the shortcut (read, execute); nobody but SYSTEM, the Administrators and the service can change it.
	if !strings.Contains(sddl, "(A;;GRGX;;;BU)") {
		t.Errorf("os usuários devem poder abrir o atalho: %s", sddl)
	}
	for _, proibido := range []string{"GW;;;BU", "FA;;;BU", "GA;;;BU", ";WD)", ";AU)", ";IU)", "OICI"} {
		if strings.Contains(sddl, proibido) {
			t.Errorf("permissão demais no atalho (%s): %s", proibido, sddl)
		}
	}
}

func TestPermissoesDoProgramaSoDeixamAdministradoresGravar(t *testing.T) {
	// Users get read and execute (GRGX) only; nobody but SYSTEM and the Administrators has write.
	if !strings.Contains(SDDLPrograma, "(A;OICI;GRGX;;;BU)") {
		t.Errorf("Users deve ter só leitura e execução: %s", SDDLPrograma)
	}
	if strings.Contains(SDDLPrograma, "FA;;;BU") || strings.Contains(SDDLPrograma, "GA;;;BU") || strings.Contains(SDDLPrograma, ";WD)") {
		t.Errorf("permissão demais no programa: %s", SDDLPrograma)
	}
	if strings.Contains(SDDLPrograma, SIDDoServico(Nome)) {
		t.Error("o serviço não pode ter permissão de escrita no próprio programa")
	}
}
