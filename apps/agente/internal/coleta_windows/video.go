//go:build windows

package coleta_windows

import (
	"strconv"
	"strings"

	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/inventario"
)

// The class of the video adapters in the registry (a fixed GUID of Windows: "Display adapters"). Each adapter that has a driver
// has a numbered subkey (0000, 0001...) with its description, driver version and, for most drivers, its dedicated memory.
const classeVideo = `SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}`

// placasDeVideo lists the video adapters by what their drivers say. A machine with no driver shows the generic "Microsoft Basic
// Display Adapter", which is useful to see. The adapter of a remote session is left out (it is not a piece of hardware).
func placasDeVideo(falha func(string)) []inventario.GPU {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, classeVideo, registry.ENUMERATE_SUB_KEYS)
	if err != nil {
		falha("video_nao_lido")
		return nil
	}
	nomes, err := k.ReadSubKeyNames(-1)
	k.Close()
	if err != nil {
		falha("video_nao_lido")
		return nil
	}
	var gpus []inventario.GPU
	for _, n := range nomes {
		// Only the numbered subkeys are adapters ("Properties" and the like are not).
		if _, err := strconv.Atoi(n); err != nil || len(n) != 4 {
			continue
		}
		caminho := classeVideo + `\` + n
		descricao := strings.TrimSpace(lerTexto(caminho, "DriverDesc"))
		if descricao == "" || strings.Contains(strings.ToLower(descricao), "remote display") {
			continue
		}
		g := inventario.GPU{Modelo: descricao, Driver: inventario.Texto(lerTexto(caminho, "DriverVersion"), 60), DataDoDriver: inventario.DataDoDriver(lerTexto(caminho, "DriverDate"))}
		if v, ok := lerNumero(caminho, "HardwareInformation.qwMemorySize"); ok && v > 0 && v < (1<<50) {
			m := int64(v)
			g.MemoriaBytes = &m
		}
		gpus = append(gpus, g)
	}
	return gpus
}
