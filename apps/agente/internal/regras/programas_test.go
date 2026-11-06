package regras

import (
	"regexp"
	"sort"
	"strings"
	"testing"
)

// The exception widened by the David on 2026-11-05 (CLAUDE.md, section 3): repairs, service control, uninstall and temperature. These
// rules keep each new file inside what was approved. A change here is a change of those rules and must show up in review.

const (
	arquivoDosProgramas    = "internal/servico/programas_windows.go"
	arquivoDosReparos      = "internal/servico/reparos_windows.go"
	arquivoDaDesinstalacao = "internal/servico/desinstalar_windows.go"
	arquivoDosServicos     = "internal/servico/servicos_executor_windows.go"
	arquivoDaTemperatura   = "internal/servico/temperatura_windows.go"
	arquivoDoCom           = "internal/servico/com_windows.go"
	arquivoDasAtualizacoes = "internal/servico/atualizacoes_windows.go"
)

func codigoDe(t *testing.T, caminho string) string {
	t.Helper()
	for _, a := range codigoDeProducao(t) {
		if a.caminho == caminho {
			return semComentarios(a)
		}
	}
	t.Fatalf("não achei %s", caminho)
	return ""
}

// The ONLY places that start a program: msinfo32 (its own test) and the approved programs. Two calls, two shapes.
func TestOsProgramasDoSistemaSoRodamOsSeteCombinados(t *testing.T) {
	codigo := codigoDe(t, arquivoDosProgramas)
	if n := strings.Count(codigo, "exec.CommandContext("); n != 2 || strings.Count(strings.ToLower(codigo), "exec.command") != 2 {
		t.Fatalf("esperava exatamente duas chamadas exec.CommandContext, achei %d", n)
	}
	chamadas := regexp.MustCompile(`exec\.CommandContext\(([^)]*)\)`).FindAllStringSubmatch(codigo, -1)
	var formas []string
	for _, c := range chamadas {
		formas = append(formas, strings.Join(strings.Fields(c[1]), " "))
	}
	sort.Strings(formas)
	if strings.Join(formas, "|") != "ctx, caminho, args...|ctx, programa, args..." {
		t.Errorf("as chamadas fogem do combinado: %v", formas)
	}
	// The list of System32 programs.
	compacto := strings.Join(strings.Fields(codigo), " ")
	for _, esperado := range []string{
		`programaSfc = "sfc.exe"`, `programaDism = "dism.exe"`, `programaChkdsk = "chkdsk.exe"`, `programaNetsh = "netsh.exe"`,
		`programaMsiexec = "msiexec.exe"`, `"System32"`, "windows.GetSystemWindowsDirectory()",
	} {
		if !strings.Contains(compacto, esperado) {
			t.Errorf("falta %q (o programa vem da pasta do sistema, de uma lista fixa)", esperado)
		}
	}
	lista := regexp.MustCompile(`(?s)var programasDoSistema = map\[string\]bool\{(.*?)\}`).FindStringSubmatch(codigo)
	if lista == nil {
		t.Fatal("não achei a lista programasDoSistema")
	}
	var nomes []string
	for _, m := range regexp.MustCompile(`(programa[A-Za-z]+): true`).FindAllStringSubmatch(lista[1], -1) {
		nomes = append(nomes, m[1])
	}
	sort.Strings(nomes)
	if strings.Join(nomes, ",") != "programaChkdsk,programaDism,programaMsiexec,programaNetsh,programaSfc" {
		t.Errorf("a lista de programas do sistema mudou: %v", nomes)
	}
	// The fixed commands, exactly as approved: every call of rodarDoSistema and its literal arguments.
	var achadas []string
	for _, m := range regexp.MustCompile(`rodarDoSistema\(ctx, ([^)]*)\)`).FindAllStringSubmatch(codigo, -1) {
		achadas = append(achadas, strings.Join(strings.Fields(m[1]), " "))
	}
	sort.Strings(achadas)
	esperadas := []string{
		`programaChkdsk, volume, "/scan"`,
		`programaDism, "/Online", "/Cleanup-Image", "/RestoreHealth"`,
		`programaMsiexec, "/x", produto, "/qn", "/norestart"`,
		`programaNetsh, "int", "ip", "reset"`,
		`programaNetsh, "winsock", "reset"`,
		`programaSfc, "/scannow"`,
	}
	sort.Strings(esperadas)
	if strings.Join(achadas, "\n") != strings.Join(esperadas, "\n") {
		t.Errorf("os comandos fixos fogem do combinado:\n achei:    %q\n esperado: %q", achadas, esperadas)
	}
	for _, proibido := range []string{`"cmd`, "powershell", `"sh"`, "wmic", `"start`, "/c", "Getenv", "LookPath", "Env =", "Shell", "cleanmgr"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o arquivo dos programas não pode ter %q", proibido)
		}
	}
	// The product code and the volume are checked before they become an argument.
	if !strings.Contains(codigo, "formatoDoVolume.MatchString(volume)") {
		t.Error("o volume do chkdsk tem de ser conferido")
	}
}

