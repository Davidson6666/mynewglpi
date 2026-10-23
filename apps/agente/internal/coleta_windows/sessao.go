//go:build windows

package coleta_windows

import (
	"unsafe"

	"golang.org/x/sys/windows"

	"cybertec/agente/internal/inventario"
)

var (
	wtsapi32                        = windows.NewLazySystemDLL("wtsapi32.dll")
	procWTSQuerySessionInfoW        = wtsapi32.NewProc("WTSQuerySessionInformationW")
	classeNomeDeUsuario             = uintptr(5) // WTSUserName
	sessaoAtiva              uint32 = 0          // WTSActive
)

// usuarioDaSessao returns the account name of the user of the active session (the console one when
// there is one, else the first active session), and NOTHING else: no domain, no list of accounts, no
// history of logons.
func usuarioDaSessao() *string {
	var info *windows.WTS_SESSION_INFO
	var n uint32
	if err := windows.WTSEnumerateSessions(0, 0, 1, &info, &n); err != nil || info == nil {
		return nil
	}
	defer windows.WTSFreeMemory(uintptr(unsafe.Pointer(info)))
	console := windows.WTSGetActiveConsoleSessionId()
	var outro *string
	for _, s := range unsafe.Slice(info, n) {
		if s.State != sessaoAtiva {
			continue
		}
		nome := inventario.Texto(nomeDaSessao(s.SessionID), 120)
		if nome == nil {
			continue
		}
		if s.SessionID == console {
			return nome
		}
		if outro == nil {
			outro = nome
		}
	}
	return outro
}

func nomeDaSessao(sessao uint32) string {
	if procWTSQuerySessionInfoW.Find() != nil {
		return ""
	}
	var texto *uint16
	var bytes uint32
	r, _, _ := procWTSQuerySessionInfoW.Call(0, uintptr(sessao), classeNomeDeUsuario, uintptr(unsafe.Pointer(&texto)), uintptr(unsafe.Pointer(&bytes)))
	if r == 0 || texto == nil {
		return ""
	}
	defer windows.WTSFreeMemory(uintptr(unsafe.Pointer(texto)))
	return windows.UTF16PtrToString(texto)
}
