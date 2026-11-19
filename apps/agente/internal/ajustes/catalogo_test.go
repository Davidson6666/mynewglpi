package ajustes

import (
	"regexp"
	"strings"
	"testing"
)

func TestCatalogoDaFase1TemOsOitoIDs(t *testing.T) {
	quer := []string{"atividades_desligar", "hibernacao_desligar", "localizacao_desligar", "sugestoes_loja_reduzir",
		"entrega_p2p_desligar", "wpbt_desligar", "metadados_dispositivo_rede_bloquear", "indexacao_desligar"}
	got := IDs()
	if strings.Join(got, ",") != strings.Join(quer, ",") {
		t.Fatalf("ids:\n%v\nqueria:\n%v", got, quer)
	}
	for _, id := range quer {
		if !Existe(id) {
			t.Fatalf("%s deveria existir", id)
		}
	}
	if Existe("bitlocker_desligar") || Existe("") {
		t.Fatal("id fora do catálogo")
	}
}

func TestCadaAjusteTemPadraoParaDesfazer(t *testing.T) {
	for _, a := range Catalogo {
		if len(a.Operacoes) == 0 {
			t.Fatalf("%s sem operações", a.ID)
		}
		for _, op := range a.Operacoes {
			switch op.Tipo {
			case OpRegistro:
				if !op.PadraoRemover && op.Padrao.Tipo == 0 {
					t.Errorf("%s/%s sem padrão", a.ID, op.Nome)
				}
				if op.Aplicar.Tipo == 0 {
					t.Errorf("%s/%s sem valor a aplicar", a.ID, op.Nome)
				}
			case OpServico:
				if op.InicioPadrao == "" || op.InicioAplicar == "" {
					t.Errorf("%s/%s sem início", a.ID, op.Nome)
				}
			case OpHibernacao:
			default:
				t.Errorf("%s: operação desconhecida", a.ID)
			}
		}
	}
}

func TestSoChavesPermitidasDoHKLM(t *testing.T) {
	for _, a := range Catalogo {
		for _, op := range a.Operacoes {
			if op.Tipo != OpRegistro {
				continue
			}
			ok := false
			for _, p := range ChavesPermitidas() {
				if strings.HasPrefix(op.Chave, p) {
					ok = true
				}
			}
			if !ok || strings.Contains(op.Chave, "..") || strings.HasPrefix(op.Chave, `\`) {
				t.Errorf("%s: chave fora da lista: %s", a.ID, op.Chave)
			}
		}
	}
}

func TestNenhumAjusteMexeEmServicoProtegido(t *testing.T) {
	protegidos := []string{"rpcss", "windefend", "mpssvc", "wuauserv", "bfe", "eventlog", "winlogon", "lsass", "cryptsvc", "wscsvc"}
	for _, a := range Catalogo {
		for _, op := range a.Operacoes {
			if op.Tipo != OpServico {
				continue
			}
			n := strings.ToLower(op.Nome)
			if strings.HasPrefix(n, "cybertec") || strings.HasPrefix(n, "anydesk") {
				t.Errorf("%s mexe em %s", a.ID, op.Nome)
			}
			for _, p := range protegidos {
				if n == p {
					t.Errorf("%s mexe em %s", a.ID, op.Nome)
				}
			}
		}
	}
}

func TestIDsSaoFormatoSeguro(t *testing.T) {
	f := regexp.MustCompile(`^[a-z0-9_]{1,60}$`)
	visto := map[string]bool{}
	for _, id := range IDs() {
		if !f.MatchString(id) || visto[id] {
			t.Errorf("id ruim ou repetido: %q", id)
		}
		visto[id] = true
	}
}

// The values of phase 1, one by one, so that a wrong swap fails here (docs/superpowers/plans/2026-11-19-ajustes-do-windows-fase-1.md, Task 2).
func TestOsValoresDaFase1(t *testing.T) {
	type reg struct {
		chave, nome string
		aplicar     Valor
		remover     bool
		padrao      Valor
	}
	const sys = `SOFTWARE\Policies\Microsoft\Windows\System`
	quer := map[string][]reg{
		"atividades_desligar": {
			{sys, "EnableActivityFeed", dword(0), true, Valor{}},
			{sys, "PublishUserActivities", dword(0), true, Valor{}},
			{sys, "UploadUserActivities", dword(0), true, Valor{}},
		},
		// HibernateEnabled is NOT written: the hibernation operation (the Windows power function) sets it, in Control\Power (the reference
		// wrote it in Session Manager\Power, which Windows does not read for this).
		"hibernacao_desligar": {
			{`SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\FlyoutMenuSettings`, "ShowHibernateOption", dword(0), false, dword(1)},
		},
		"localizacao_desligar": {
			{`SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\location`, "Value",
				Valor{Tipo: ValorTexto, Texto: "Deny"}, false, Valor{Tipo: ValorTexto, Texto: "Allow"}},
			{`SOFTWARE\Microsoft\Windows NT\CurrentVersion\Sensor\Overrides\{BFA794E4-F964-4FDB-90F6-51056BFE4B44}`, "SensorPermissionState", dword(0), false, dword(1)},
			{`SYSTEM\Maps`, "AutoUpdateEnabled", dword(0), false, dword(1)},
		},
		"sugestoes_loja_reduzir": {
			{`SOFTWARE\Policies\Microsoft\Windows\CloudContent`, "DisableWindowsConsumerFeatures", dword(1), true, Valor{}},
		},
		"entrega_p2p_desligar": {
			{`SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization`, "DODownloadMode", dword(0), true, Valor{}},
		},
		"wpbt_desligar": {
			{`SYSTEM\CurrentControlSet\Control\Session Manager`, "DisableWpbtExecution", dword(1), true, Valor{}},
		},
		"metadados_dispositivo_rede_bloquear": {
			{`SOFTWARE\Policies\Microsoft\Windows\Device Metadata`, "PreventDeviceMetadataFromNetwork", dword(1), true, Valor{}},
		},
		"indexacao_desligar": {},
	}
	servicos := map[string][3]string{
		"localizacao_desligar": {"lfsvc", string(InicioDesabilitado), string(InicioManual)},
		"indexacao_desligar":   {"WSearch", string(InicioDesabilitado), string(InicioAutomatico)},
	}
	for _, a := range Catalogo {
		var regs []reg
		var svc [3]string
		hib := false
		for _, op := range a.Operacoes {
			switch op.Tipo {
			case OpRegistro:
				regs = append(regs, reg{op.Chave, op.Nome, op.Aplicar, op.PadraoRemover, op.Padrao})
			case OpServico:
				svc = [3]string{op.Nome, string(op.InicioAplicar), string(op.InicioPadrao)}
			case OpHibernacao:
				hib = !op.Hibernar
			}
		}
		q := quer[a.ID]
		if len(regs) != len(q) {
			t.Fatalf("%s: %d valores, queria %d", a.ID, len(regs), len(q))
		}
		for i := range q {
			if regs[i] != q[i] {
				t.Errorf("%s[%d]: %+v, queria %+v", a.ID, i, regs[i], q[i])
			}
		}
		if s, ok := servicos[a.ID]; ok && svc != s {
			t.Errorf("%s: serviço %v, queria %v", a.ID, svc, s)
		}
		if (a.ID == "hibernacao_desligar") != hib {
			t.Errorf("%s: hibernação errada", a.ID)
		}
		if (a.ID == "wpbt_desligar") != a.Reinicia {
			t.Errorf("%s: reinicia=%v", a.ID, a.Reinicia)
		}
	}
}