// Who may call the two runners: only the files of the executor that decide what to run, and the uninstaller only after its plan.
func TestSoOsArquivosCertosChamamOsProgramas(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		if a.caminho == arquivoDosProgramas {
			continue
		}
		if strings.Contains(codigo, "rodarDoSistema(") && a.caminho != arquivoDosReparos && a.caminho != arquivoDaDesinstalacao {
			t.Errorf("%s chama rodarDoSistema", a.caminho)
		}
		if strings.Contains(codigo, "rodarDesinstalador(") && a.caminho != arquivoDaDesinstalacao {
			t.Errorf("%s chama rodarDesinstalador", a.caminho)
		}
	}
	codigo := codigoDe(t, arquivoDaDesinstalacao)
	if n := strings.Count(codigo, "rodarDesinstalador("); n != 1 {
		t.Fatalf("o desinstalador do programa roda em %d lugares (esperava 1)", n)
	}
	plano := strings.Index(codigo, "planoUnico(achados)")
	disco := strings.Index(codigo, "programaNumDiscoFixo(plano.Programa)")
	roda := strings.Index(codigo, "rodarDesinstalador(")
	if plano < 0 || disco < 0 || roda < 0 || !(plano < roda && disco < roda) || !strings.Contains(codigo, "acoes.PlanoDeDesinstalacao(d)") {
		t.Error("o desinstalador do programa só roda depois do plano (pasta de programas, .exe simples) e da conferência do disco fixo")
	}
	for _, c := range []string{"acoes.ValidarAlvo(acoes.ProgramaDesinstalar", "inventario.Texto("} {
		if !strings.Contains(codigo, c) {
			t.Errorf("a desinstalação precisa de %q", c)
		}
	}
	// The only things sent to the system as text from the machine are the plan's, never the name the server sent.
	if strings.Contains(codigo, "rodarDesinstalador(ctx, nome") || strings.Contains(codigo, "executarMsiexecDesinstalar(ctx, nome") {
		t.Error("o nome que veio do servidor nunca é um comando")
	}
}

// The uninstall lookup only READS the registry, in the two Uninstall keys and nothing else.
func TestADesinstalacaoSoLeOsRegistrosDeDesinstalacao(t *testing.T) {
	codigo := codigoDe(t, arquivoDaDesinstalacao)
	if n := strings.Count(codigo, "registry.OpenKey("); n != 2 {
		t.Errorf("a desinstalação abre %d chaves do registro (esperava 2: a lista e cada programa)", n)
	}
	for _, c := range []string{`SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`, `SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall`} {
		if !strings.Contains(codigo, c) {
			t.Errorf("falta a chave %s", c)
		}
	}
	if strings.Count(codigo, "SOFTWARE\\") != 2 || strings.Count(codigo, "SYSTEM\\") != 0 || strings.Count(codigo, "HARDWARE\\") != 0 {
		t.Error("a desinstalação lê chaves além das duas de desinstalação")
	}
	if !strings.Contains(codigo, "registry.QUERY_VALUE") || !strings.Contains(codigo, "registry.ENUMERATE_SUB_KEYS") {
		t.Error("as chaves são abertas só para ler")
	}
	for _, proibido := range []string{"registry.WRITE", "registry.ALL_ACCESS", "registry.SET_VALUE", "registry.CREATE_SUB_KEY", "CreateKey", "DeleteKey", "DeleteValue", "SetStringValue", "SetDWordValue", "registry.CURRENT_USER", "os.Remove", "os.WriteFile"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("a desinstalação menciona %q", proibido)
		}
	}
}

