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
	got := IDs()[8:27]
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

// Phase 3, part 1 (2026-11-21): tweaks that only write the registry (policies of Windows, Edge and Brave, per-profile switches).
// The same list is in packages/shared/src/ajustes.ts (AJUSTES_FASE_3).
func TestCatalogoDaFase3(t *testing.T) {
	quer := []string{"ia_do_windows_remover", "edge_limpar", "brave_limpar", "notificacoes_desligar", "storage_sense_desligar",
		"inicio_galeria_remover", "relogio_utc"}
	got := IDs()[27:]
	if strings.Join(got, ",") != strings.Join(quer, ",") {
		t.Fatalf("ids da fase 3: %v, queria: %v", got, quer)
	}
}

func TestOsValoresDaFase3(t *testing.T) {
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
		{"ia_do_windows_remover", "TurnOffWindowsCopilot", OpRegistro, dw(1)},
		{"ia_do_windows_remover", "DisableAIDataAnalysis", OpRegistro, dw(1)},
		{"edge_limpar", "StartupBoostEnabled", OpRegistro, dw(0)},
		{"edge_limpar", "BackgroundModeEnabled", OpRegistro, dw(0)},
		{"edge_limpar", "PersonalizationReportingEnabled", OpRegistro, dw(0)},
		{"edge_limpar", "ShowRecommendationsEnabled", OpRegistro, dw(0)},
		{"edge_limpar", "HideFirstRunExperience", OpRegistro, dw(1)},
		{"edge_limpar", "UserFeedbackAllowed", OpRegistro, dw(0)},
		{"edge_limpar", "EdgeShoppingAssistantEnabled", OpRegistro, dw(0)},
		{"edge_limpar", "MicrosoftEdgeInsiderPromotionEnabled", OpRegistro, dw(0)},
		{"edge_limpar", "ShowMicrosoftRewards", OpRegistro, dw(0)},
		{"edge_limpar", "DiagnosticData", OpRegistro, dw(0)},
		{"edge_limpar", "EdgeCollectionsEnabled", OpRegistro, dw(0)},
		{"brave_limpar", "BraveRewardsDisabled", OpRegistro, dw(1)},
		{"brave_limpar", "BraveWalletDisabled", OpRegistro, dw(1)},
		{"brave_limpar", "BraveVPNDisabled", OpRegistro, dw(1)},
		{"brave_limpar", "BraveAIChatEnabled", OpRegistro, dw(0)},
		{"notificacoes_desligar", "ToastEnabled", OpRegistroUsuario, dw(0)},
		{"storage_sense_desligar", "01", OpRegistroUsuario, dw(0)},
		{"relogio_utc", "RealTimeIsUniversal", OpRegistro, dw(1)},
	}
	for _, c := range casos {
		op := achar(c.id, c.nome)
		if op.Tipo != c.tipo || op.Aplicar != c.aplicar {
			t.Errorf("%s/%s: tipo %v valor %+v, queria %v %+v", c.id, c.nome, op.Tipo, op.Aplicar, c.tipo, c.aplicar)
		}
	}
	// The Gallery and Home of the Explorer: two classes, both set to "not pinned to the navigation pane" (0); the default is 1.
	for _, a := range Catalogo {
		if a.ID != "inicio_galeria_remover" {
			continue
		}
		if len(a.Operacoes) != 2 {
			t.Fatalf("inicio_galeria_remover tem %d operações", len(a.Operacoes))
		}
		for _, op := range a.Operacoes {
			if op.Tipo != OpRegistroUsuario || op.Nome != "System.IsPinnedToNameSpaceTree" || op.Aplicar != dw(0) || op.Padrao != dw(1) {
				t.Errorf("inicio_galeria_remover: %+v", op)
			}
		}
	}
	// Nothing about SmartScreen or the Defender extension of Edge (excluded by David, 2026-11-19).
	for _, a := range Catalogo {
		if a.ID != "edge_limpar" {
			continue
		}
		for _, op := range a.Operacoes {
			b := strings.ToLower(op.Nome + op.Chave)
			if strings.Contains(b, "smartscreen") || strings.Contains(b, "defender") || strings.Contains(b, "extension") {
				t.Errorf("edge_limpar mexe em %q: excluído", op.Nome)
			}
		}
	}
}

func TestChavesDaFase3DoUsuarioEDaMaquina(t *testing.T) {
	for _, boa := range []string{
		`Software\Microsoft\Windows\CurrentVersion\PushNotifications`,
		`Software\Microsoft\Windows\CurrentVersion\StorageSense\Parameters\StoragePolicy`,
		`Software\Classes\CLSID\{e88865ea-0e1c-4e20-9aa6-edcd0212c87c}`,
		`Software\Classes\CLSID\{f874310e-b6b7-47dc-bc84-b9e6b38f5903}`,
	} {
		if !ChaveDoUsuarioPermitida(boa) {
			t.Errorf("%q deveria ser permitida", boa)
		}
	}
	for _, ruim := range []string{`Software\Classes\CLSID`, `Software\Classes\CLSID\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\InprocServer32`, `Software\Classes`} {
		if ChaveDoUsuarioPermitida(ruim) {
			t.Errorf("%q não pode ser permitida (o menu clássico precisa apagar chave: fora)", ruim)
		}
	}
}
