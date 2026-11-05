//go:build windows

package coleta_windows

import (
	"errors"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/inventario"
)

// The collector's half of the machine health (2026-11-05): what the restricted account of the agent may read. The disks, the
// battery, the event log and BitLocker are read by the executor (internal/servico/saude_windows.go), once a day.

var (
	procGetTickCount64  = kernel32.NewProc("GetTickCount64")
	procGetFirmwareType = kernel32.NewProc("GetFirmwareType")
	tbs                 = windows.NewLazySystemDLL("tbs.dll")
	procTbsiDeviceInfo  = tbs.NewProc("Tbsi_GetDeviceInfo")
	slwga               = windows.NewLazySystemDLL("slwga.dll")
	procSLIsGenuine     = slwga.NewProc("SLIsGenuineLocal")
)

const (
	chaveSecureBoot      = `SYSTEM\CurrentControlSet\Control\SecureBoot\State`
	chaveFirewallPadrao  = `SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\StandardProfile`
	chaveFirewallPublico = `SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\PublicProfile`
	chaveReinicioCBS     = `SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending`
	chaveReinicioWU      = `SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired`
	chaveIniciar         = `SOFTWARE\Microsoft\Windows\CurrentVersion\Run`
	chaveIniciar32       = `SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run`
)

func saudeDoColetor(falha func(string)) *inventario.Saude {
	s := &inventario.Saude{Uso: &inventario.Uso{}, Windows: &inventario.WindowsSaude{}, Win11: &inventario.Win11{}}

	if procGetTickCount64.Find() == nil {
		ms, _, _ := procGetTickCount64.Call()
		dias := int(uint64(ms) / 86_400_000)
		s.Uso.DiasLigado = &dias
	} else {
		falha("tempo_ligado_nao_lido")
	}
	if p := cargaDaMemoria(); p != nil {
		s.Uso.MemoriaUsoPercent = p
	} else {
		falha("memoria_em_uso_nao_lida")
	}
	s.Uso.Inicializacao = append(nomesDosValores(chaveIniciar), nomesDosValores(chaveIniciar32)...)
	if s.Uso.Inicializacao == nil {
		s.Uso.Inicializacao = []string{}
	}

	s.Win11.Uefi = firmwareUEFI()
	s.Win11.Tpm2 = temTPM2()
	if v, ok := lerNumero(chaveSecureBoot, "UEFISecureBootEnabled"); ok {
		b := v == 1
		s.Win11.SecureBoot = &b
	} else if s.Win11.Uefi != nil && !*s.Win11.Uefi {
		// A BIOS (legacy) machine has no Secure Boot at all.
		b := false
		s.Win11.SecureBoot = &b
	}
	if s.Win11.Uefi == nil || s.Win11.Tpm2 == nil {
		falha("requisitos_win11_nao_lidos")
	}

	s.Windows.Ativado = windowsAtivado()
	if s.Windows.Ativado == nil {
		falha("ativacao_nao_lida")
	}
	padrao, ok1 := lerNumero(chaveFirewallPadrao, "EnableFirewall")
	publico, ok2 := lerNumero(chaveFirewallPublico, "EnableFirewall")
	if ok1 && ok2 {
		b := padrao == 1 && publico == 1
		s.Windows.FirewallLigado = &b
	} else {
		falha("firewall_nao_lido")
	}
	cbs, e1 := chaveExiste(chaveReinicioCBS)
	wu, e2 := chaveExiste(chaveReinicioWU)
	if e1 == nil && e2 == nil {
		b := cbs || wu
		s.Windows.ReinicioPendente = &b
	} else {
		falha("reinicio_pendente_nao_lido")
	}
	return s
}

func cargaDaMemoria() *int {
	if procGlobalMemoryStatusEx.Find() != nil {
		return nil
	}
	var m struct {
		Tamanho, Carga                                                                              uint32
		TotalFisica, FisicaLivre, TotalPaginacao, PaginacaoLivre, TotalVirtual, VirtualLivre, Extra uint64
	}
	m.Tamanho = uint32(unsafe.Sizeof(m))
	if r, _, _ := procGlobalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&m))); r == 0 || m.Carga > 100 {
		return nil
	}
	p := int(m.Carga)
	return &p
}

// firmwareUEFI: GetFirmwareType answers 1 for BIOS and 2 for UEFI.
func firmwareUEFI() *bool {
	if procGetFirmwareType.Find() != nil {
		return nil
	}
	var tipo uint32
	if r, _, _ := procGetFirmwareType.Call(uintptr(unsafe.Pointer(&tipo))); r == 0 || (tipo != 1 && tipo != 2) {
		return nil
	}
	b := tipo == 2
	return &b
}

// temTPM2 asks the TPM Base Services for the TPM version (TPM_DEVICE_INFO.tpmVersion: 1 = 1.2, 2 = 2.0). No TPM = false.
func temTPM2() *bool {
	if procTbsiDeviceInfo.Find() != nil {
		return nil
	}
	var info struct{ Versao, VersaoTPM, Interface, Revisao uint32 }
	const tbsSemTPM = 0x8028400F
	r, _, _ := procTbsiDeviceInfo.Call(uintptr(unsafe.Sizeof(info)), uintptr(unsafe.Pointer(&info)))
	var b bool
	switch uint32(r) {
	case 0:
		b = info.VersaoTPM == 2
	case tbsSemTPM:
		b = false
	default:
		return nil
	}
	return &b
}

// windowsAtivado asks the licensing service whether Windows is genuine (SLIsGenuineLocal with the application id of Windows).
func windowsAtivado() *bool {
	if procSLIsGenuine.Find() != nil {
		return nil
	}
	// {55c92734-d682-4d71-983e-d6ec3f16059f}: the SL application id of Windows.
	app := struct {
		D1     uint32
		D2, D3 uint16
		D4     [8]byte
	}{0x55c92734, 0xd682, 0x4d71, [8]byte{0x98, 0x3e, 0xd6, 0xec, 0x3f, 0x16, 0x05, 0x9f}}
	var estado uint32
	if r, _, _ := procSLIsGenuine.Call(uintptr(unsafe.Pointer(&app)), uintptr(unsafe.Pointer(&estado)), 0); r != 0 {
		return nil
	}
	b := estado == 0 // SL_GEN_STATE_IS_GENUINE
	return &b
}

func chaveExiste(caminho string) (bool, error) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, caminho, registry.QUERY_VALUE)
	if errors.Is(err, registry.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	k.Close()
	return true, nil
}

// nomesDosValores lists the NAMES of the values of a Run key (the program's label), never their data (the command line).
func nomesDosValores(caminho string) []string {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, caminho, registry.QUERY_VALUE)
	if err != nil {
		return nil
	}
	defer k.Close()
	nomes, err := k.ReadValueNames(-1)
	if err != nil {
		return nil
	}
	return nomes
}
