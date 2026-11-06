//go:build windows

package coleta_windows

import (
	"golang.org/x/sys/windows/registry"

	"cybertec/agente-legado/internal/inventario"
)

// The uninstall keys of the system: the 64-bit view and the 32-bit one. Nothing under the user's own
// profile is read (programs installed only for one user have no entry here, and that is on purpose).
var chavesDeProgramas = []string{
	`SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`,
	`SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall`,
}

// programas reads name, version and publisher of each program. It skips entries that are system
// components and updates of another program (they carry a "parent"). No path, no uninstall command,
// no installation date is read.
func programas(falha func(string)) []inventario.Program {
	var lista []inventario.Program
	lidas := 0
	for _, caminho := range chavesDeProgramas {
		raiz, err := registry.OpenKey(registry.LOCAL_MACHINE, caminho, registry.ENUMERATE_SUB_KEYS)
		if err != nil {
			continue
		}
		nomes, err := raiz.ReadSubKeyNames(-1)
		raiz.Close()
		if err != nil {
			falha("programas_nao_listados")
			continue
		}
		lidas++
		for _, nome := range nomes {
			k, err := registry.OpenKey(registry.LOCAL_MACHINE, caminho+`\`+nome, registry.QUERY_VALUE)
			if err != nil {
				continue
			}
			p, ok := lerPrograma(k)
			k.Close()
			if ok {
				lista = append(lista, p)
			}
		}
	}
	if lidas == 0 {
		falha("programas_nao_lidos")
	}
	return lista
}

func lerPrograma(k registry.Key) (inventario.Program, bool) {
	var p inventario.Program
	nome, _, err := k.GetStringValue("DisplayName")
	if err != nil || inventario.Texto(nome, 255) == nil {
		return p, false
	}
	if v, _, err := k.GetIntegerValue("SystemComponent"); err == nil && v == 1 {
		return p, false
	}
	if _, _, err := k.GetStringValue("ParentKeyName"); err == nil {
		return p, false
	}
	p.Nome = nome
	if v, _, err := k.GetStringValue("DisplayVersion"); err == nil {
		p.Versao = inventario.Texto(v, 100)
	}
	if v, _, err := k.GetStringValue("Publisher"); err == nil {
		p.Editor = inventario.Texto(v, 200)
	}
	return p, true
}
