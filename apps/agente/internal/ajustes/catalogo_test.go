package ajustes

import (
	"regexp"
	"strings"
	"testing"
)

func TestCatalogoComecaPelosOitoDaFase1(t *testing.T) {
	quer := []string{"atividades_desligar", "hibernacao_desligar", "localizacao_desligar", "sugestoes_loja_reduzir",
		"entrega_p2p_desligar", "wpbt_desligar", "metadados_dispositivo_rede_bloquear", "indexacao_desligar"}
	got := IDs()
	if len(got) < len(quer) {
		t.Fatalf("faltam ajustes da fase 1: %v", got)
	}
	got = got[:len(quer)]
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
			case OpRegistro, OpRegistroUsuario:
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
	for _, a := range Catalogo[:len(quer)] { // the eight of phase 1; phase 2 has its own test below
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

// Phase 2 (2026-11-21): the ids, in the order of the screen. The same list is in packages/shared/src/ajustes.ts (AJUSTES_FASE_2).
func TestCatalogoDaFase2(t *testing.T) {
	quer := []string{"telemetria_desligar", "widgets_remover", "bsod_detalhado", "logon_detalhado", "logon_desfoque", "tela_bloqueio_pular",
		"caminhos_longos", "apps_segundo_plano_desligar", "tema_escuro", "extensoes_mostrar", "ocultos_mostrar", "barra_alinhamento",
		"barra_busca", "barra_exibicao_tarefas", "bing_busca", "encerrar_tarefa_barra", "teclas_aderencia", "mouse_aceleracao", "barras_rolagem"}
	got := IDs()[8:]
	if strings.Join(got, ",") != strings.Join(quer, ",") {
		t.Fatalf("ids da fase 2: %v, queria: %v", got, quer)
	}
}

func TestSoChavesPermitidasDoUsuario(t *testing.T) {
	achou := 0
	for _, a := range Catalogo {
		for _, op := range a.Operacoes {
			if op.Tipo != OpRegistroUsuario {
				continue
			}
			achou++
			if !ChaveDoUsuarioPermitida(op.Chave) {
				t.Errorf("%s grava em %q, fora da lista de chaves do usuário", a.ID, op.Chave)
			}
			if op.Aplicar.Tipo != ValorDWord && op.Aplicar.Tipo != ValorTexto {
				t.Errorf("%s/%s: tipo de valor", a.ID, op.Nome)
			}
		}
	}
	if achou < 10 {
		t.Fatalf("a fase 2 tem ajustes de usuário (achei %d operações)", achou)
	}
	for _, ruim := range []string{``, `..\Software`, `\Software`, `Software\Microsoft\Windows\CurrentVersion\Run`, `Software\Microsoft\Windows\CurrentVersion\Explorer\AdvancedX`,
		`Software\Microsoft\Windows\CurrentVersion\Search\..\Run`, `Control Panel\Desktop`} {
		if ChaveDoUsuarioPermitida(ruim) {
			t.Errorf("%q não pode ser permitida", ruim)
		}
	}
	for _, boa := range []string{`Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced`, `Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced\TaskbarDeveloperSettings`} {
		if !ChaveDoUsuarioPermitida(boa) {
			t.Errorf("%q deveria ser permitida", boa)
		}
	}
}

// Every value below was checked against the documentation of Microsoft (policy CSPs, registry references); where the reference tool
// differs, Microsoft wins (noted in catalogo.go).
func TestOsValoresDaFase2(t *testing.T) {
	achar := func(id, nome string) Operacao {
		for _, a := range Catalogo {
			if a.ID != id {
				continue
			}
			for _, op := range a.Operacoes {
				if op.Nome == nome {
					return op
				}
			}
		}
		t.Fatalf("%s/%s não existe", id, nome)
		return Operacao{}
	}
	casos := []struct {
		id, nome string
		tipo     TipoOp
		aplicar  Valor
	}{
		{"telemetria_desligar", "AllowTelemetry", OpRegistro, dw(0)},
		{"telemetria_desligar", "DoNotShowFeedbackNotifications", OpRegistro, dw(1)},
		{"telemetria_desligar", "Disabled", OpRegistro, dw(1)},
		{"widgets_remover", "AllowNewsAndInterests", OpRegistro, dw(0)},
		{"bsod_detalhado", "DisplayParameters", OpRegistro, dw(1)},
		{"logon_detalhado", "VerboseStatus", OpRegistro, dw(1)},
		{"logon_desfoque", "DisableAcrylicBackgroundOnLogon", OpRegistro, dw(1)},
		{"tela_bloqueio_pular", "NoLockScreen", OpRegistro, dw(1)},
		{"caminhos_longos", "LongPathsEnabled", OpRegistro, dw(1)},
		{"apps_segundo_plano_desligar", "LetAppsRunInBackground", OpRegistro, dw(2)},
		{"apps_segundo_plano_desligar", "GlobalUserDisabled", OpRegistroUsuario, dw(1)},
		{"tema_escuro", "AppsUseLightTheme", OpRegistroUsuario, dw(0)},
		{"tema_escuro", "SystemUsesLightTheme", OpRegistroUsuario, dw(0)},
		{"extensoes_mostrar", "HideFileExt", OpRegistroUsuario, dw(0)},
		{"ocultos_mostrar", "Hidden", OpRegistroUsuario, dw(1)},
		{"barra_alinhamento", "TaskbarAl", OpRegistroUsuario, dw(0)},
		{"barra_busca", "SearchboxTaskbarMode", OpRegistroUsuario, dw(0)},
		{"barra_exibicao_tarefas", "ShowTaskViewButton", OpRegistroUsuario, dw(0)},
		{"bing_busca", "BingSearchEnabled", OpRegistroUsuario, dw(0)},
		{"encerrar_tarefa_barra", "TaskbarEndTask", OpRegistroUsuario, dw(1)},
		{"teclas_aderencia", "Flags", OpRegistroUsuario, txt("58")},
		{"mouse_aceleracao", "MouseSpeed", OpRegistroUsuario, txt("0")},
		{"mouse_aceleracao", "MouseThreshold1", OpRegistroUsuario, txt("0")},
		{"mouse_aceleracao", "MouseThreshold2", OpRegistroUsuario, txt("0")},
		{"barras_rolagem", "DynamicScrollbars", OpRegistroUsuario, dw(0)},
	}
	for _, c := range casos {
		op := achar(c.id, c.nome)
		if op.Tipo != c.tipo || op.Aplicar != c.aplicar {
			t.Errorf("%s/%s: tipo %v valor %+v, queria %v %+v", c.id, c.nome, op.Tipo, op.Aplicar, c.tipo, c.aplicar)
		}
	}
	// The defaults of Windows that the undo uses when nothing was kept.
	if op := achar("mouse_aceleracao", "MouseSpeed"); op.Padrao != txt("1") {
		t.Error("o padrão do MouseSpeed é 1")
	}
	if op := achar("teclas_aderencia", "Flags"); op.Padrao != txt("510") {
		t.Error("o padrão do Flags das teclas de aderência é 510")
	}
	if op := achar("ocultos_mostrar", "Hidden"); op.Padrao != dw(2) {
		t.Error("o padrão de Hidden é 2")
	}
	if op := achar("barra_alinhamento", "TaskbarAl"); op.Padrao != dw(1) {
		t.Error("o padrão de TaskbarAl é 1 (centralizada)")
	}
}
