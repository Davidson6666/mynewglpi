//go:build windows

package servico

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/arquivo"
	"cybertec/agente/internal/config"
)

// NomeExecutor is the third service (stage 5, step 8; docs/etapa-5.md "Passo 8"): the privileged half of the remote actions.
// Like the updater it is installed stopped (start on demand), runs as LocalSystem only while it does ONE action of the catalog,
// makes no network call, and only the agent's own service may start it. It receives the action as three start arguments (id,
// code, warning time), refuses anything outside the catalog, writes the result next to the agent's data and stops.
const NomeExecutor = "CybertecExecutor"

// SDDLExecutor: the same permissions as the updater (the agent's service SID may only start it and read its state).
func SDDLExecutor(sidDoAgente string) string { return SDDLAtualizador(sidDoAgente) }

func criarExecutor(m *mgr.Mgr, destino string) error {
	s, err := m.CreateService(NomeExecutor, destino, mgr.Config{
		DisplayName: "Cybertec Executor de Ações",
		Description: "Faz uma ação de suporte da lista fixa (impressora, rede, temporários, reiniciar) quando o agente pede. Não faz chamadas de rede.",
		StartType:   mgr.StartManual,
	}, "executor")
	if err != nil {
		return err
	}
	defer s.Close()
	if err := aplicarDACLDoServico(NomeExecutor, SDDLExecutor(SIDDoServico(Nome))); err != nil {
		_ = s.Delete()
		return fmt.Errorf("permissões do executor: %w", err)
	}
	return nil
}

// garantirExecutor creates the executor when it does not exist (an installation made before the remote actions existed).
func garantirExecutor(m *mgr.Mgr, destino string) error {
	if s, err := m.OpenService(NomeExecutor); err == nil {
		s.Close()
		return nil
	}
	return criarExecutor(m, destino)
}

func removerExecutor(m *mgr.Mgr) error {
	s, err := m.OpenService(NomeExecutor)
	if err != nil {
		return nil
	}
	defer s.Close()
	_ = pararEEsperar(s, 30*time.Second)
	return s.Delete()
}

// PastaResultadosAcoes is where the executor writes the result of each action (inside the agent's protected data folder).
func PastaResultadosAcoes(dados string) string { return filepath.Join(dados, "acoes") }

// LerResultadoDaAcao reads and removes the result the executor left for the action (what the AGENT calls). The file is only read
// when its name is a UUID and it is small; anything else is ignored and removed. false = not there yet.
func LerResultadoDaAcao(dados, id string) (acoes.Resultado, bool) {
	var r acoes.Resultado
	if !acoes.IDValido(id) {
		return r, false
	}
	caminho := filepath.Join(PastaResultadosAcoes(dados), id+".json")
	bruto, err := os.ReadFile(caminho)
	if err != nil {
		return r, false
	}
	_ = os.Remove(caminho)
	if len(bruto) > 4<<10 || json.Unmarshal(bruto, &r) != nil {
		return acoes.Resultado{Resultado: acoes.ResultadoFalhou, Codigo: "resultado_ilegivel"}, true
	}
	switch r.Resultado {
	case acoes.ResultadoOK, acoes.ResultadoFalhou, acoes.ResultadoRecusada:
	default:
		return acoes.Resultado{Resultado: acoes.ResultadoFalhou, Codigo: "resultado_ilegivel"}, true
	}
	return r, true
}

// ExecutarExecutor runs the executor service. The service manager starts it as `agente.exe executor`; the action comes in the
// start arguments.
func ExecutarExecutor() error {
	return svc.Run(NomeExecutor, &manipuladorDoExecutor{})
}

type manipuladorDoExecutor struct{}

func (manipuladorDoExecutor) Execute(args []string, r <-chan svc.ChangeRequest, s chan<- svc.Status) (bool, uint32) {
	s <- svc.Status{State: svc.StartPending}
	pronto := make(chan struct{})
	// args[0] is the service name; the words of the action follow.
	var resto []string
	if len(args) > 1 {
		resto = args[1:]
	}
	// The hard limit depends on the action: 15 minutes, and 65 for the deep repair (DISM, SFC and CHKDSK).
	limite := acoes.PrazoDoExecutor("")
	if len(resto) >= 2 {
		limite = acoes.PrazoDoExecutor(resto[1])
	}
	go func() {
		defer close(pronto)
		executarPedido(resto)
	}()
	s <- svc.Status{State: svc.Running}
	for {
		select {
		case c := <-r:
			if c.Cmd == svc.Interrogate {
				s <- c.CurrentStatus
			}
		case <-pronto:
			return false, 0
		case <-time.After(limite):
			return false, 1 // a hard limit: never stay running forever
		}
	}
}

