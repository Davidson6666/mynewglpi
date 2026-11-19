package ajustes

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
	}
}
