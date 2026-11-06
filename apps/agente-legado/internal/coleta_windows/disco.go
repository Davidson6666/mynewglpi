//go:build windows

package coleta_windows

import (
	"encoding/binary"

	"golang.org/x/sys/windows"

	"cybertec/agente-legado/internal/inventario"
)

const (
	ioctlConsultaPropriedade = 0x002D1400 // IOCTL_STORAGE_QUERY_PROPERTY
	propriedadeDispositivo   = 0          // StorageDeviceProperty
	propriedadePenalidade    = 7          // StorageDeviceSeekPenaltyProperty
)

// discos lists the fixed drives: letter, size, free space, type (ssd/hdd) and the serial number of
// the device. The type and the serial come from a read-only query on the volume (the handle is
// opened with no access rights, so nothing can be read or written through it).
func discos(falha func(string)) []inventario.Disco {
	mascara, err := windows.GetLogicalDrives()
	if err != nil {
		falha("discos_nao_listados")
		return nil
	}
	var lista []inventario.Disco
	for i := 0; i < 26; i++ {
		if mascara&(1<<uint(i)) == 0 {
			continue
		}
		letra := string(rune('A'+i)) + ":"
		raiz, err := windows.UTF16PtrFromString(letra + `\`)
		if err != nil || windows.GetDriveType(raiz) != windows.DRIVE_FIXED {
			continue
		}
		var disponivel, total, livre uint64
		if err := windows.GetDiskFreeSpaceEx(raiz, &disponivel, &total, &livre); err != nil || total == 0 {
			falha("disco_tamanho_nao_lido")
			continue
		}
		d := inventario.Disco{Nome: letra, Tipo: "outro", Tamanho: int64(total)}
		l := int64(livre)
		d.Livre = &l
		tipo, serie, ok := propriedadesDoDisco(letra)
		if !ok {
			falha("disco_propriedades_negadas")
		}
		d.Tipo = tipo
		d.NumeroSerie = serie
		lista = append(lista, d)
	}
	return lista
}

// propriedadesDoDisco asks the volume's device for its type and serial number.
func propriedadesDoDisco(letra string) (tipo string, serie *string, ok bool) {
	tipo = "outro"
	caminho, err := windows.UTF16PtrFromString(`\\.\` + letra)
	if err != nil {
		return
	}
	h, err := windows.CreateFile(caminho, 0, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		return
	}
	defer windows.CloseHandle(h)

	// Seek penalty: no penalty = flash (ssd), penalty = spinning disk (hdd).
	if saida, err := consultar(h, propriedadePenalidade, 16); err == nil && len(saida) >= 9 {
		ok = true
		if saida[8] != 0 {
			tipo = "hdd"
		} else {
			tipo = "ssd"
		}
	}
	// Serial number: a text inside the device descriptor, at the offset the descriptor gives.
	if saida, err := consultar(h, propriedadeDispositivo, 1024); err == nil && len(saida) >= 28 {
		ok = true
		if off := binary.LittleEndian.Uint32(saida[24:28]); off > 0 && int(off) < len(saida) {
			fim := int(off)
			for fim < len(saida) && saida[fim] != 0 {
				fim++
			}
			serie = inventario.Texto(string(saida[off:fim]), 120)
		}
	}
	return
}

// consultar runs IOCTL_STORAGE_QUERY_PROPERTY (standard query) for one property.
func consultar(h windows.Handle, propriedade uint32, tamanhoSaida int) ([]byte, error) {
	consulta := make([]byte, 12) // STORAGE_PROPERTY_QUERY: PropertyId, QueryType (0 = standard), 1 byte of parameters
	binary.LittleEndian.PutUint32(consulta[0:4], propriedade)
	saida := make([]byte, tamanhoSaida)
	var devolvidos uint32
	if err := windows.DeviceIoControl(h, ioctlConsultaPropriedade, &consulta[0], uint32(len(consulta)), &saida[0], uint32(len(saida)), &devolvidos, nil); err != nil {
		return nil, err
	}
	if int(devolvidos) > len(saida) {
		devolvidos = uint32(len(saida))
	}
	return saida[:devolvidos], nil
}
