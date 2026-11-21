package ajustes

import "strings"

// The catalog of phase 1 (docs/superpowers/plans/2026-11-19-ajustes-do-windows-fase-1.md, Task 2): eight machine-wide tweaks, all of the
// "essential" class. The list of WHAT exists came from the Windows Utility of Chris Titus (config/tweaks.json, read only); every VALUE was
// checked against Microsoft's documentation before being written here, and where the two disagree Microsoft wins (noted below). The same
// ids are in packages/shared/src/ajustes.ts and in the table ajustes_catalogo of the database (tests keep the three equal).

const (
	sistemaPolitica = `SOFTWARE\Policies\Microsoft\Windows\System`
	sessaoManager   = `SYSTEM\CurrentControlSet\Control\Session Manager`
)

func dw(n uint32) Valor  { return Valor{Tipo: ValorDWord, DWord: n} }
func txt(s string) Valor { return Valor{Tipo: ValorTexto, Texto: s} }
func politica(chave, nome string, aplicar uint32) Operacao {
	return Operacao{Tipo: OpRegistro, Chave: chave, Nome: nome, Aplicar: dw(aplicar), PadraoRemover: true}
}

// Keys of the user profiles (HKCU of each loaded profile), phase 2.
const (
	chaveTema      = `Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`
	chaveExplorer  = `Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced`
	chaveBusca     = `Software\Microsoft\Windows\CurrentVersion\Search`
	chaveSegundo   = `Software\Microsoft\Windows\CurrentVersion\BackgroundAccessApplications`
	chaveAcesso    = `Control Panel\Accessibility`
	chaveAderencia = `Control Panel\Accessibility\StickyKeys`
	chaveMouse     = `Control Panel\Mouse`

	// Phase 3.
	chaveNotificacoes = `Software\Microsoft\Windows\CurrentVersion\PushNotifications`
	chaveStorageSense = `Software\Microsoft\Windows\CurrentVersion\StorageSense\Parameters\StoragePolicy`
	chaveGaleria      = `Software\Classes\CLSID\{e88865ea-0e1c-4e20-9aa6-edcd0212c87c}`
	chaveInicio       = `Software\Classes\CLSID\{f874310e-b6b7-47dc-bc84-b9e6b38f5903}`

	chaveEdge  = `SOFTWARE\Policies\Microsoft\Edge`
	chaveBrave = `SOFTWARE\Policies\BraveSoftware\Brave`
)

// usuarioRemover is a value in each loaded profile whose default in Windows is "the value does not exist".
func usuarioRemover(chave, nome string, aplicar Valor) Operacao {
	return Operacao{Tipo: OpRegistroUsuario, Chave: chave, Nome: nome, Aplicar: aplicar, PadraoRemover: true}
}

// usuarioPadrao is a value in each loaded profile with a documented default (used to undo when nothing was kept).
func usuarioPadrao(chave, nome string, aplicar, padrao Valor) Operacao {
	return Operacao{Tipo: OpRegistroUsuario, Chave: chave, Nome: nome, Aplicar: aplicar, Padrao: padrao}
}

