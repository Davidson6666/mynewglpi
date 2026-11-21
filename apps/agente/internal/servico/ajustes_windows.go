//go:build windows

package servico

import (
	"encoding/json"
	"errors"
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
	"cybertec/agente/internal/ajustes"
	"cybertec/agente/internal/arquivo"
)

// The Windows tweaks in the executor (David, 2026-11-19; docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md). The executor runs
// as LocalSystem and receives only the ID of a tweak; what each tweak does is the fixed catalog of internal/ajustes. This file is the
// system work: HKLM values under the allowed roots only, the start type of a service (never a protected one), hibernation through the
// Windows power function (no program is started), and the file of the previous values in the protected data folder of the agent.

var errChaveForaDaLista = errors.New("chave do registro fora da lista dos ajustes")
var errTipoDeValor = errors.New("tipo de valor do registro que os ajustes não tratam")

func chavePermitida(chave string) bool {
	if strings.Contains(chave, "..") || strings.HasPrefix(chave, `\`) {
		return false
	}
	for _, p := range ajustes.ChavesPermitidas() {
		if strings.HasPrefix(chave, p) {
			return true
		}
	}
	return false
}

// registroWindows is HKLM, 64-bit view, only under the allowed roots.
type registroWindows struct{}

func (registroWindows) Ler(chave, nome string) (ajustes.Valor, bool, error) {
	if !chavePermitida(chave) {
		return ajustes.Valor{}, false, errChaveForaDaLista
	}
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, chave, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if errors.Is(err, registry.ErrNotExist) {
		return ajustes.Valor{}, false, nil
	}
	if err != nil {
		return ajustes.Valor{}, false, err
	}
	defer k.Close()
	_, tipo, err := k.GetValue(nome, nil)
	if errors.Is(err, registry.ErrNotExist) {
		return ajustes.Valor{}, false, nil
	}
	if err != nil {
		return ajustes.Valor{}, false, err
	}
	switch tipo {
	case registry.DWORD:
		n, _, err := k.GetIntegerValue(nome)
		return ajustes.Valor{Tipo: ajustes.ValorDWord, DWord: uint32(n)}, true, err
	case registry.SZ:
		s, _, err := k.GetStringValue(nome)
		return ajustes.Valor{Tipo: ajustes.ValorTexto, Texto: s}, true, err
	}
	// Another type cannot be kept and restored exactly: the apply stops before writing anything.
	return ajustes.Valor{}, true, errTipoDeValor
}

func (registroWindows) Gravar(chave, nome string, v ajustes.Valor) error {
	if !chavePermitida(chave) {
		return errChaveForaDaLista
	}
	k, _, err := registry.CreateKey(registry.LOCAL_MACHINE, chave, registry.SET_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return err
	}
	defer k.Close()
	switch v.Tipo {
	case ajustes.ValorDWord:
		return k.SetDWordValue(nome, v.DWord)
	case ajustes.ValorTexto:
		return k.SetStringValue(nome, v.Texto)
	}
	return errTipoDeValor
}

func (registroWindows) Remover(chave, nome string) error {
	if !chavePermitida(chave) {
		return errChaveForaDaLista
	}
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, chave, registry.SET_VALUE|registry.WOW64_64KEY)
	if errors.Is(err, registry.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer k.Close()
	if err := k.DeleteValue(nome); err != nil && !errors.Is(err, registry.ErrNotExist) {
		return err
	}
	return nil
}

// inicioDe and tipoDeInicio translate the start type of the service manager. Boot and system starts are drivers: never a tweak.
func inicioDe(tipo uint32, atrasado bool) (ajustes.Inicio, error) {
	switch tipo {
	case mgr.StartDisabled:
		return ajustes.InicioDesabilitado, nil
	case mgr.StartManual:
		return ajustes.InicioManual, nil
	case mgr.StartAutomatic:
		if atrasado {
			return ajustes.InicioAutomaticoAtrasado, nil
		}
		return ajustes.InicioAutomatico, nil
	}
	return "", errors.New("tipo de início que os ajustes não tratam")
}

func tipoDeInicio(i ajustes.Inicio) (uint32, bool, error) {
	switch i {
	case ajustes.InicioDesabilitado:
		return mgr.StartDisabled, false, nil
	case ajustes.InicioManual:
		return mgr.StartManual, false, nil
	case ajustes.InicioAutomatico:
		return mgr.StartAutomatic, false, nil
	case ajustes.InicioAutomaticoAtrasado:
		return mgr.StartAutomatic, true, nil
	}
	return 0, false, errors.New("tipo de início desconhecido")
}

// servicosWindows changes ONLY the start type (and stops or starts). The protected services are refused by the engine before this.
type servicosWindows struct{}

func abrirServico(nome string) (*mgr.Mgr, *mgr.Service, bool, error) {
	m, err := mgr.Connect()
	if err != nil {
		return nil, nil, false, err
	}
	s, err := m.OpenService(nome)
	if errors.Is(err, windows.ERROR_SERVICE_DOES_NOT_EXIST) {
		m.Disconnect()
		return nil, nil, false, nil
	}
	if err != nil {
		m.Disconnect()
		return nil, nil, false, err
	}
	return m, s, true, nil
}

func (servicosWindows) Inicio(nome string) (ajustes.Inicio, bool, error) {
	m, s, existe, err := abrirServico(nome)
	if err != nil || !existe {
		return "", false, err
	}
	defer m.Disconnect()
	defer s.Close()
	c, err := s.Config()
	if err != nil {
		return "", true, err
	}
	i, err := inicioDe(c.StartType, c.DelayedAutoStart)
	return i, true, err
}

func (servicosWindows) DefinirInicio(nome string, i ajustes.Inicio) error {
	tipo, atrasado, err := tipoDeInicio(i)
	if err != nil {
		return err
	}
	m, s, existe, err := abrirServico(nome)
	if err != nil {
		return err
	}
	if !existe {
		return acoes.ErrServicoNaoExiste
	}
	defer m.Disconnect()
	defer s.Close()
	// Only the start type changes: every other field is SERVICE_NO_CHANGE.
	if err := windows.ChangeServiceConfig(s.Handle, windows.SERVICE_NO_CHANGE, tipo, windows.SERVICE_NO_CHANGE, nil, nil, nil, nil, nil, nil, nil); err != nil {
		return err
	}
	if tipo != mgr.StartAutomatic {
		return nil
	}
	info := windows.SERVICE_DELAYED_AUTO_START_INFO{}
	if atrasado {
		info.IsDelayedAutoStartUp = 1
	}
	return windows.ChangeServiceConfig2(s.Handle, windows.SERVICE_CONFIG_DELAYED_AUTO_START_INFO, (*byte)(unsafe.Pointer(&info)))
}

func (servicosWindows) Parar(nome string) error {
	m, s, existe, err := abrirServico(nome)
	if err != nil || !existe {
		return err
	}
	defer m.Disconnect()
	defer s.Close()
	st, err := s.Query()
	if err != nil {
		return err
	}
	if st.State == svc.Stopped {
		return nil
	}
	return pararServico(s, time.Sleep)
}

func (servicosWindows) Iniciar(nome string) error {
	m, s, existe, err := abrirServico(nome)
	if err != nil || !existe {
		return err
	}
	defer m.Disconnect()
	defer s.Close()
	return iniciarServico(s, time.Sleep)
}

// energiaWindows: hibernation through CallNtPowerInformation(SystemReserveHiberFile), what powercfg /hibernate does, without starting a
// program. The state is read from HibernateEnabled in Control\Power (written by Windows; read only here).
type energiaWindows struct{}

var (
	powrprof                   = windows.NewLazySystemDLL("powrprof.dll")
	procCallNtPowerInformation = powrprof.NewProc("CallNtPowerInformation")
)

const systemReserveHiberFile = 10

func (energiaWindows) Hibernacao() (bool, error) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Control\Power`, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return false, err
	}
	defer k.Close()
	n, _, err := k.GetIntegerValue("HibernateEnabled")
	if errors.Is(err, registry.ErrNotExist) {
		return true, nil
	}
	return n != 0, err
}

