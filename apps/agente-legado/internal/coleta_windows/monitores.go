//go:build windows

package coleta_windows

import (
	"errors"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"cybertec/agente-legado/internal/inventario"
)

// The monitors Windows has seen are keys under Enum\DISPLAY: one per model, and under it one per instance (a physical monitor). The
// EDID, the identity card the monitor sends, is a binary value of the instance. Windows keeps the keys of monitors that were
// unplugged, so an instance counts only while the device manager says it is present (see instanciaAtiva).
const chaveMonitores = `SYSTEM\CurrentControlSet\Enum\DISPLAY`

var (
	cfgmgr32             = windows.NewLazySystemDLL("cfgmgr32.dll")
	procLocalizarDevNode = cfgmgr32.NewProc("CM_Locate_DevNodeW")
)

// monitores lists the active monitors by what their EDID says. A machine with no monitor (a virtual one, a remote session, a
// server with no screen) gives an empty list, not an error. This first version takes the resolution and the refresh rate from the
// preferred timing of the EDID (the native mode); reading the current mode from the video configuration is a refinement to confirm
// on a real machine (docs/superpowers/plans/2026-10-30-inventario-ampliado-parte-1.md, task 7).
func monitores(falha func(string)) []inventario.Monitor {
	raiz, err := registry.OpenKey(registry.LOCAL_MACHINE, chaveMonitores, registry.ENUMERATE_SUB_KEYS)
	if err != nil {
		if !errors.Is(err, registry.ErrNotExist) {
			falha("monitores_nao_lidos")
		}
		return nil
	}
	modelos, err := raiz.ReadSubKeyNames(-1)
	raiz.Close()
	if err != nil {
		falha("monitores_nao_lidos")
		return nil
	}
	var lista []inventario.Monitor
	for _, modelo := range modelos {
		kModelo, err := registry.OpenKey(registry.LOCAL_MACHINE, chaveMonitores+`\`+modelo, registry.ENUMERATE_SUB_KEYS)
		if err != nil {
			continue
		}
		instancias, err := kModelo.ReadSubKeyNames(-1)
		kModelo.Close()
		if err != nil {
			continue
		}
		for _, instancia := range instancias {
			if !instanciaAtiva(`DISPLAY\` + modelo + `\` + instancia) {
				continue
			}
			edid := lerBinario(chaveMonitores+`\`+modelo+`\`+instancia+`\Device Parameters`, "EDID")
			if m, ok := inventario.MonitorDeEDID(edid); ok {
				lista = append(lista, m)
			}
		}
	}
	return lista
}

// instanciaAtiva tells whether the monitor is connected now. CM_Locate_DevNode with the "normal" flag finds only devices that are in
// the device tree at this moment; the keys of monitors that were unplugged (phantom devices) are not found. `id` is the device
// instance ID, such as DISPLAY\SAM0F0F\4&2ab5e0a&0&UID1048832.
func instanciaAtiva(id string) bool {
	p, err := windows.UTF16PtrFromString(id)
	if err != nil {
		return false
	}
	var devInst uint32
	const localizarNormal = 0 // CM_LOCATE_DEVNODE_NORMAL
	r, _, _ := procLocalizarDevNode.Call(uintptr(unsafe.Pointer(&devInst)), uintptr(unsafe.Pointer(p)), localizarNormal)
	return r == 0 // CR_SUCCESS
}

// lerBinario reads a binary registry value of HKLM (nil when it is not there).
func lerBinario(caminho, nome string) []byte {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, caminho, registry.QUERY_VALUE)
	if err != nil {
		return nil
	}
	defer k.Close()
	v, _, err := k.GetBinaryValue(nome)
	if err != nil {
		return nil
	}
	return v
}