func executarPedido(args []string) {
	dados, err := PastaDados()
	if err != nil {
		return
	}
	// The daily health reading started by the agent itself (2026-11-05): read only, one file, no result for the server.
	if _, ok := acoes.EhLerSaude(args); ok {
		gravarSaude(dados)
		return
	}
	p, err := acoes.DeArgumentos(args)
	if err != nil {
		// Nothing outside the catalog runs. Without a valid id there is not even a place to write the refusal.
		return
	}
	res := acoes.Executar(p, sistemaDoExecutor{})
	pasta := PastaResultadosAcoes(dados)
	if os.MkdirAll(pasta, 0o700) != nil {
		return
	}
	bruto, err := json.Marshal(res)
	if err != nil {
		return
	}
	_ = arquivo.EscreverAtomico(filepath.Join(pasta, p.ID+".json"), bruto)
}

// ---------- the system work of each action ----------

type sistemaDoExecutor struct{}

var _ acoes.Sistema = sistemaDoExecutor{}

// ReiniciarSpooler stops the print spooler, removes (when asked) the files of the stuck queue, and starts it again. Only the
// files directly inside spool\PRINTERS are removed: no subfolder, no other place.
func (sistemaDoExecutor) ReiniciarSpooler(limparFila bool) (int64, error) {
	m, err := mgr.Connect()
	if err != nil {
		return 0, err
	}
	defer m.Disconnect()
	s, err := m.OpenService("Spooler")
	if err != nil {
		return 0, err
	}
	defer s.Close()
	if err := pararEEsperar(s, 60*time.Second); err != nil {
		return 0, err
	}
	var removidos int64
	if limparFila {
		win, err := windows.GetSystemWindowsDirectory()
		if err == nil {
			fila := filepath.Join(win, "System32", "spool", "PRINTERS")
			if entradas, err := os.ReadDir(fila); err == nil {
				for _, e := range entradas {
					info, err := e.Info()
					if err != nil || !info.Mode().IsRegular() {
						continue
					}
					if os.Remove(filepath.Join(fila, e.Name())) == nil {
						removidos++
					}
				}
			}
		}
	}
	if err := s.Start(); err != nil && !errors.Is(err, windows.ERROR_SERVICE_ALREADY_RUNNING) {
		return removidos, err
	}
	return removidos, nil
}

var (
	dnsapi                    = windows.NewLazySystemDLL("dnsapi.dll")
	procDnsFlushResolverCache = dnsapi.NewProc("DnsFlushResolverCache")
	iphlpapi                  = windows.NewLazySystemDLL("iphlpapi.dll")
	procGetInterfaceInfo      = iphlpapi.NewProc("GetInterfaceInfo")
	procIpRenewAddress        = iphlpapi.NewProc("IpRenewAddress")
)

// LimparDNS empties the DNS cache of Windows (the same as "ipconfig /flushdns").
func (sistemaDoExecutor) LimparDNS() error {
	if err := procDnsFlushResolverCache.Find(); err != nil {
		return err
	}
	r, _, _ := procDnsFlushResolverCache.Call()
	if r == 0 {
		return errors.New("DnsFlushResolverCache recusou")
	}
	return nil
}

