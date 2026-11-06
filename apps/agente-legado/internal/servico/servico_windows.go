//go:build windows

package servico

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"

	"cybertec/agente-legado/internal/config"
	"cybertec/agente-legado/internal/estado"
	"cybertec/agente-legado/internal/falha"
)

// PastaDados is %ProgramData%\Cybertec\Agente.
func PastaDados() (string, error) {
	base, err := windows.KnownFolderPath(windows.FOLDERID_ProgramData, 0)
	if err != nil {
		return "", err
	}
	return filepath.Join(base, "Cybertec", "Agente"), nil
}

// PastaPrograma is %ProgramFiles%\Cybertec\Agente.
func PastaPrograma() (string, error) {
	base, err := windows.KnownFolderPath(windows.FOLDERID_ProgramFiles, 0)
	if err != nil {
		return "", err
	}
	return filepath.Join(base, "Cybertec", "Agente"), nil
}

// EhAdministrador tells whether this process runs elevated.
// DescricaoDoServico is what the service manager shows. The legacy agent only does inventory: it never promises actions.
const DescricaoDoServico = "Envia à Cybertec que esta máquina está ligada e a lista do que há nela (inventário). Não abre portas e não executa nenhuma ação na máquina."

// ProgramaDe32EmWindowsDe64 is true for the 32-bit program running on a 64-bit Windows (WOW64). That mix would install into "Program
// Files (x86)" and the guide, the kit and the updater all assume "Program Files"; the installer refuses it and asks for the 64-bit program.
func ProgramaDe32EmWindowsDe64() bool {
	var wow64 bool
	if err := windows.IsWow64Process(windows.CurrentProcess(), &wow64); err != nil {
		return false
	}
	return wow64
}

func EhAdministrador() bool {
	// OpenCurrentProcessToken, not GetCurrentProcessToken: the pseudo-handle of the process token exists only from Windows 8, and the
	// legacy agent runs on Windows 7 (internal/regras/api_win7_test.go).
	t, err := windows.OpenCurrentProcessToken()
	if err != nil {
		return false
	}
	defer t.Close()
	return t.IsElevated()
}

// aplicarDACL replaces the folder's permissions with the given SDDL, protected (no inheritance).
func aplicarDACL(caminho, sddl string) error {
	sd, err := windows.SecurityDescriptorFromString(sddl)
	if err != nil {
		return err
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		return err
	}
	return windows.SetNamedSecurityInfo(caminho, windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, dacl, nil)
}

// DACLDe returns the folder's permissions as an SDDL string (for diagnostics and tests).
func DACLDe(caminho string) (string, error) {
	sd, err := windows.GetNamedSecurityInfo(caminho, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return "", err
	}
	return sd.String(), nil
}

