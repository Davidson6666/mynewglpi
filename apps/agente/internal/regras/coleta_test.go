package regras

import (
	"go/ast"
	"strconv"
	"strings"
	"testing"
)

// The collection of the inventory (step 3 of stage 5) lives in ONE package, internal/coleta_windows
// (David, 2026-10-23). The tests below pin what it may touch. Adding a function, a registry key or a
// value name to these lists is a change of the approved rules and must show up in review.

const pacoteDeColeta = "internal/coleta_windows/"

func doPacoteDeColeta(caminho string) bool { return strings.HasPrefix(caminho, pacoteDeColeta) }

// Names that no code of the agent may mention, collector included: these are the "never collected"
// of D4 and the AnyDesk options of D5.
func TestNuncaColetado(t *testing.T) {
	proibidos := []string{
		// processes, users, sessions' lists
		"CreateToolhelp32Snapshot", "EnumProcesses", "Process32", "NetUserEnum", "NetLocalGroup", "NetGroup",
		"LookupAccountName", "quser",
		// WMI and COM
		"Win32_", "wbem", "CoCreateInstance", "ole32",
		// other ways to list adapters, uptime
		"GetAdaptersInfo", "GetIfTable", "GetTickCount",
		// browsers, mail, secrets, files of the user
		"Chrome", "Firefox", "Edge", "Login Data", "Cookies", "History", `\Users\`, "AppData", "Documents", "Recent",
		"wlan", "netsh", "Credential", "LsaRetrievePrivateData", "SAM",
		// AnyDesk: never the program, never the password file, never an option
		"service.conf", "--get-id", "--set-password", "--with-password", "--remove-password", "--add-profile", "--set-auth",
		// screen, keyboard, camera
		"GetAsyncKeyState", "SetWindowsHookEx", "BitBlt", "CaptureScreen", "WebCam",
	}
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		for _, p := range proibidos {
			// The one exception, approved by the David on 2026-10-26: the executor of the remote actions cleans the folder
			// AppData\Local\Temp of each profile (pinned in TestOExecutorSoTocaOQueFoiAprovado).
			if p == "AppData" && a.caminho == arquivoDoExecutor {
				continue
			}
			// Approved by the David on 2026-11-05 (repairs): netsh is started by the executor for the two network resets, only in
			// the file of the approved programs (pinned in programas_test.go).
			if p == "netsh" && a.caminho == arquivoDosProgramas {
				continue
			}
			// Approved by the David on 2026-11-05 (temperature): the executor reads the processor temperature through WMI, only in
			// this file (pinned in programas_test.go).
			if (p == "wbem" || p == "CoCreateInstance" || p == "ole32") && (a.caminho == arquivoDaTemperatura || a.caminho == arquivoDoCom) {
				continue
			}
			// Approved by the David on 2026-11-05 (machine health): the days since the last restart, read with GetTickCount64 by
			// the health file of the collector only.
			if p == "GetTickCount" && a.caminho == arquivoDaSaudeDoColetor {
				continue
			}
			// Phase 3 (2026-11-21): the tweak catalog names the POLICIES of Edge (a registry key it writes); it never reads anything of
			// the browser. Pinned in ajustes_test.go (TestOCatalogoSoCitaOEdgeComoPolitica).
			if p == "Edge" && a.caminho == "internal/ajustes/catalogo.go" {
				continue
			}
			if strings.Contains(codigo, p) {
				t.Errorf("%s menciona %q: isso nunca é coletado (D4/D5)", a.caminho, p)
			}
		}
	}
}

// What only the collector may use (and the parser of the one AnyDesk line in internal/inventario).
func TestColetaDoSistemaSoNoPacoteDeColeta(t *testing.T) {
	soColeta := []string{
		"GetLogicalDrives", "GetDiskFreeSpace", "GlobalMemoryStatus", "EnumServicesStatus", "ListServices",
		`CurrentVersion\Uninstall`, "GetAdaptersAddresses", "GetPhysicallyInstalledSystemMemory",
		"GetLogicalProcessorInformation", "GetNativeSystemInfo", "DeviceIoControl", "OpenSCManager", "system.conf",
		"SystemManufacturer", "ProcessorNameString", "CentralProcessor",
		// Added on 2026-10-26 (video adapters, antivirus state, logical processors, board and BIOS).
		"GetActiveProcessorCount", "WscGetSecurityProviderHealth", "wscapi", "BaseBoardProduct", "BIOSVendor",
		`Control\Class\{4d36e968`,
	}
	// The AnyDesk ID parser is pure text and lives in internal/inventario; the collector opens the file.
	soColetaOuInventario := []string{"AnyDesk", "anydesk", "ad.anynet"}
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		if !doPacoteDeColeta(a.caminho) {
			for _, p := range soColeta {
				// The one exception: the agent starts ITS OWN updater service (a single named service, connect-only; see
				// TestOAgenteSoAbreOGerenciadorDeServicosParaIniciarOAtualizador).
				if p == "OpenSCManager" && a.caminho == arquivoDoAtualizador {
					continue
				}
				// The executor's half of the machine health (2026-11-05) queries disks and the battery; pinned below.
				if p == "DeviceIoControl" && a.caminho == arquivoDaSaudeDoExecutor {
					continue
				}
				// The uninstall lookup reads the same Uninstall keys the inventory was read from (2026-11-05, pinned in programas_test.go),
				// and the quick repair lists the fixed disks to empty their recycle bins.
				if p == `CurrentVersion\Uninstall` && a.caminho == arquivoDaDesinstalacao {
					continue
				}
				// The OneDrive tweak (2026-11-21) checks whether ONE uninstall entry exists, by its fixed name; it never lists programs
				// (pinned in ajustes_programas_test.go: TestOArquivoDosAjustesProgramaSoLeORegistroEPinaOQueRemove).
				if p == `CurrentVersion\Uninstall` && a.caminho == arquivoDosAjustesPrograma {
					continue
				}
				if p == "GetLogicalDrives" && a.caminho == arquivoDosReparos {
					continue
				}
				if strings.Contains(codigo, p) {
					t.Errorf("%s menciona %q: a coleta do sistema é só do pacote %s", a.caminho, p, pacoteDeColeta)
				}
			}
		}
		// The lists of what must NEVER be touched (the protected services and programs) name AnyDesk: that is not collecting it.
		if !doPacoteDeColeta(a.caminho) && !strings.HasPrefix(a.caminho, "internal/inventario/") && a.caminho != "internal/acoes/reparos.go" {
			for _, p := range soColetaOuInventario {
				if strings.Contains(codigo, p) {
					t.Errorf("%s menciona %q: só a coleta e o leitor de internal/inventario falam do AnyDesk", a.caminho, p)
				}
			}
		}
	}
}

// The agent's own code (not the collector) reaches the collector only through the interface, from main.
func TestSoOMainChamaOColetorDoWindows(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		for _, imp := range importacoes(a) {
			if strings.HasSuffix(imp, "/internal/coleta_windows") && a.caminho != "cmd/agente/main.go" {
				t.Errorf("%s importa a coleta do Windows: só cmd/agente/main.go liga o coletor ao agente", a.caminho)
			}
		}
	}
}

// The exact functions, registry keys, value names, libraries and files the collector may touch.
func TestColetaWindowsSoUsaAsFuncoesPermitidas(t *testing.T) {
	permitido := map[string]map[string]bool{
		"windows": set("CloseHandle", "CloseServiceHandle", "CreateFile", "DRIVE_FIXED", "DeviceIoControl", "EnumServicesStatusEx",
			"FILE_SHARE_READ", "FILE_SHARE_WRITE", "FOLDERID_ProgramData", "GetAdaptersAddresses", "GetDiskFreeSpaceEx",
			"GetDriveType", "GetLogicalDrives", "Handle", "IpAdapterAddresses", "KnownFolderPath", "NewLazySystemDLL",
			"OPEN_EXISTING", "OpenSCManager", "UTF16PtrFromString", "UTF16PtrToString"),
		// Only the machine's hive, and only to read (no CURRENT_USER, no write access).
		// ErrNotExist (2026-10-30): a machine with no monitor key is a machine with no monitor, not a read failure.
		"registry": set("ENUMERATE_SUB_KEYS", "ErrNotExist", "Key", "LOCAL_MACHINE", "OpenKey", "QUERY_VALUE"),
		// A file is opened ONLY to read the AnyDesk line; nothing is created, written, renamed or removed.
		"os":      set("Hostname", "Open"),
		"syscall": set("Errno", "RawSockaddrInet4"),
		"unsafe":  set("Pointer", "Sizeof", "Slice"),
	}
	procs := set("GetLogicalProcessorInformationEx", "GetNativeSystemInfo", "GetPhysicallyInstalledSystemMemory",
		"GlobalMemoryStatusEx", "GetActiveProcessorCount", "WscGetSecurityProviderHealth",
		// Added on 2026-10-30 (monitors, approved by the David): asks the device manager whether a monitor is connected NOW.
		"CM_Locate_DevNodeW",
		// Added on 2026-11-05 (machine health, approved by the David): days on, firmware type, TPM version, Windows activation.
		"GetTickCount64", "GetFirmwareType", "Tbsi_GetDeviceInfo", "SLIsGenuineLocal")
	bibliotecas := set("kernel32.dll", "wscapi.dll", "cfgmgr32.dll", "tbs.dll", "slwga.dll")
	chaves := set(`HARDWARE\DESCRIPTION\System\BIOS`, `HARDWARE\DESCRIPTION\System\CentralProcessor\0`,
		`SOFTWARE\Microsoft\Windows NT\CurrentVersion`, `SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`, `SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall`,
		// Added on 2026-10-30: the monitors that Windows has seen (the EDID of each one).
		`SYSTEM\CurrentControlSet\Enum\DISPLAY`,
		// Added on 2026-11-05 (machine health): Secure Boot, firewall on, restart pending (the key existing is the answer), and
		// the NAMES of the machine-wide startup entries (never their command line).
		`SYSTEM\CurrentControlSet\Control\SecureBoot\State`,
		`SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\StandardProfile`,
		`SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\PublicProfile`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired`,
		`SOFTWARE\Microsoft\Windows\CurrentVersion\Run`, `SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run`)
	valores := set("SystemManufacturer", "SystemProductName", "ProcessorNameString", "ProductName", "CurrentBuildNumber",
		"DisplayVersion", "ReleaseId", "UBR", "DisplayName", "Publisher", "SystemComponent", "ParentKeyName",
		// Added on 2026-10-26: technical data of the machine approved by the David.
		"InstallDate", "~MHz", "BaseBoardManufacturer", "BaseBoardProduct", "BIOSVendor", "BIOSVersion", "BIOSReleaseDate",
		"DriverDesc", "DriverVersion", "HardwareInformation.qwMemorySize",
		// 2026-11-15 (David, "aprovo tudo", the machine report): the date of the video driver, agent 0.24.0.
		"DriverDate",
		// Added on 2026-11-05 (machine health).
		"UEFISecureBootEnabled", "EnableFirewall")

	arquivos := 0
	for _, a := range codigoDeProducao(t) {
		if !doPacoteDeColeta(a.caminho) {
			continue
		}
		arquivos++
		ast.Inspect(a.ast, func(n ast.Node) bool {
			switch x := n.(type) {
			case *ast.SelectorExpr:
				if id, ok := x.X.(*ast.Ident); ok {
					if lista, vigiado := permitido[id.Name]; vigiado && !lista[x.Sel.Name] {
						t.Errorf("%s usa %s.%s, que não está na lista de funções permitidas da coleta", a.caminho, id.Name, x.Sel.Name)
					}
				}
			case *ast.CallExpr:
				nome := ""
				if s, ok := x.Fun.(*ast.SelectorExpr); ok {
					nome = s.Sel.Name
				} else if id, ok := x.Fun.(*ast.Ident); ok {
					nome = id.Name
				}
				switch nome {
				case "NewProc":
					conferir(t, a, x, 0, procs, "função do Windows carregada por nome")
				case "NewLazySystemDLL":
					conferir(t, a, x, 0, bibliotecas, "biblioteca do Windows")
				case "GetStringValue", "GetIntegerValue":
					// The two helpers (lerTexto, lerNumero) pass their parameter `nome` on; what they receive is pinned below.
					if id, ok := x.Args[0].(*ast.Ident); ok && id.Name == "nome" {
						break
					}
					conferir(t, a, x, 0, valores, "valor do registro")
				case "lerTexto", "lerNumero":
					conferir(t, a, x, 1, valores, "valor do registro")
				}
			case *ast.BasicLit:
				if s, err := strconv.Unquote(x.Value); err == nil && (strings.HasPrefix(s, `SOFTWARE\`) || strings.HasPrefix(s, `HARDWARE\`) || strings.HasPrefix(s, `SYSTEM\`)) && !chaves[s] {
					t.Errorf("%s menciona a chave de registro %q, que não está na lista permitida", a.caminho, s)
				}
			}
			return true
		})
	}
	if arquivos < 6 {
		t.Fatalf("achei só %d arquivos em %s: o teste não está lendo o pacote certo", arquivos, pacoteDeColeta)
	}

	// The keys and values the collector reads are all used (a stale list would hide a change).
	var vistos []string
	for _, a := range codigoDeProducao(t) {
		if doPacoteDeColeta(a.caminho) {
			vistos = append(vistos, semComentarios(a))
		}
	}
	todo := strings.Join(vistos, "\n")
	for k := range chaves {
		if !strings.Contains(todo, k) {
			t.Errorf("a chave permitida %q não é usada: tire-a da lista", k)
		}
	}
}

func conferir(t *testing.T, a arquivoGo, c *ast.CallExpr, i int, permitidos map[string]bool, oque string) {
	t.Helper()
	if len(c.Args) <= i {
		t.Errorf("%s: chamada sem o argumento esperado", a.caminho)
		return
	}
	lit, ok := c.Args[i].(*ast.BasicLit)
	if !ok {
		t.Errorf("%s: o nome (%s) tem que ser um texto fixo, não calculado", a.caminho, oque)
		return
	}
	s, err := strconv.Unquote(lit.Value)
	if err != nil || !permitidos[s] {
		t.Errorf("%s usa %s %s, que não está na lista permitida", a.caminho, oque, lit.Value)
	}
}

func set(itens ...string) map[string]bool {
	m := map[string]bool{}
	for _, i := range itens {
		m[i] = true
	}
	return m
}

const arquivoDoAtualizador = "internal/servico/atualizador_windows.go"

const arquivoDaSaudeDoColetor = "internal/coleta_windows/saude.go"

// The startup list carries the NAMES of the Run entries only: the health file of the collector never reads a value's data.
func TestASaudeDoColetorSoLeNomesDaInicializacao(t *testing.T) {
	achou := false
	for _, a := range codigoDeProducao(t) {
		if a.caminho != arquivoDaSaudeDoColetor {
			continue
		}
		achou = true
		codigo := semComentarios(a)
		for _, p := range []string{"GetStringValue", "GetStringsValue", "GetBinaryValue", "GetValue(", "ReadSubKeyNames"} {
			if strings.Contains(codigo, p) {
				t.Errorf("%s usa %s: da inicialização só saem os nomes", a.caminho, p)
			}
		}
	}
	if !achou {
		t.Error("não achei o arquivo de saúde do coletor")
	}
}

// The agent (low privilege) opens the service manager in ONE place, to start the updater service by its name: connect only, never
// to list or to change services.
func TestOAgenteSoAbreOGerenciadorDeServicosParaIniciarOAtualizador(t *testing.T) {
	achou := false
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		if !strings.Contains(codigo, "windows.OpenSCManager") {
			continue
		}
		if doPacoteDeColeta(a.caminho) {
			continue // the collector lists services (read only) in its own package
		}
		if a.caminho != arquivoDoAtualizador {
			t.Errorf("%s abre o gerenciador de serviços: só %s pode, para iniciar o atualizador", a.caminho, arquivoDoAtualizador)
			continue
		}
		achou = true
		if !strings.Contains(codigo, "SC_MANAGER_CONNECT") {
			t.Errorf("%s: o gerenciador tem que ser aberto só para conectar (SC_MANAGER_CONNECT)", a.caminho)
		}
		for _, p := range []string{"SC_MANAGER_ALL_ACCESS", "SC_MANAGER_ENUMERATE_SERVICE", "SC_MANAGER_CREATE_SERVICE", "EnumServicesStatus", "ListServices", "CreateService", "DeleteService"} {
			// The helpers of this file that run with administrator rights (create and remove the updater) use the mgr package;
			// the low-privilege path uses none of these.
			if strings.Contains(codigo, "windows."+p) {
				t.Errorf("%s usa windows.%s", a.caminho, p)
			}
		}
	}
	if !achou {
		t.Error("não achei onde o agente inicia o atualizador")
	}
}

const arquivoDoExecutor = "internal/servico/executor_windows.go"

// The executor of the remote actions (stage 5, step 8) is the ONE place that does things to the machine, so what it may touch is
// pinned here: one registry key (the list of profiles, read only to find the profile folders), one folder inside each profile
// (AppData\Local\Temp), Windows\Temp, the print spool and the DNS/DHCP/restart calls. A change to these lists is a change of the
// rules approved by the David on 2026-10-26 and must show up in review.
func TestOExecutorSoTocaOQueFoiAprovado(t *testing.T) {
	achou := false
	for _, a := range codigoDeProducao(t) {
		if a.caminho != arquivoDoExecutor {
			continue
		}
		achou = true
		codigo := semComentarios(a)
		if n := strings.Count(codigo, "registry.OpenKey"); n != 2 {
			t.Errorf("o executor abre %d chaves do registro (esperava 2: a lista de perfis e a chave de cada perfil)", n)
		}
		for _, k := range []string{`SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList`} {
			if !strings.Contains(codigo, k) {
				t.Errorf("o executor devia ler %s", k)
			}
		}
		if strings.Count(codigo, "SOFTWARE\\") != 1 || strings.Count(codigo, "HARDWARE\\") != 0 || strings.Count(codigo, "SYSTEM\\") != 0 {
			t.Error("o executor lê chaves do registro além da lista de perfis")
		}
		if n := strings.Count(codigo, "AppData"); n != 1 || !strings.Contains(codigo, `"AppData", "Local", "Temp"`) {
			t.Errorf("o executor só pode mencionar AppData uma vez, na pasta Local/Temp do perfil (%d menções)", n)
		}
		for _, proibido := range []string{"os.RemoveAll", "os.Rename", "os.WriteFile", "os.Create", "Documents", "Desktop", "Downloads", "Chrome", "Login Data"} {
			if strings.Contains(codigo, proibido) {
				t.Errorf("o executor menciona %q", proibido)
			}
		}
		// The only deletions: the files of the stuck print queue (os.Remove, one by one) and the cleanup helper of internal/acoes.
		if strings.Count(codigo, "os.Remove(") != 2 {
			t.Errorf("o executor tem %d chamadas de os.Remove (esperava 2: a fila de impressão e o arquivo de resultado)", strings.Count(codigo, "os.Remove("))
		}
	}
	if !achou {
		t.Error("não achei o executor das ações remotas")
	}
}

// Nothing outside internal/acoes and the executor may delete files, and the catalog code itself deletes only inside the folder it
// was given (the cleanup helper), one file at a time.
func TestSoAAcoesRemotasApagamArquivos(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		if !strings.Contains(codigo, "os.Remove(") && !strings.Contains(codigo, "os.RemoveAll(") {
			continue
		}
		if a.caminho == arquivoDoExecutor || strings.HasPrefix(a.caminho, "internal/acoes/") {
			if strings.Contains(codigo, "os.RemoveAll(") {
				t.Errorf("%s usa os.RemoveAll", a.caminho)
			}
		}
	}
}

const arquivoDaSaudeDoExecutor = "internal/servico/saude_windows.go"

// The executor's half of the machine health (David, 2026-11-05) reads, as LocalSystem, and only reads: no write access to a disk, no
// file other than saude.json, no service, no registry, no program, no network.
func TestALeituraDeSaudeDoExecutorSoLe(t *testing.T) {
	achou := false
	for _, a := range codigoDeProducao(t) {
		if a.caminho != arquivoDaSaudeDoExecutor {
			continue
		}
		achou = true
		codigo := semComentarios(a)
		for _, p := range []string{
			"os/exec", "registry.", "mgr.", "OpenSCManager", "net/http", "net.Dial", "os.Remove", "os.RemoveAll", "os.Rename", "os.Create",
			"os.WriteFile", "GENERIC_WRITE", "FSCTL_", "IOCTL_SCSI", "ATA_PASS_THROUGH", "SCSI_PASS_THROUGH", "FORMAT", "SetFilePointer",
			"WriteFile(",
		} {
			if strings.Contains(codigo, p) {
				t.Errorf("%s menciona %q: a leitura de saúde só lê", a.caminho, p)
			}
		}
		// The disks are opened with NO access at all: only queries can be made on such a handle.
		if n := strings.Count(codigo, `\.\PhysicalDrive`); n != 1 {
			t.Errorf("%s abre discos físicos em %d lugares (esperava 1)", a.caminho, n)
		}
		if !strings.Contains(codigo, "windows.CreateFile(caminho, 0, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE") {
			t.Errorf("%s: o disco tem que ser aberto com acesso 0", a.caminho)
		}
		// The only file written is the reading, through the atomic writer.
		if n := strings.Count(codigo, "arquivo.EscreverAtomico("); n != 1 {
			t.Errorf("%s escreve arquivos em %d lugares (esperava 1: saude.json)", a.caminho, n)
		}
		// The event queries are fixed texts: nothing from the server or from the machine is put into a query.
		if strings.Contains(codigo, "fmt.Sprintf") {
			t.Errorf("%s monta texto com Sprintf: as consultas de eventos são fixas", a.caminho)
		}
	}
	if !achou {
		t.Error("não achei a leitura de saúde do executor")
	}
}
