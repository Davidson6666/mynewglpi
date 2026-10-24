//go:build windows

package coleta_windows

import (
	"errors"
	"strconv"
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
//
// The second result is a problem code, set ONLY when Windows refused to say (not when nobody is logged in): it carries the
// Windows error number and nothing about who is logged in, so that a service account that is not allowed to read the
// session shows up in the log instead of looking like "nobody is logged in".
func usuarioDaSessao() (*string, string) {
	var info *windows.WTS_SESSION_INFO
	var n uint32
	if err := windows.WTSEnumerateSessions(0, 0, 1, &info, &n); err != nil {
		return nil, "usuario_sessoes_nao_lidas_" + numeroDoErro(err)
	}
	if info == nil {
		return nil, ""
	}
	defer windows.WTSFreeMemory(uintptr(unsafe.Pointer(info)))
	console := windows.WTSGetActiveConsoleSessionId()
	var outro *string
	recusa := ""
	for _, s := range unsafe.Slice(info, n) {
		if s.State != sessaoAtiva {
			continue
		}
		bruto, err := nomeDaSessao(s.SessionID)
		if err != nil {
			recusa = "usuario_nome_nao_lido_" + numeroDoErro(err)
			continue
		}
		nome := inventario.Texto(bruto, 120)
		if nome == nil {
			continue
		}
		if s.SessionID == console {
			return nome, ""
		}
		if outro == nil {
			outro = nome
		}
	}
	if outro != nil {
		return outro, ""
	}
	return nil, recusa
}

// nomeDaSessao asks Windows for the account name of one session. An error means Windows refused or failed (a session
// without a user answers with an empty name and no error).
func nomeDaSessao(sessao uint32) (string, error) {
	if err := procWTSQuerySessionInfoW.Find(); err != nil {
		return "", err
	}
	var texto *uint16
	var bytes uint32
	r, _, err := procWTSQuerySessionInfoW.Call(0, uintptr(sessao), classeNomeDeUsuario, uintptr(unsafe.Pointer(&texto)), uintptr(unsafe.Pointer(&bytes)))
	if r == 0 {
		if err == nil {
			err = errors.New("sem resposta")
		}
		return "", err
	}
	if texto == nil {
		return "", nil
	}
	defer windows.WTSFreeMemory(uintptr(unsafe.Pointer(texto)))
	return windows.UTF16PtrToString(texto), nil
}

// numeroDoErro is the Windows error number (5 is "access denied"), or "x" when the error has none.
func numeroDoErro(err error) string {
	var e windows.Errno
	if errors.As(err, &e) {
		return strconv.Itoa(int(e))
	}
	return "x"
}