// Instalar installs and starts the service. It needs an elevated process.
//
//  1. copies the program to %ProgramFiles%\Cybertec\Agente (writable only by administrators);
//  2. creates the service with the virtual account, a restricted service SID, the smallest set of
//     privileges, automatic start and restart on failure;
//  3. creates the data folder with permission only for SYSTEM, the Administrators and the service;
//  4. writes config.json (the server address) and starts the service, which then waits for an
//     enrollment (`agente registrar`) and sends nothing until it has a token.
func Instalar(origemExe, servidor string) (erro error) {
	if !EhAdministrador() {
		return errors.New("execute como administrador")
	}
	if _, err := config.ValidarServidor(servidor); err != nil {
		return err
	}
	pastaPrograma, err := PastaPrograma()
	if err != nil {
		return falha.De("pastas", "descobrir as pastas do programa", err)
	}
	pastaDados, err := PastaDados()
	if err != nil {
		return falha.De("pastas", "descobrir as pastas do programa", err)
	}
	m, err := mgr.Connect()
	if err != nil {
		return falha.De("gerenciador", "falar com o gerenciador de serviços do Windows", err)
	}
	defer m.Disconnect()
	if s, err := m.OpenService(Nome); err == nil {
		s.Close()
		return &falha.Aviso{Texto: "o serviço já está instalado: use 'agente remover' antes"}
	}

	// From here on, if anything fails nothing of this installation stays behind: the service, the data folder and the
	// program folder that THIS run created are removed (what already existed before is not touched).
	_, errP := os.Stat(pastaPrograma)
	criouPrograma := errors.Is(errP, os.ErrNotExist)
	_, errD := os.Stat(pastaDados)
	criouDados := errors.Is(errD, os.ErrNotExist)
	defer func() {
		if erro == nil {
			return
		}
		// (The service is deleted by the deferred function registered after it was created, which runs BEFORE this one
		// and while the service handle is still open.)
		if criouDados {
			_ = os.RemoveAll(pastaDados)
			RemoverPaiSeVazio(pastaDados, nil, false)
		}
		if criouPrograma {
			_ = os.RemoveAll(pastaPrograma)
			RemoverPaiSeVazio(pastaPrograma, nil, false)
		}
	}()

	if err := os.MkdirAll(pastaPrograma, 0o755); err != nil {
		return falha.De("pasta_programa", "criar a pasta do programa", err)
	}
	if err := aplicarDACL(pastaPrograma, SDDLPrograma); err != nil {
		return falha.De("protege_programa", "proteger a pasta do programa", err)
	}
	destino := filepath.Join(pastaPrograma, "agente.exe")
	if err := copiarArquivo(origemExe, destino); err != nil {
		return falha.De("copiar", "copiar o programa", err)
	}

	s, err := m.CreateService(Nome, destino, mgr.Config{
		DisplayName:      "Cybertec Agente de Coleta",
		Description:      DescricaoDoServico,
		StartType:        mgr.StartAutomatic,
		DelayedAutoStart: true,
		ServiceStartName: Conta,
		SidType:          windows.SERVICE_SID_TYPE_RESTRICTED,
	}, "servico")
	if err != nil {
		return falha.De("criar_servico", "criar o serviço do Windows", err)
	}
	defer s.Close()
	defer func() {
		if erro != nil {
			_ = s.Delete()
		}
	}()

	if err := privilegiosMinimos(s); err != nil {
		return falha.De("limita_servico", "limitar o que o serviço pode fazer", err)
	}
	acoes := []mgr.RecoveryAction{
		{Type: mgr.ServiceRestart, Delay: 60 * time.Second},
		{Type: mgr.ServiceRestart, Delay: 60 * time.Second},
		{Type: mgr.ServiceRestart, Delay: 5 * time.Minute},
	}
	if err := s.SetRecoveryActions(acoes, 86400); err != nil {
		return falha.De("reinicio", "configurar o reinício do serviço", err)
	}
	// The second service of the self-update (start on demand; only this service may start it).
	if err := criarAtualizador(m, destino); err != nil {
		return falha.De("criar_atualizador", "criar o componente de atualização do agente", err)
	}
	defer func() {
		if erro != nil {
			_ = removerAtualizador(m)
		}
	}()
	if err := os.MkdirAll(pastaDados, 0o700); err != nil {
		return falha.De("pasta_dados", "criar a pasta de dados", err)
	}
	if err := aplicarDACL(pastaDados, SDDLDados(SIDDoServico(Nome))); err != nil {
		return falha.De("protege_dados", "proteger a pasta de dados", err)
	}
	caminhos := config.NovosCaminhos(pastaDados)
	novaConfig, _ := configDaInstalacao(config.Config{}, servidor)
	if err := config.Salvar(caminhos.Config, novaConfig); err != nil {
		return falha.De("gravar_endereco", "gravar o endereço do servidor", err)
	}
	if err := s.Start(); err != nil {
		return falha.De("iniciar", "iniciar o serviço", err)
	}
	return nil
}