// RenovarIP asks the DHCP server for the address of each adapter again (the same as "ipconfig /renew"), without releasing it
// first: an adapter that cannot renew keeps the address it has, so the machine never ends up without one. Adapters with a fixed
// address simply do not renew. Returns how many renewed.
func (sistemaDoExecutor) RenovarIP() (int64, error) {
	if err := procGetInterfaceInfo.Find(); err != nil {
		return 0, err
	}
	var tam uint32
	procGetInterfaceInfo.Call(0, uintptr(unsafe.Pointer(&tam)))
	if tam == 0 || tam > 1<<20 {
		return 0, errors.New("GetInterfaceInfo: tamanho")
	}
	buf := make([]byte, tam)
	if r, _, _ := procGetInterfaceInfo.Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&tam))); r != 0 {
		return 0, fmt.Errorf("GetInterfaceInfo: %d", r)
	}
	// IP_INTERFACE_INFO: LONG NumAdapters, then IP_ADAPTER_INDEX_MAP[] { ULONG Index; WCHAR Name[128] } (4 + 256 bytes).
	const tamMapa = 4 + 256
	n := int(int32(uint32(buf[0]) | uint32(buf[1])<<8 | uint32(buf[2])<<16 | uint32(buf[3])<<24))
	var renovados int64
	for i := 0; i < n && 4+(i+1)*tamMapa <= len(buf); i++ {
		mapa := unsafe.Pointer(&buf[4+i*tamMapa])
		if r, _, _ := procIpRenewAddress.Call(uintptr(mapa)); r == 0 {
			renovados++
		}
	}
	return renovados, nil
}

// LimparTemporarios removes the old temporary files of Windows (Windows\Temp) and, of each user profile of the machine, ONLY the
// folder AppData\Local\Temp (David, 2026-10-26). Nothing else of a profile is looked at.
func (sistemaDoExecutor) LimparTemporarios(idadeMinimaHoras int) (int64, int64, error) {
	antesDe := time.Now().Add(-time.Duration(idadeMinimaHoras) * time.Hour)
	var pastas []string
	if win, err := windows.GetSystemWindowsDirectory(); err == nil {
		pastas = append(pastas, filepath.Join(win, "Temp"))
	}
	perfis, errPerfis := pastasDosPerfis()
	for _, p := range perfis {
		pastas = append(pastas, filepath.Join(p, "AppData", "Local", "Temp"))
	}
	var arquivos, bytes int64
	for _, p := range pastas {
		a, b := acoes.LimparPasta(p, antesDe)
		arquivos += a
		bytes += b
	}
	return arquivos, bytes, errPerfis
}

const chavePerfis = `SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList`

