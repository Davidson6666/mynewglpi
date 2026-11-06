//go:build windows

package coleta_windows

import (
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"

	"cybertec/agente-legado/internal/inventario"
)

const (
	acessoListarServicos = 0x0004 // SC_MANAGER_ENUMERATE_SERVICE
	infoComProcesso      = 0      // SC_ENUM_PROCESS_INFO
	servicosWin32        = 0x30   // SERVICE_WIN32 (own process + shared process)
	todosOsEstados       = 3      // SERVICE_STATE_ALL
	estadoRodando        = 4      // SERVICE_RUNNING
	erroMaisDados        = syscall.Errno(234)
)

// entradaServico is ENUM_SERVICE_STATUS_PROCESSW. Only the name and the current state are used.
type entradaServico struct {
	Nome            *uint16
	Exibicao        *uint16
	Tipo            uint32
	Estado          uint32
	Controles       uint32
	Saida           uint32
	SaidaEspecifica uint32
	Ponto           uint32
	Espera          uint32
	Processo        uint32
	Flags           uint32
}

// servicos lists the Windows services with ONLY name and state (running or stopped). The display
// name, the start type, the account and the path are neither asked for nor kept.
func servicos(falha func(string)) []inventario.Servico {
	gerente, err := windows.OpenSCManager(nil, nil, acessoListarServicos)
	if err != nil {
		falha("servicos_nao_listados")
		return nil
	}
	defer windows.CloseServiceHandle(gerente)

	var lista []inventario.Servico
	var retomar uint32
	buf := make([]byte, 64*1024)
	for volta := 0; volta < 64; volta++ {
		var preciso, devolvidos uint32
		err := windows.EnumServicesStatusEx(gerente, infoComProcesso, servicosWin32, todosOsEstados,
			&buf[0], uint32(len(buf)), &preciso, &devolvidos, &retomar, nil)
		if err != nil && err != erroMaisDados {
			falha("servicos_nao_listados")
			return lista
		}
		passo := unsafe.Sizeof(entradaServico{})
		for i := uintptr(0); i < uintptr(devolvidos); i++ {
			e := (*entradaServico)(unsafe.Pointer(&buf[i*passo]))
			estado := "parado"
			if e.Estado == estadoRodando {
				estado = "rodando"
			}
			lista = append(lista, inventario.Servico{Nome: windows.UTF16PtrToString(e.Nome), Estado: estado})
		}
		if err == nil {
			return lista
		}
		if preciso > uint32(len(buf)) && preciso < 4<<20 {
			buf = make([]byte, preciso)
		}
	}
	falha("servicos_lista_incompleta")
	return lista
}