// Catalogo is the whole list, in the order the screen shows it.
var Catalogo = []Ajuste{
	{
		// Policy "Allow publishing of User Activities" and "Allow Activity Feed" (Policy CSP Privacy/EnableActivityFeed: 1 is the default
		// and turns it on, so 0 turns it off). The reference read gave EnableActivityFeed = 1, which contradicts the name of its own tweak;
		// Microsoft wins.
		ID: "atividades_desligar",
		Operacoes: []Operacao{
			politica(sistemaPolitica, "EnableActivityFeed", 0),
			politica(sistemaPolitica, "PublishUserActivities", 0),
			politica(sistemaPolitica, "UploadUserActivities", 0),
		},
	},
	{
		// The hibernation operation uses the Windows power function (what powercfg /hibernate off does: it removes hiberfil.sys and sets
		// HibernateEnabled in Control\Power). The reference also wrote HibernateEnabled in Session Manager\Power, which Windows does not read
		// for this: left out. The registry value hides "Hibernate" in the power menu.
		ID: "hibernacao_desligar",
		Operacoes: []Operacao{
			{Tipo: OpRegistro, Chave: `SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\FlyoutMenuSettings`, Nome: "ShowHibernateOption", Aplicar: dw(0), Padrao: dw(1)},
			{Tipo: OpHibernacao, Hibernar: false},
		},
	},
	{
		// The location consent of the machine (CapabilityAccessManager), the location sensor and the automatic map updates, and the
		// geolocation service.
		ID: "localizacao_desligar",
		Operacoes: []Operacao{
			{Tipo: OpRegistro, Chave: `SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\location`, Nome: "Value", Aplicar: txt("Deny"), Padrao: txt("Allow")},
			{Tipo: OpRegistro, Chave: `SOFTWARE\Microsoft\Windows NT\CurrentVersion\Sensor\Overrides\{BFA794E4-F964-4FDB-90F6-51056BFE4B44}`, Nome: "SensorPermissionState", Aplicar: dw(0), Padrao: dw(1)},
			{Tipo: OpRegistro, Chave: `SYSTEM\Maps`, Nome: "AutoUpdateEnabled", Aplicar: dw(0), Padrao: dw(1)},
			{Tipo: OpServico, Nome: "lfsvc", InicioAplicar: InicioDesabilitado, InicioPadrao: InicioManual},
		},
	},
	{
		// Policy "Turn off Microsoft consumer experiences" (CloudContent). Honoured by Pro, Enterprise and Education; Home ignores it.
		ID:        "sugestoes_loja_reduzir",
		Operacoes: []Operacao{politica(`SOFTWARE\Policies\Microsoft\Windows\CloudContent`, "DisableWindowsConsumerFeatures", 1)},
	},
	{
		// Delivery Optimization download mode 0: HTTP only, no sharing with other PCs.
		ID:        "entrega_p2p_desligar",
		Operacoes: []Operacao{politica(`SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization`, "DODownloadMode", 0)},
	},
	{
		// Windows Platform Binary Table: programs of the manufacturer that the firmware hands to Windows at boot. Takes effect at the next start.
		ID:        "wpbt_desligar",
		Reinicia:  true,
		Operacoes: []Operacao{politica(sessaoManager, "DisableWpbtExecution", 1)},
	},
	{
		// Policy "Prevent device metadata retrieval from the Internet": no manufacturer app is installed when a device is plugged in.
		ID:        "metadados_dispositivo_rede_bloquear",
		Operacoes: []Operacao{politica(`SOFTWARE\Policies\Microsoft\Windows\Device Metadata`, "PreventDeviceMetadataFromNetwork", 1)},
	},
	{
		// The Windows Search indexer. The reference only stops it when it is already disabled; here it is disabled and stopped, and the undo
		// puts it back to automatic and starts it.
		ID:        "indexacao_desligar",
		Operacoes: []Operacao{{Tipo: OpServico, Nome: "WSearch", InicioAplicar: InicioDesabilitado, InicioPadrao: InicioAutomatico}},
	},

	// ---------------- Phase 2 (2026-11-21): more machine-wide tweaks and the toggles of each user profile ----------------

	{
		// Policy "Allow Diagnostic Data" 0 (honoured as "required only" on Pro; fully off on Enterprise/Education), feedback prompts off,
		// Windows Error Reporting off, and the Connected User Experiences service (DiagTrack) disabled. Nothing about Defender sample
		// submission (excluded by David, 2026-11-19).
		ID: "telemetria_desligar",
		Operacoes: []Operacao{
			politica(`SOFTWARE\Policies\Microsoft\Windows\DataCollection`, "AllowTelemetry", 0),
			politica(`SOFTWARE\Policies\Microsoft\Windows\DataCollection`, "DoNotShowFeedbackNotifications", 1),
			politica(`SOFTWARE\Policies\Microsoft\Windows\Windows Error Reporting`, "Disabled", 1),
			{Tipo: OpServico, Nome: "DiagTrack", InicioAplicar: InicioDesabilitado, InicioPadrao: InicioAutomatico},
		},
	},
	{
		// Policy "Allow widgets" (Dsh\AllowNewsAndInterests) 0: no Widgets button or board.
		ID:        "widgets_remover",
		Operacoes: []Operacao{politica(`SOFTWARE\Policies\Microsoft\Dsh`, "AllowNewsAndInterests", 0)},
	},
	{
		// The blue screen shows the details of the stop (parameters) as well.
		ID:        "bsod_detalhado",
		Operacoes: []Operacao{politica(`SYSTEM\CurrentControlSet\Control\CrashControl`, "DisplayParameters", 1)},
	},
	{
		// Policy "Display highly detailed status messages" while starting and signing in.
		ID:        "logon_detalhado",
		Operacoes: []Operacao{politica(`SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System`, "VerboseStatus", 1)},
	},
	{
		// Policy "Show clear logon background": no acrylic blur on the sign-in screen.
		ID:        "logon_desfoque",
		Operacoes: []Operacao{politica(sistemaPolitica, "DisableAcrylicBackgroundOnLogon", 1)},
	},
	{
		// Policy "Do not display the lock screen" (Personalization\NoLockScreen).
		ID:        "tela_bloqueio_pular",
		Operacoes: []Operacao{politica(`SOFTWARE\Policies\Microsoft\Windows\Personalization`, "NoLockScreen", 1)},
	},
	{
		// Paths longer than 260 characters (Windows 10 1607 and later; the program must also opt in). Default 0.
		ID: "caminhos_longos",
		Operacoes: []Operacao{
			{Tipo: OpRegistro, Chave: `SYSTEM\CurrentControlSet\Control\FileSystem`, Nome: "LongPathsEnabled", Aplicar: dw(1), Padrao: dw(0)},
		},
	},
	{
		// Policy "Let Windows apps run in the background": 2 = force deny (Policy CSP Privacy/LetAppsRunInBackground), and the switch of each
		// profile "Let apps run in the background" off. Some apps stop notifying.
		ID: "apps_segundo_plano_desligar",
		Operacoes: []Operacao{
			politica(`SOFTWARE\Policies\Microsoft\Windows\AppPrivacy`, "LetAppsRunInBackground", 2),
			usuarioRemover(chaveSegundo, "GlobalUserDisabled", dw(1)),
		},
	},
	{
		// Apps and Windows in the dark theme. Default 1 (light).
		ID: "tema_escuro",
		Operacoes: []Operacao{
			usuarioPadrao(chaveTema, "AppsUseLightTheme", dw(0), dw(1)),
			usuarioPadrao(chaveTema, "SystemUsesLightTheme", dw(0), dw(1)),
		},
	},
	{
		// Show file name extensions (HideFileExt 0). Default 1.
		ID:        "extensoes_mostrar",
		Operacoes: []Operacao{usuarioPadrao(chaveExplorer, "HideFileExt", dw(0), dw(1))},
	},
	{
		// Show hidden files and folders (Hidden 1). Default 2.
		ID:        "ocultos_mostrar",
		Operacoes: []Operacao{usuarioPadrao(chaveExplorer, "Hidden", dw(1), dw(2))},
	},
	{
		// Windows 11: taskbar icons aligned to the left (TaskbarAl 0). Default 1 (center).
		ID:        "barra_alinhamento",
		Operacoes: []Operacao{usuarioPadrao(chaveExplorer, "TaskbarAl", dw(0), dw(1))},
	},
	{
		// Hide the search box of the taskbar (SearchboxTaskbarMode 0). The default depends on the edition: the undo goes back to "no value".
		ID:        "barra_busca",
		Operacoes: []Operacao{usuarioRemover(chaveBusca, "SearchboxTaskbarMode", dw(0))},
	},
	{
		// Hide the Task View button (ShowTaskViewButton 0). Default 1.
		ID:        "barra_exibicao_tarefas",
		Operacoes: []Operacao{usuarioPadrao(chaveExplorer, "ShowTaskViewButton", dw(0), dw(1))},
	},
	{
		// No web (Bing) results in the Start search.
		ID:        "bing_busca",
		Operacoes: []Operacao{usuarioRemover(chaveBusca, "BingSearchEnabled", dw(0))},
	},
	{
		// "End task" in the right-click menu of a taskbar button (Windows 11).
		ID:        "encerrar_tarefa_barra",
		Operacoes: []Operacao{usuarioRemover(chaveExplorer+`\TaskbarDeveloperSettings`, "TaskbarEndTask", dw(1))},
	},
	{
		// Sticky keys: no shortcut and no prompt when Shift is pressed five times (Flags "58"). Default "510".
		ID:        "teclas_aderencia",
		Operacoes: []Operacao{usuarioPadrao(chaveAderencia, "Flags", txt("58"), txt("510"))},
	},
	{
		// Pointer precision ("mouse acceleration") off. Defaults "1", "6", "10". Takes effect at the next sign-in.
		ID: "mouse_aceleracao",
		Operacoes: []Operacao{
			usuarioPadrao(chaveMouse, "MouseSpeed", txt("0"), txt("1")),
			usuarioPadrao(chaveMouse, "MouseThreshold1", txt("0"), txt("6")),
			usuarioPadrao(chaveMouse, "MouseThreshold2", txt("0"), txt("10")),
		},
	},
	{
		// Scroll bars always visible (DynamicScrollbars 0). Default 1.
		ID:        "barras_rolagem",
		Operacoes: []Operacao{usuarioPadrao(chaveAcesso, "DynamicScrollbars", dw(0), dw(1))},
	},

	// ---------------- Phase 3, part 1 (2026-11-21): registry-only tweaks (policies and per-profile switches). The tweaks that start a
	// program or remove a package (Appx, Edge, OneDrive, optional features) need the David's decision on how, and are not here. ----------------

	{
		// Policy "Turn off Windows Copilot" and policy "Turn off saving snapshots for Windows" (Recall). Policies, so nothing is
		// uninstalled: the undo removes them and the features are as before.
		ID: "ia_do_windows_remover",
		Operacoes: []Operacao{
			politica(`SOFTWARE\Policies\Microsoft\Windows\WindowsCopilot`, "TurnOffWindowsCopilot", 1),
			politica(`SOFTWARE\Policies\Microsoft\Windows\WindowsAI`, "DisableAIDataAnalysis", 1),
		},
	},
	{
		// Policies of Microsoft Edge (documented in the Edge policy reference): no startup boost or background run, no personalised
		// ads, recommendations, feedback, shopping assistant, insider promotion, rewards, diagnostic data or collections, and no first
		// run screen. Nothing about SmartScreen or the Defender extension (excluded by David, 2026-11-19).
		ID: "edge_limpar",
		Operacoes: []Operacao{
			politica(chaveEdge, "StartupBoostEnabled", 0),
			politica(chaveEdge, "BackgroundModeEnabled", 0),
			politica(chaveEdge, "PersonalizationReportingEnabled", 0),
			politica(chaveEdge, "ShowRecommendationsEnabled", 0),
			politica(chaveEdge, "HideFirstRunExperience", 1),
			politica(chaveEdge, "UserFeedbackAllowed", 0),
			politica(chaveEdge, "EdgeShoppingAssistantEnabled", 0),
			politica(chaveEdge, "MicrosoftEdgeInsiderPromotionEnabled", 0),
			politica(chaveEdge, "ShowMicrosoftRewards", 0),
			politica(chaveEdge, "DiagnosticData", 0),
			politica(chaveEdge, "EdgeCollectionsEnabled", 0),
		},
	},
	{
		// Policies of Brave (documented in the Brave policy reference): no Rewards, Wallet, VPN or AI chat.
		ID: "brave_limpar",
		Operacoes: []Operacao{
			politica(chaveBrave, "BraveRewardsDisabled", 1),
			politica(chaveBrave, "BraveWalletDisabled", 1),
			politica(chaveBrave, "BraveVPNDisabled", 1),
			politica(chaveBrave, "BraveAIChatEnabled", 0),
		},
	},
	{
		// Notification banners off for each profile (PushNotifications\ToastEnabled 0).
		ID:        "notificacoes_desligar",
		Operacoes: []Operacao{usuarioRemover(chaveNotificacoes, "ToastEnabled", dw(0))},
	},
	{
		// Storage Sense off for each profile (StoragePolicy "01" 0): Windows stops deleting files by itself.
		ID:        "storage_sense_desligar",
		Operacoes: []Operacao{usuarioRemover(chaveStorageSense, "01", dw(0))},
	},
	{
		// Windows 11 Explorer: Home and Gallery leave the navigation pane (System.IsPinnedToNameSpaceTree 0). Default 1.
		ID: "inicio_galeria_remover",
		Operacoes: []Operacao{
			usuarioPadrao(chaveGaleria, "System.IsPinnedToNameSpaceTree", dw(0), dw(1)),
			usuarioPadrao(chaveInicio, "System.IsPinnedToNameSpaceTree", dw(0), dw(1)),
		},
	},
	{
		// The hardware clock is read as UTC (for a machine that also runs Linux). On a normal Windows-only machine this shows the wrong
		// time until the next time sync: advanced.
		ID:        "relogio_utc",
		Reinicia:  true,
		Operacoes: []Operacao{politica(`SYSTEM\CurrentControlSet\Control\TimeZoneInformation`, "RealTimeIsUniversal", 1)},
	},

	// ---------------- Phase 3, part 2 (David, 2026-11-21: "pode abrir a exceção pro agente", OneDrive yes, Edge no, DISM released, power plan
	// with the others). Removal of Store packages and of OneDrive has NO way back; the optional features and reserved storage have. ----------------

	removerApps("apps_noticias_clima_remover", "Microsoft.BingNews", "Microsoft.BingWeather"),
	removerApps("apps_ajuda_dicas_remover", "Microsoft.GetHelp", "Microsoft.Getstarted"),
	removerApps("apps_office_hub_remover", "Microsoft.MicrosoftOfficeHub"),
	removerApps("apps_solitario_remover", "Microsoft.MicrosoftSolitaireCollection"),
	removerApps("apps_pessoas_remover", "Microsoft.People"),
	removerApps("apps_power_automate_remover", "Microsoft.PowerAutomateDesktop"),
	removerApps("apps_tarefas_remover", "Microsoft.Todos"),
	removerApps("apps_alarmes_gravador_remover", "Microsoft.WindowsAlarms", "Microsoft.WindowsSoundRecorder"),
	removerApps("apps_feedback_remover", "Microsoft.WindowsFeedbackHub"),
	removerApps("apps_mapas_remover", "Microsoft.WindowsMaps"),
	removerApps("apps_seu_telefone_remover", "Microsoft.YourPhone"),
	removerApps("apps_groove_filmes_remover", "Microsoft.ZuneMusic", "Microsoft.ZuneVideo"),
	removerApps("apps_teams_remover", "MicrosoftTeams", "MSTeams"),
	removerApps("apps_clipchamp_remover", "Clipchamp.Clipchamp"),
	removerApps("apps_skype_remover", "Microsoft.SkypeApp"),
	removerApps("apps_xbox_remover", "Microsoft.Xbox.TCUI", "Microsoft.XboxApp", "Microsoft.XboxGameOverlay", "Microsoft.XboxGamingOverlay",
		"Microsoft.XboxIdentityProvider", "Microsoft.XboxSpeechToTextOverlay", "Microsoft.GamingApp"),
	{
		// OneDrive: the uninstaller of Windows, after the process is stopped. Refused (nothing removed) when the Desktop, Documents or
		// Pictures of a loaded profile are inside the OneDrive folder. No way back from here.
		ID:          "onedrive_remover",
		SemDesfazer: true,
		Operacoes:   []Operacao{{Tipo: OpOneDrive}},
	},
	ligarRecursos("dotnet_ativar", "NetFx3"),
	ligarRecursos("hyperv_ativar", "Microsoft-Hyper-V-All"),
	ligarRecursos("midia_antiga_ativar", "LegacyComponents", "DirectPlay", "MediaPlayback", "WindowsMediaPlayer"),
	ligarRecursos("nfs_ativar", "ServicesForNFS-ClientOnly", "ClientForNFS-Infrastructure"),
	ligarRecursos("wsl_ativar", "Microsoft-Windows-Subsystem-Linux", "VirtualMachinePlatform"),
	ligarRecursos("sandbox_ativar", "Containers-DisposableClientVM"),
	{
		// Reserved storage off: Windows stops keeping a few GB for updates. The undo turns it back on.
		ID:        "armazenamento_reservado_desligar",
		Operacoes: []Operacao{{Tipo: OpArmazenamentoReservado, Ativar: false}},
	},
	{
		// The daily backup of the registry hives (Configuration Manager\EnablePeriodicBackup 1): Windows 10 and 11 stopped doing it.
		ID: "backup_registro_diario_ativar",
		Operacoes: []Operacao{
			politica(`SYSTEM\CurrentControlSet\Control\Session Manager\Configuration Manager`, "EnablePeriodicBackup", 1),
		},
	},
	{
		// Power plan "maximum performance" (a copy of the plan of Windows, named by us so it can be told apart). Not on a notebook.
		ID:        "energia_desempenho_maximo",
		Operacoes: []Operacao{{Tipo: OpPlano}},
	},
}