// privilegiosMinimos leaves the service process with SeChangeNotifyPrivilege only (it lets the
// process walk folders). Every other privilege that the account would get by default is removed.
func privilegiosMinimos(s *mgr.Service) error {
	multi, err := multiSZ(PrivilegiosDoServico...)
	if err != nil {
		return err
	}
	// SERVICE_REQUIRED_PRIVILEGES_INFOW: a pointer to a double-NUL-terminated list.
	info := struct{ privilegios *uint16 }{privilegios: &multi[0]}
	return windows.ChangeServiceConfig2(s.Handle, windows.SERVICE_CONFIG_REQUIRED_PRIVILEGES_INFO,
		(*byte)(unsafe.Pointer(&info)))
}

// PrivilegiosDoServico is the whole list of privileges the service process keeps.
var PrivilegiosDoServico = []string{"SeChangeNotifyPrivilege"}

// multiSZ builds the REG_MULTI_SZ-style list the Windows API wants: every name ends in NUL and a last
// NUL ends the list. (windows.UTF16FromString refuses a string with a NUL inside, so the NULs cannot be
// put in a single string: that was the bug of the first version, found when the service was installed
// for real in the test virtual machine.)
func multiSZ(nomes ...string) ([]uint16, error) {
	var r []uint16
	for _, n := range nomes {
		u, err := windows.UTF16FromString(n) // ends with its own NUL
		if err != nil {
			return nil, err
		}
		r = append(r, u...)
	}
	return append(r, 0), nil
}

func copiarArquivo(origem, destino string) error {
	if filepath.Clean(origem) == filepath.Clean(destino) {
		return nil
	}
	in, err := os.Open(origem)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := destino + ".novo"
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, destino)
}

// Remover stops and deletes the service and erases the data folder (token, state, log).
func Remover() (Relatorio, error) {
	var r Relatorio
	if !EhAdministrador() {
		return r, errPrecisaDeAdministrador
	}
	m, err := mgr.Connect()
	if err != nil {
		return r, comoErroDeAdministrador(err)
	}
	defer m.Disconnect()
	if s, err := m.OpenService(Nome); err == nil {
		_ = pararEEsperar(s, 30*time.Second)
		if err := s.Delete(); err != nil {
			s.Close()
			return r, comoErroDeAdministrador(fmt.Errorf("remover o serviço: %w", err))
		}
		s.Close()
		r.ServicoRemovido = true
	}
	// The updater goes with it (no error stops the removal of the agent: the agent service is already gone).
	_ = removerAtualizador(m)
	if pasta, err := PastaDados(); err == nil {
		// The token goes first and on its own: if it cannot be erased the removal fails loudly instead of
		// leaving a token on the disk and printing a success.
		if err := ApagarSegredosLocais(pasta); err != nil {
			return r, fmt.Errorf("o token local não pôde ser apagado: %w", err)
		}
		r.SegredosApagados = true
		if err := os.RemoveAll(pasta); err != nil {
			r.Avisos = append(r.Avisos, "a pasta de dados não pôde ser apagada: "+err.Error())
		} else {
			r.DadosRemovidos = true
			RemoverPaiSeVazio(pasta, nil, false)
		}
	}
	if pasta, err := PastaPrograma(); err == nil {
		// What is in use (this very program, when it is run from its own folder) cannot be deleted now: it is marked
		// for deletion at the next restart of Windows (needs the administrator, which this function already requires).
		res, err := ApagarPastaDoProgramaDeVerdade(pasta, agendarParaOReinicio)
		r.RegistrarPrograma(pasta, res, err)
		if err == nil {
			RemoverPaiSeVazio(pasta, agendarParaOReinicio, !res.Apagada)
		}
	}
	return r, nil
}

// errPrecisaDeAdministrador is what the technician reads when the uninstaller is not run as administrator.
var errPrecisaDeAdministrador = errors.New("o desinstalador precisa de administrador: abra o Prompt de Comando (ou o Terminal do Windows) com o botão direito, escolha \"Executar como administrador\" e rode de novo")