func (energiaWindows) DefinirHibernacao(ligada bool) error {
	var reservar byte
	if ligada {
		reservar = 1
	}
	r, _, _ := procCallNtPowerInformation.Call(systemReserveHiberFile, uintptr(unsafe.Pointer(&reservar)), 1, 0, 0)
	if r != 0 {
		return &acoes.ErroComCodigo{Codigo: uint32(r)}
	}
	return nil
}

// armazemArquivo is ajustes.json in the data folder of the agent (only SYSTEM and the administrators write there).
type armazemArquivo struct{ caminho string }

func (a armazemArquivo) Carregar() (map[string][]ajustes.Anterior, error) {
	dados, err := os.ReadFile(a.caminho)
	if errors.Is(err, os.ErrNotExist) {
		return map[string][]ajustes.Anterior{}, nil
	}
	if err != nil {
		return nil, err
	}
	r := map[string][]ajustes.Anterior{}
	if err := json.Unmarshal(dados, &r); err != nil {
		return nil, err
	}
	return r, nil
}

func (a armazemArquivo) Salvar(d map[string][]ajustes.Anterior) error {
	dados, err := json.Marshal(d)
	if err != nil {
		return err
	}
	return arquivo.EscreverAtomico(a.caminho, dados)
}

// novoMotor is the engine of the executor over the real Windows.
func novoMotor(pastaDados string) ajustes.Motor {
	return ajustes.Motor{
		Reg:      registroWindows{},
		Svc:      servicosWindows{},
		Pot:      energiaWindows{},
		Usr:      perfisWindows{},
		Win:      &windowsWindows{},
		Planos:   planosWindows{},
		Arm:      armazemArquivo{caminho: filepath.Join(pastaDados, "ajustes.json")},
		Catalogo: ajustes.Catalogo,
		// The same protected list as the service actions (with "stop" rules: Windows Update is never disabled).
		Protegido: func(nome string) bool { return acoes.ServicoProtegido(acoes.ServicoParar, nome) },
	}
}

func motorDoExecutor() (ajustes.Motor, error) {
	pasta, err := PastaDados()
	if err != nil {
		return ajustes.Motor{}, err
	}
	return novoMotor(pasta), nil
}

// AplicarAjuste, DesfazerAjuste and LerAjustes are the system work of the three tweak actions.
func (sistemaDoExecutor) AplicarAjuste(id string) (ajustes.Estado, error) {
	m, err := motorDoExecutor()
	if err != nil {
		return ajustes.EstadoDesconhecido, err
	}
	return m.Aplicar(id)
}

func (sistemaDoExecutor) DesfazerAjuste(id string) (ajustes.Estado, error) {
	m, err := motorDoExecutor()
	if err != nil {
		return ajustes.EstadoDesconhecido, err
	}
	return m.Desfazer(id)
}

func (sistemaDoExecutor) LerAjustes() (map[string]ajustes.Estado, error) {
	m, err := motorDoExecutor()
	if err != nil {
		return nil, err
	}
	return m.LerTodos(), nil
}