// removerApps is a tweak that removes Store packages, by their fixed names, for every user and from the image for new users.
func removerApps(id string, nomes ...string) Ajuste {
	ops := make([]Operacao, len(nomes))
	for i, n := range nomes {
		ops[i] = Operacao{Tipo: OpApp, Nome: n}
	}
	return Ajuste{ID: id, SemDesfazer: true, Operacoes: ops}
}

// ligarRecursos is a tweak that turns optional features of Windows on, by their fixed names. They need a restart.
func ligarRecursos(id string, nomes ...string) Ajuste {
	ops := make([]Operacao, len(nomes))
	for i, n := range nomes {
		ops[i] = Operacao{Tipo: OpRecurso, Nome: n, Ativar: true}
	}
	return Ajuste{ID: id, Reinicia: true, Operacoes: ops}
}

// IDs is the list of ids, in the order of the catalog.
func IDs() []string {
	r := make([]string, len(Catalogo))
	for i, a := range Catalogo {
		r[i] = a.ID
	}
	return r
}

// Existe says whether the id is a tweak of the catalog.
func Existe(id string) bool {
	for _, a := range Catalogo {
		if a.ID == id {
			return true
		}
	}
	return false
}

// ChavesPermitidas are the only HKLM roots a tweak may write under.
func ChavesPermitidas() []string {
	return []string{
		`SOFTWARE\Policies\Microsoft\Windows\`,
		`SYSTEM\CurrentControlSet\Control\`,
		`SYSTEM\Maps`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\`,
		`SOFTWARE\Microsoft\Windows NT\CurrentVersion\Sensor\`,
		`SOFTWARE\Policies\Microsoft\Dsh`,
		chaveEdge,
		chaveBrave,
	}
}

// ChavesDoUsuario are the only keys (HKCU of a loaded profile) a user tweak may write under.
func ChavesDoUsuario() []string {
	return []string{chaveTema, chaveExplorer, chaveBusca, chaveSegundo, chaveAcesso, chaveMouse,
		chaveNotificacoes, chaveStorageSense, chaveGaleria, chaveInicio}
}

// ChaveDoUsuarioPermitida says whether a key is one of ChavesDoUsuario or below one of them. No "..", no leading backslash.
func ChaveDoUsuarioPermitida(chave string) bool {
	if chave == "" || strings.Contains(chave, "..") || strings.HasPrefix(chave, `\`) {
		return false
	}
	for _, raiz := range ChavesDoUsuario() {
		if chave == raiz || strings.HasPrefix(chave, raiz+`\`) {
			return true
		}
	}
	return false
}