// EhAcessoNegado says whether an error is Windows' "access denied" (also when wrapped).
func EhAcessoNegado(err error) bool { return errors.Is(err, windows.ERROR_ACCESS_DENIED) }

// comoErroDeAdministrador turns a Windows "access denied" into the same clear message: the process can look elevated and
// still be refused by the service manager (a reduced token of an administrator), and "Acesso negado" alone tells the
// technician nothing.
func comoErroDeAdministrador(err error) error {
	if errors.Is(err, windows.ERROR_ACCESS_DENIED) {
		return errPrecisaDeAdministrador
	}
	return err
}

// agendarParaOReinicio marks a file or an empty folder to be deleted by Windows at the next restart (MoveFileEx with
// no destination and MOVEFILE_DELAY_UNTIL_REBOOT). It needs the administrator.
func agendarParaOReinicio(caminho string) error {
	p, err := windows.UTF16PtrFromString(caminho)
	if err != nil {
		return err
	}
	return windows.MoveFileEx(p, nil, windows.MOVEFILE_DELAY_UNTIL_REBOOT)
}

func pararEEsperar(s *mgr.Service, limite time.Duration) error {
	return pararEEsperarCom(s, limite, time.Sleep)
}

// controleDeServico is what stopping a service needs (a *mgr.Service has both methods); a fake stands in for it in tests.
type controleDeServico interface {
	Query() (svc.Status, error)
	Control(c svc.Cmd) (svc.Status, error)
}

const passoDeEspera = 300 * time.Millisecond

// pararEEsperarCom stops the service and waits until it is stopped. A service that is still STARTING (it was started a
// moment ago, as the installation does just before registering) refuses a stop request, so it is waited on until it runs;
// a refusal by "cannot accept control" is tried again at the next turn instead of being a failure.
func pararEEsperarCom(s controleDeServico, limite time.Duration, dormir func(time.Duration)) error {
	voltas := int(limite / passoDeEspera)
	for i := 0; i < voltas; i++ {
		st, err := s.Query()
		if err != nil {
			return err
		}
		switch st.State {
		case svc.Stopped:
			return nil
		case svc.StartPending, svc.ContinuePending, svc.PausePending, svc.StopPending:
			// Not ready to be asked to stop, or already stopping: wait.
		default:
			if _, err := s.Control(svc.Stop); err != nil &&
				!errors.Is(err, windows.ERROR_SERVICE_CANNOT_ACCEPT_CTRL) && !errors.Is(err, windows.ERROR_SERVICE_NOT_ACTIVE) {
				return err
			}
		}
		dormir(passoDeEspera)
	}
	return errors.New("o serviço não parou a tempo")
}

// Registrar hands an installation code to the service. The service itself does the enrollment, so
// the token is protected by DPAPI in the SERVICE's account (the only one that can read it later):
// an administrator running this program could not do it. The code goes as a start argument of the
// service (kept by the service manager, not written to any file), and the answer is read from
// estado.json.
func Registrar(codigo string, espera time.Duration) (estado.Registro, error) {
	var r estado.Registro
	if !EhAdministrador() {
		return r, errors.New("execute como administrador")
	}
	pasta, err := PastaDados()
	if err != nil {
		return r, err
	}
	caminhos := config.NovosCaminhos(pasta)
	m, err := mgr.Connect()
	if err != nil {
		return r, err
	}
	defer m.Disconnect()
	s, err := m.OpenService(Nome)
	if err != nil {
		return r, errors.New("o serviço não está instalado: rode 'agente instalar' primeiro")
	}
	defer s.Close()
	if err := pararEEsperar(s, 30*time.Second); err != nil {
		return r, err
	}
	inicio := time.Now().Add(-2 * time.Second)
	if err := s.Start(codigo); err != nil {
		return r, fmt.Errorf("iniciar o serviço: %w", err)
	}
	fim := time.Now().Add(espera)
	for time.Now().Before(fim) {
		time.Sleep(500 * time.Millisecond)
		e, err := estado.Carregar(caminhos.Estado)
		if err == nil && e.Registro != nil && e.Registro.Em.After(inicio) {
			return *e.Registro, nil
		}
	}
	return r, errors.New("o serviço não respondeu a tempo: veja o arquivo agente.log na pasta de dados")
}