// Service control: through the service manager only, with the three controls and nothing else.
func TestOControleDeServicosSoLigaParaEReinicia(t *testing.T) {
	codigo := codigoDe(t, arquivoDosServicos)
	for _, proibido := range []string{"os/exec", "CreateService", "DeleteService", "UpdateConfig", "SetRecoveryActions", "ChangeServiceConfig", "svc.Pause", "svc.Continue", "svc.Shutdown", "registry.", "net.Dial", "os.Remove"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o controle de serviços menciona %q", proibido)
		}
	}
	if !strings.Contains(codigo, "acoes.ValidarAlvo(acao, nome)") {
		t.Error("o nome do serviço tem de ser conferido de novo (formato e lista protegida) antes de abrir o serviço")
	}
	if strings.Count(codigo, "m.OpenService(") != 1 {
		t.Error("o controle abre um serviço só, pelo nome conferido")
	}
}

// The temperature: ONE query, one namespace, one field; the helper has ONE caller and it passes constants.
func TestATemperaturaFazUmaConsultaFixa(t *testing.T) {
	codigo := codigoDe(t, arquivoDaTemperatura)
	if n := strings.Count(codigo, "SELECT"); n != 1 {
		t.Errorf("o arquivo da temperatura tem %d consultas (esperava 1)", n)
	}
	for _, c := range []string{
		`consultaDaTemperatura = "SELECT CurrentTemperature FROM MSAcpi_ThermalZoneTemperature"`, "espacoDeNomesWmi      = `root\\wmi`",
		`campoDaTemperatura    = "CurrentTemperature"`,
	} {
		if !strings.Contains(codigo, c) {
			t.Errorf("falta a constante %q", c)
		}
	}
	if n := strings.Count(codigo, "numerosDoWmi("); n != 2 { // the definition and the one call
		t.Errorf("numerosDoWmi aparece %d vezes (a definição e UMA chamada)", n)
	}
	if !strings.Contains(codigo, "numerosDoWmi(espacoDeNomesWmi, consultaDaTemperatura, campoDaTemperatura)") {
		t.Error("a única chamada passa as três constantes")
	}
	for _, proibido := range []string{"Win32_", "os/exec", "Put_", "Delete", "ExecMethod", "InstancesOf", "SpawnInstance", "net/http", "os.Remove"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o arquivo da temperatura menciona %q", proibido)
		}
	}
	// WMI is used nowhere else: the name of its scripting object appears only here.
	for _, a := range codigoDeProducao(t) {
		if a.caminho != arquivoDaTemperatura && (strings.Contains(semComentarios(a), "SWbem") || strings.Contains(semComentarios(a), "ConnectServer")) {
			t.Errorf("%s usa WMI: só %s pode", a.caminho, arquivoDaTemperatura)
		}
	}
}

// The repairs clean only through the guarded helper and never touch what is not temporary.
func TestOsReparosSoLimpamPeloAjudanteComCuidado(t *testing.T) {
	codigo := codigoDe(t, arquivoDosReparos)
	for _, proibido := range []string{"os.Remove(", "os.RemoveAll", "os.Rename", "os.WriteFile", "os.Create", "Documents", "Desktop", "Downloads", "Chrome", "Login Data", "registry.", "AppData"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("os reparos mencionam %q", proibido)
		}
	}
	if n := strings.Count(codigo, "acoes.LimparPasta("); n != 2 {
		t.Errorf("os reparos limpam pastas em %d lugares (esperava 2: lixeiras e cache do Windows Update)", n)
	}
	for _, c := range []string{`"SoftwareDistribution", "Download"`, "$Recycle.Bin", `"wuauserv"`} {
		if !strings.Contains(codigo, c) {
			t.Errorf("falta %q", c)
		}
	}
	// Only a profile folder of a recycle bin is entered (S-1-5-...), never anything else.
	if !strings.Contains(codigo, `"S-1-5-"`) {
		t.Error("só as pastas de perfil da lixeira (S-1-5-...) são limpas")
	}
}

