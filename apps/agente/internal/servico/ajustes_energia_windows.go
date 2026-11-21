//go:build windows

package servico

import (
	"errors"
	"unsafe"

	"golang.org/x/sys/windows"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/ajustes"
)

// The "maximum performance" power plan (David, 2026-11-21). It uses ONLY the power functions of Windows (no program is started, no
// powercfg): the plan is a copy of the plan of Windows named "Ultimate Performance", renamed by us so it can be told apart, made the
// active one; the undo makes the previous plan active again and deletes ONLY a plan that carries our name. Locked by
// internal/regras/ajustes_programas_test.go.

// nomeDoPlano is the name the tweak gives the plan it creates (it is how a plan of ours is recognised).
const nomeDoPlano = "Desempenho maximo (Cybertec)"

// ultimatePerformance is the GUID of the plan of Windows that is copied.
var ultimatePerformance = windows.GUID{Data1: 0xe9a42b02, Data2: 0xd5df, Data3: 0x448d, Data4: [8]byte{0xaa, 0x00, 0x03, 0xf1, 0x47, 0x49, 0xeb, 0x61}}

var (
	powrprofDaEnergia = windows.NewLazySystemDLL("powrprof.dll")
	kernel32DaEnergia = windows.NewLazySystemDLL("kernel32.dll")

	procPowerGetActiveScheme   = powrprofDaEnergia.NewProc("PowerGetActiveScheme")
	procPowerDuplicateScheme   = powrprofDaEnergia.NewProc("PowerDuplicateScheme")
	procPowerSetActiveScheme   = powrprofDaEnergia.NewProc("PowerSetActiveScheme")
	procPowerDeleteScheme      = powrprofDaEnergia.NewProc("PowerDeleteScheme")
	procPowerReadFriendlyName  = powrprofDaEnergia.NewProc("PowerReadFriendlyName")
	procPowerWriteFriendlyName = powrprofDaEnergia.NewProc("PowerWriteFriendlyName")
	procLocalFree              = kernel32DaEnergia.NewProc("LocalFree")
	procGetSystemPowerStatus   = kernel32DaEnergia.NewProc("GetSystemPowerStatus")
)

var errPlanoForaDoFormato = errors.New("plano de energia fora do formato")

type planosWindows struct{}

var _ ajustes.Planos = planosWindows{}

func codigoDeEnergia(r uintptr) error { return &acoes.ErroComCodigo{Codigo: uint32(r)} }

// guidDeTexto reads a GUID in braces ("{...}").
func guidDeTexto(texto string) (windows.GUID, error) {
	g, err := windows.GUIDFromString(texto)
	if err != nil {
		return windows.GUID{}, errPlanoForaDoFormato
	}
	return g, nil
}

// planoAtivo is the GUID of the active plan.
func planoAtivo() (windows.GUID, error) {
	var p *windows.GUID
	r, _, _ := procPowerGetActiveScheme.Call(0, uintptr(unsafe.Pointer(&p)))
	if r != 0 || p == nil {
		return windows.GUID{}, codigoDeEnergia(r)
	}
	g := *p
	procLocalFree.Call(uintptr(unsafe.Pointer(p)))
	return g, nil
}

// nomeDoPlanoDe reads the friendly name of a plan.
func nomeDoPlanoDe(g *windows.GUID) (string, error) {
	var tamanho uint32
	r, _, _ := procPowerReadFriendlyName.Call(0, uintptr(unsafe.Pointer(g)), 0, 0, 0, uintptr(unsafe.Pointer(&tamanho)))
	if r != 0 && r != uintptr(windows.ERROR_MORE_DATA) {
		return "", codigoDeEnergia(r)
	}
	if tamanho == 0 {
		return "", nil
	}
	buf := make([]uint16, tamanho/2+1)
	r, _, _ = procPowerReadFriendlyName.Call(0, uintptr(unsafe.Pointer(g)), 0, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&tamanho)))
	if r != 0 {
		return "", codigoDeEnergia(r)
	}
	return windows.UTF16ToString(buf), nil
}

// estadoDeEnergia is SYSTEM_POWER_STATUS.
type estadoDeEnergia struct {
	ACLineStatus        byte
	BatteryFlag         byte
	BatteryLifePercent  byte
	SystemStatusFlag    byte
	BatteryLifeTime     uint32
	BatteryFullLifeTime uint32
}

// TemBateria says whether the machine has a battery (a notebook). BatteryFlag 128 alone means "no system battery"; 255 is "unknown" and
// is taken as "has one", the safe side for a plan that drains a battery.
func (planosWindows) TemBateria() (bool, error) {
	var st estadoDeEnergia
	r, _, err := procGetSystemPowerStatus.Call(uintptr(unsafe.Pointer(&st)))
	if r == 0 {
		return false, err
	}
	return st.BatteryFlag == 255 || st.BatteryFlag&128 == 0, nil
}

func (planosWindows) DesempenhoMaximoAtivo() (bool, error) {
	g, err := planoAtivo()
	if err != nil {
		return false, err
	}
	nome, err := nomeDoPlanoDe(&g)
	return err == nil && nome == nomeDoPlano, err
}

func definirAtivo(g *windows.GUID) error {
	if r, _, _ := procPowerSetActiveScheme.Call(0, uintptr(unsafe.Pointer(g))); r != 0 {
		return codigoDeEnergia(r)
	}
	return nil
}

func (planosWindows) AtivarDesempenhoMaximo() (string, string, error) {
	anterior, err := planoAtivo()
	if err != nil {
		return "", "", err
	}
	var novo *windows.GUID
	r, _, _ := procPowerDuplicateScheme.Call(0, uintptr(unsafe.Pointer(&ultimatePerformance)), uintptr(unsafe.Pointer(&novo)))
	if r != 0 || novo == nil {
		return "", "", codigoDeEnergia(r)
	}
	criado := *novo
	procLocalFree.Call(uintptr(unsafe.Pointer(novo)))
	desfazer := func() { procPowerDeleteScheme.Call(0, uintptr(unsafe.Pointer(&criado))) }
	nome, err := windows.UTF16FromString(nomeDoPlano)
	if err != nil {
		desfazer()
		return "", "", err
	}
	if r, _, _ := procPowerWriteFriendlyName.Call(0, uintptr(unsafe.Pointer(&criado)), 0, 0, uintptr(unsafe.Pointer(&nome[0])), uintptr(len(nome)*2)); r != 0 {
		desfazer()
		return "", "", codigoDeEnergia(r)
	}
	if err := definirAtivo(&criado); err != nil {
		desfazer()
		return "", "", err
	}
	return anterior.String(), criado.String(), nil
}

// Restaurar makes `ativo` the active plan again and deletes `criado`, but only when its name proves that this tweak created it.
func (planosWindows) Restaurar(ativo, criado string) error {
	if ativo != "" {
		g, err := guidDeTexto(ativo)
		if err != nil {
			return err
		}
		if err := definirAtivo(&g); err != nil {
			return err
		}
	}
	if criado == "" {
		return nil
	}
	g, err := guidDeTexto(criado)
	if err != nil {
		return err
	}
	nome, err := nomeDoPlanoDe(&g)
	if err != nil || nome != nomeDoPlano {
		return nil // not a plan of ours (or already gone): never delete it
	}
	if r, _, _ := procPowerDeleteScheme.Call(0, uintptr(unsafe.Pointer(&g))); r != 0 {
		return codigoDeEnergia(r)
	}
	return nil
}
