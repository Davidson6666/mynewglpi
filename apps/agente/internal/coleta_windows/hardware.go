//go:build windows

package coleta_windows

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	kernel32                             = windows.NewLazySystemDLL("kernel32.dll")
	procGetPhysicallyInstalledSystemMem  = kernel32.NewProc("GetPhysicallyInstalledSystemMemory")
	procGlobalMemoryStatusEx             = kernel32.NewProc("GlobalMemoryStatusEx")
	procGetNativeSystemInfo              = kernel32.NewProc("GetNativeSystemInfo")
	procGetLogicalProcessorInformationEx = kernel32.NewProc("GetLogicalProcessorInformationEx")
	procGetActiveProcessorCount          = kernel32.NewProc("GetActiveProcessorCount")
)

// processadoresLogicos counts the logical processors (threads) of every processor group. nil if the API is not available.
func processadoresLogicos() *int {
	if procGetActiveProcessorCount.Find() != nil {
		return nil
	}
	const todosOsGrupos = 0xFFFF
	r, _, _ := procGetActiveProcessorCount.Call(todosOsGrupos)
	n := int(r)
	if n < 1 || n > 4096 {
		return nil
	}
	return &n
}

// memoriaInstalada returns the installed physical memory in bytes: the amount the SMBIOS reports
// (what the maker sold: "16 GB"), or, if that is not available (some virtual machines), what Windows
// can use.
func memoriaInstalada() *int64 {
	if procGetPhysicallyInstalledSystemMem.Find() == nil {
		var kb uint64
		r, _, _ := procGetPhysicallyInstalledSystemMem.Call(uintptr(unsafe.Pointer(&kb)))
		if r != 0 && kb > 0 && kb < (1<<40) {
			v := int64(kb) * 1024
			return &v
		}
	}
	if procGlobalMemoryStatusEx.Find() == nil {
		var m struct {
			Tamanho, Carga                                                                              uint32
			TotalFisica, FisicaLivre, TotalPaginacao, PaginacaoLivre, TotalVirtual, VirtualLivre, Extra uint64
		}
		m.Tamanho = uint32(unsafe.Sizeof(m))
		r, _, _ := procGlobalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&m)))
		if r != 0 && m.TotalFisica > 0 && m.TotalFisica < (1<<50) {
			v := int64(m.TotalFisica)
			return &v
		}
	}
	return nil
}

// arquitetura: the native architecture of the machine (not of the process).
func arquitetura() *string {
	if procGetNativeSystemInfo.Find() != nil {
		return nil
	}
	var si struct {
		Arquitetura uint16
		Reservado   uint16
		Resto       [44]byte
	}
	procGetNativeSystemInfo.Call(uintptr(unsafe.Pointer(&si)))
	var nome string
	switch si.Arquitetura {
	case 9:
		nome = "x64"
	case 12:
		nome = "ARM64"
	case 0:
		nome = "x86"
	default:
		return nil
	}
	return &nome
}

// nucleosFisicos counts the physical cores (the relation "processor core" of the processor
// information API). nil if the API is not available.
func nucleosFisicos() *int {
	if procGetLogicalProcessorInformationEx.Find() != nil {
		return nil
	}
	const relacaoNucleo = 0
	var tam uint32
	procGetLogicalProcessorInformationEx.Call(relacaoNucleo, 0, uintptr(unsafe.Pointer(&tam)))
	if tam < 8 || tam > 1<<20 {
		return nil
	}
	buf := make([]byte, tam)
	r, _, _ := procGetLogicalProcessorInformationEx.Call(relacaoNucleo, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&tam)))
	if r == 0 {
		return nil
	}
	n := 0
	for off := uint32(0); off+8 <= tam; {
		relacao := *(*uint32)(unsafe.Pointer(&buf[off]))
		tamanho := *(*uint32)(unsafe.Pointer(&buf[off+4]))
		if tamanho == 0 {
			break
		}
		if relacao == relacaoNucleo {
			n++
		}
		off += tamanho
	}
	if n < 1 || n > 1024 {
		return nil
	}
	return &n
}