// pastasDosPerfis lists the folders of the people's profiles (SIDs S-1-5-21-...): the system accounts are left out.
func pastasDosPerfis() ([]string, error) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, chavePerfis, registry.ENUMERATE_SUB_KEYS)
	if err != nil {
		return nil, err
	}
	nomes, err := k.ReadSubKeyNames(-1)
	k.Close()
	if err != nil {
		return nil, err
	}
	var pastas []string
	for _, sid := range nomes {
		if !strings.HasPrefix(sid, "S-1-5-21-") {
			continue
		}
		pk, err := registry.OpenKey(registry.LOCAL_MACHINE, chavePerfis+`\`+sid, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		caminho, _, err := pk.GetStringValue("ProfileImagePath")
		pk.Close()
		if err != nil || caminho == "" {
			continue
		}
		if expandido, err := registry.ExpandString(caminho); err == nil {
			caminho = expandido
		}
		pastas = append(pastas, filepath.Clean(caminho))
	}
	return pastas, nil
}

// GerarNfo makes the msinfo32 report of the action in the "nfo" folder of the agent's data (msinfo_windows.go): the one program the
// executor starts. The path is built here, never received.
func (sistemaDoExecutor) GerarNfo(id string) (int64, error) {
	dados, err := PastaDados()
	if err != nil {
		return 0, err
	}
	caminho, err := acoes.CaminhoDoNfo(dados, id)
	if err != nil {
		return 0, err
	}
	return GerarNfoEm(context.Background(), caminho, LimiteDoMsinfo)
}

var procSetComputerNameExW = windows.NewLazySystemDLL("kernel32.dll").NewProc("SetComputerNameExW")

// computerNamePhysicalDnsHostname is the COMPUTER_NAME_FORMAT that sets the host name (the NetBIOS name follows from it).
const computerNamePhysicalDnsHostname = 5

// computadorEmDominio says whether this computer belongs to an Active Directory domain (it would need the domain's credentials to be
// renamed, which the agent never has). Read only.
func computadorEmDominio() (bool, error) {
	var nome *uint16
	var tipo uint32
	if err := windows.NetGetJoinInformation(nil, &nome, &tipo); err != nil {
		return false, err
	}
	if nome != nil {
		_ = windows.NetApiBufferFree((*byte)(unsafe.Pointer(nome)))
	}
	return tipo == windows.NetSetupDomainName, nil
}

// RenomearComputador sets the Windows name of the computer (the same call the Settings use). It only takes effect after a restart. The
// name is checked again here, whatever came before. A computer in a domain is refused.
func (sistemaDoExecutor) RenomearComputador(nome string) error {
	if !acoes.NomeValido(nome) {
		return errors.New("nome fora do formato")
	}
	emDominio, err := computadorEmDominio()
	if err != nil {
		return err
	}
	if emDominio {
		return acoes.ErrComputadorEmDominio
	}
	n, err := windows.UTF16PtrFromString(nome)
	if err != nil {
		return err
	}
	if err := procSetComputerNameExW.Find(); err != nil {
		return err
	}
	if r, _, e := procSetComputerNameExW.Call(computerNamePhysicalDnsHostname, uintptr(unsafe.Pointer(n))); r == 0 {
		return e
	}
	return nil
}

// AgendarReinicio asks Windows to restart after `prazo` seconds. Windows itself shows the warning with the message and the
// countdown to whoever is using the machine; the programs left open are closed at the end of the time.
func (sistemaDoExecutor) AgendarReinicio(prazo int, mensagem string) error {
	if err := habilitarPrivilegio("SeShutdownPrivilege"); err != nil {
		return err
	}
	msg, err := windows.UTF16PtrFromString(mensagem)
	if err != nil {
		return err
	}
	const motivo = windows.SHTDN_REASON_FLAG_PLANNED | windows.SHTDN_REASON_MAJOR_OTHER | windows.SHTDN_REASON_MINOR_OTHER
	return windows.InitiateSystemShutdownEx(nil, msg, uint32(prazo), true, true, motivo)
}

func habilitarPrivilegio(nome string) error {
	var token windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_ADJUST_PRIVILEGES|windows.TOKEN_QUERY, &token); err != nil {
		return err
	}
	defer token.Close()
	var luid windows.LUID
	n, err := windows.UTF16PtrFromString(nome)
	if err != nil {
		return err
	}
	if err := windows.LookupPrivilegeValue(nil, n, &luid); err != nil {
		return err
	}
	tp := windows.Tokenprivileges{PrivilegeCount: 1}
	tp.Privileges[0] = windows.LUIDAndAttributes{Luid: luid, Attributes: windows.SE_PRIVILEGE_ENABLED}
	return windows.AdjustTokenPrivileges(token, false, &tp, 0, nil, nil)
}

// DefinirAcoesRemotas turns the remote actions of THIS machine on or off in config.json (administrator only) and restarts the
// service so that it takes effect. It touches nothing else of the configuration. The customer must also have the feature on in
// the server: this is the switch of the machine, that one is the switch of the customer.
func DefinirAcoesRemotas(ativas bool) error {
	if !EhAdministrador() {
		return errors.New("execute como administrador")
	}
	pasta, err := PastaDados()
	if err != nil {
		return err
	}
	caminhos := config.NovosCaminhos(pasta)
	cfg, err := config.Carregar(caminhos.Config)
	if err != nil {
		return fmt.Errorf("ler a configuração: %w", err)
	}
	if cfg.AcoesRemotas == ativas {
		return nil
	}
	cfg.AcoesRemotas = ativas
	if err := config.Salvar(caminhos.Config, cfg); err != nil {
		return fmt.Errorf("gravar a configuração: %w", err)
	}
	m, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer m.Disconnect()
	s, err := m.OpenService(Nome)
	if err != nil {
		return errors.New("o serviço não está instalado")
	}
	defer s.Close()
	if err := pararEEsperar(s, 30*time.Second); err != nil {
		return err
	}
	if err := s.Start(); err != nil && !errors.Is(err, windows.ERROR_SERVICE_ALREADY_RUNNING) {
		return err
	}
	return nil
}

// AcoesRemotasLigadas says what config.json holds now (false when it cannot be read).
func AcoesRemotasLigadas() bool {
	pasta, err := PastaDados()
	if err != nil {
		return false
	}
	cfg, err := config.Carregar(config.NovosCaminhos(pasta).Config)
	return err == nil && cfg.AcoesRemotas
}