// Manipulador is the service handler: it runs `Executar` until the service manager says stop.
type Manipulador struct {
	// Executar gets the installation code when the service was started with one ("" otherwise).
	Executar func(ctx context.Context, codigo string) error
}

// Execute implements svc.Handler. args[0] is the service name; args[1], if present, is the code.
func (h *Manipulador) Execute(args []string, r <-chan svc.ChangeRequest, s chan<- svc.Status) (bool, uint32) {
	const aceita = svc.AcceptStop | svc.AcceptShutdown
	s <- svc.Status{State: svc.StartPending}
	codigo := ""
	if len(args) > 1 {
		codigo = args[1]
	}
	ctx, cancelar := context.WithCancel(context.Background())
	defer cancelar()
	pronto := make(chan error, 1)
	go func() { pronto <- h.Executar(ctx, codigo) }()
	s <- svc.Status{State: svc.Running, Accepts: aceita}
	for {
		select {
		case c := <-r:
			switch c.Cmd {
			case svc.Interrogate:
				s <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				s <- svc.Status{State: svc.StopPending}
				cancelar()
				select {
				case <-pronto:
				case <-time.After(20 * time.Second):
				}
				return false, 0
			}
		case err := <-pronto:
			// The worker ended by itself: that is not expected, say so to the service manager.
			if err != nil {
				return false, 1
			}
			return false, 0
		}
	}
}

// Rodar hands the process to the service manager.
func Rodar(h *Manipulador) error { return svc.Run(Nome, h) }

// EhServico tells whether this process was started by the service manager.
func EhServico() bool {
	ok, err := svc.IsWindowsService()
	return err == nil && ok
}

// SituacaoDoServico returns the service state, or ok=false when it is not installed.
func SituacaoDoServico() (estadoDoServico svc.State, instalado bool, err error) {
	m, err := mgr.Connect()
	if err != nil {
		return 0, false, err
	}
	defer m.Disconnect()
	s, err := m.OpenService(Nome)
	if err != nil {
		return 0, false, nil
	}
	defer s.Close()
	st, err := s.Query()
	if err != nil {
		return 0, true, err
	}
	return st.State, true, nil
}

// Situacao says what is already on the machine, for the guided installation: whether the service exists, which address is in
// its config and whether the machine has a token (was registered).
func Situacao() (instalado bool, servidor string, registrado bool, err error) {
	_, instalado, err = SituacaoDoServico()
	if err != nil {
		return false, "", false, err
	}
	if !instalado {
		return false, "", false, nil
	}
	pasta, err := PastaDados()
	if err != nil {
		return true, "", false, nil
	}
	caminhos := config.NovosCaminhos(pasta)
	if c, err := config.Carregar(caminhos.Config); err == nil {
		servidor = c.Servidor
	}
	_, errToken := os.Stat(caminhos.Token)
	return true, servidor, errToken == nil, nil
}