// The search for Windows updates (David, 2026-11-06): it only SEARCHES. Never download, install, hide, schedule or change anything.
func TestABuscaDeAtualizacoesSoBusca(t *testing.T) {
	codigo := codigoDe(t, arquivoDasAtualizacoes)
	if !strings.Contains(strings.Join(strings.Fields(codigo), " "), `criterioDaBusca = "IsInstalled=0 and IsHidden=0"`) {
		t.Error("o critério da busca é uma constante: não instalado e não oculto")
	}
	for _, proibido := range []string{
		"CreateUpdateDownloader", "CreateUpdateInstaller", `"Download"`, "Download(", "Install(", `"Install`, "BeginInstall", "Commit", "Hidden =", "IsHidden =",
		"AutoSelectOnWebSites", "AcceptEula", "ScheduledInstallation", "ServiceManager", "AddService", "RegisterServiceWithAU", "os/exec", "net/http",
		"os.Remove", "os.WriteFile", "registry.", "Shell",
	} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o arquivo da busca de atualizações menciona %q", proibido)
		}
	}
	// The members it asks of the update objects, all constants: nothing else.
	var nomes []string
	for _, m := range regexp.MustCompile(`invocar\("([A-Za-z]+)"`).FindAllStringSubmatch(codigo, -1) {
		nomes = append(nomes, m[1])
	}
	sort.Strings(nomes)
	quer := "Count,CreateUpdateSearcher,IsDownloaded,Item,MsrcSeverity,RebootRequired,Search,Title,Type,Updates"
	if got := strings.Join(nomes, ","); !sameSet(got, quer) {
		t.Errorf("os membros pedidos ao Windows Update mudaram:\n achei:    %s\n esperado: %s", got, quer)
	}
	// The text of what is searched never comes from the server: no parameter of the action reaches the criteria.
	if strings.Contains(codigo, "func (sistemaDoExecutor) BuscarAtualizacoes(") && !strings.Contains(codigo, "BuscarAtualizacoes() (acoes.Atualizacoes, error)") {
		t.Error("a busca não recebe parâmetro")
	}
}

// sameSet compares two comma lists without caring about order or repeats.
func sameSet(a, b string) bool {
	m := map[string]bool{}
	for _, x := range strings.Split(a, ",") {
		m[x] = true
	}
	n := map[string]bool{}
	for _, x := range strings.Split(b, ",") {
		n[x] = true
	}
	if len(m) != len(n) {
		return false
	}
	for k := range m {
		if !n[k] {
			return false
		}
	}
	return true
}

// The COM helper is used by exactly two files, and only they create COM objects.
func TestSoDoisArquivosCriamObjetosCom(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		if a.caminho == arquivoDoCom {
			continue
		}
		if strings.Contains(codigo, "criarObjetoCom(") && a.caminho != arquivoDaTemperatura && a.caminho != arquivoDasAtualizacoes {
			t.Errorf("%s cria objetos COM: só %s e %s podem", a.caminho, arquivoDaTemperatura, arquivoDasAtualizacoes)
		}
		if (strings.Contains(codigo, "CoCreateInstance") || strings.Contains(codigo, "iniciarCom(")) && a.caminho != arquivoDaTemperatura && a.caminho != arquivoDasAtualizacoes {
			t.Errorf("%s usa COM direto", a.caminho)
		}
	}
	// Each of the two creates the ones it was approved for, and nothing else.
	if n := strings.Count(codigoDe(t, arquivoDaTemperatura), "criarObjetoCom("); n != 1 {
		t.Errorf("a temperatura cria %d objetos COM (esperava 1: o localizador do WMI)", n)
	}
	if n := strings.Count(codigoDe(t, arquivoDasAtualizacoes), "criarObjetoCom("); n != 2 {
		t.Errorf("a busca cria %d objetos COM (esperava 2: a sessão e as informações do sistema)", n)
	}
}