// Atualizar replaces the program of an existing installation and keeps everything else: the registration (token), the queue
// and the state stay where they are. The service is stopped, the old program is kept aside, the new one is copied and the
// service started; if anything fails the old program comes back and the service is started again, so the machine is left
// as it was.
func Atualizar(origemExe, servidor string) (erro error) {
	if !EhAdministrador() {
		return errors.New("execute como administrador")
	}
	if _, err := config.ValidarServidor(servidor); err != nil {
		return err
	}
	pastaPrograma, err := PastaPrograma()
	if err != nil {
		return falha.De("pastas", "descobrir as pastas do programa", err)
	}
	pastaDados, err := PastaDados()
	if err != nil {
		return falha.De("pastas", "descobrir as pastas do programa", err)
	}
	m, err := mgr.Connect()
	if err != nil {
		return falha.De("gerenciador", "falar com o gerenciador de serviços do Windows", err)
	}
	defer m.Disconnect()
	s, err := m.OpenService(Nome)
	if err != nil {
		return &falha.Aviso{Texto: "não há instalação para atualizar neste computador"}
	}
	defer s.Close()
	destino := filepath.Join(pastaPrograma, "agente.exe")
	guardado := destino + ".antigo"

	if err := pararEEsperar(s, 30*time.Second); err != nil {
		return falha.De("parar", "parar o serviço para atualizar", err)
	}
	temAntigo := false
	if err := os.Rename(destino, guardado); err == nil {
		temAntigo = true
	}
	defer func() {
		if erro == nil {
			_ = os.Remove(guardado)
			return
		}
		// Put the old program back and start the service again: the machine stays as it was.
		if temAntigo {
			_ = os.Remove(destino)
			_ = os.Rename(guardado, destino)
		}
		_ = s.Start()
	}()
	if filepath.Clean(origemExe) == filepath.Clean(destino) {
		// The installer was started from the installed program itself: it is already the program that is there.
		if temAntigo {
			_ = os.Rename(guardado, destino)
			temAntigo = false
		}
	} else if err := copiarArquivo(origemExe, destino); err != nil {
		return falha.De("copiar", "copiar o programa novo", err)
	}
	caminhos := config.NovosCaminhos(pastaDados)
	atual, errConfig := config.Carregar(caminhos.Config)
	// The address follows the kit and the self-update is turned on (an older agent had it off); the remote actions stay as they were.
	if novaConfig, mudou := configDaInstalacao(atual, servidor); errConfig != nil || mudou {
		if err := config.Salvar(caminhos.Config, novaConfig); err != nil {
			return falha.De("gravar_endereco", "gravar o endereço do servidor", err)
		}
	}
	if err := garantirAtualizador(m, destino); err != nil {
		return falha.De("criar_atualizador", "criar o componente de atualização do agente", err)
	}
	if err := s.Start(); err != nil {
		return falha.De("iniciar", "iniciar o serviço atualizado", err)
	}
	fim := time.Now().Add(20 * time.Second)
	for time.Now().Before(fim) {
		st, err := s.Query()
		if err == nil && st.State == svc.Running {
			return nil
		}
		time.Sleep(300 * time.Millisecond)
	}
	return falha.De("nao_subiu", "iniciar o serviço atualizado", errors.New("o serviço atualizado não ficou em execução a tempo"))
}

// DoZero removes the existing installation completely (token, queue and data included) and installs again. It refuses to run
// from inside the installed folder: the program that is running cannot erase itself.
func DoZero(origemExe, servidor string) error {
	pastaPrograma, err := PastaPrograma()
	if err != nil {
		return falha.De("pastas", "descobrir as pastas do programa", err)
	}
	if rel, err := filepath.Rel(pastaPrograma, filepath.Clean(origemExe)); err == nil && !strings.HasPrefix(rel, "..") {
		return &falha.Aviso{Texto: "para começar do zero, rode o instalador a partir de outra pasta (por exemplo, a que veio com o arquivo), não de dentro de Arquivos de Programas"}
	}
	r, err := Remover()
	if err != nil {
		return falha.De("apagar_antigo", "apagar a instalação antiga", err)
	}
	if !r.ProgramaRemovido {
		return &falha.Aviso{Texto: "a instalação antiga não pôde ser apagada por inteiro: reinicie o computador e rode de novo"}
	}
	return Instalar(origemExe, servidor)
}
