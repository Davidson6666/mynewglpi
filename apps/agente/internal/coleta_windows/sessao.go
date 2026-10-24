//go:build windows

package coleta_windows

import (
	"errors"
	"runtime"
	"strconv"
	"unsafe"

	"golang.org/x/sys/windows"

	"cybertec/agente/internal/inventario"
)

var (
	wtsapi32                        = windows.NewLazySystemDLL("wtsapi32.dll")
	procWTSQuerySessionInfoW        = wtsapi32.NewProc("WTSQuerySessionInformationW")
	procWTSEnumerateSessions        = wtsapi32.NewProc("WTSEnumerateSessionsW")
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
		return nil, "usuario_sessoes_nao_lidas_" + numeroDoErro(err) + diagnosticoDasSessoes()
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

// diagnosticoDasSessoes runs ONLY after the normal call failed. It repeats the call raw and reads, right after it, what it
// returned: the BOOL (0 = failed, 1 = worked), the last error number and how many sessions came back, so that "Windows
// refused" (return 0 with an error), "the call worked and the list is empty" (return 1, zero sessions) and "an old error was
// read by mistake" can be told apart. A known error (6, invalid handle) is planted first: if the number read afterwards is
// still 6, the call itself did not set any error. Numbers only, on one thread, nothing about who is logged in.
func diagnosticoDasSessoes() string {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	_ = windows.CloseHandle(0)
	var info *windows.WTS_SESSION_INFO
	var n uint32
	r1, _, e1 := procWTSEnumerateSessions.Call(0, 0, 1, uintptr(unsafe.Pointer(&info)), uintptr(unsafe.Pointer(&n)))
	if r1 != 0 && info != nil {
		windows.WTSFreeMemory(uintptr(unsafe.Pointer(info)))
	}
	codigo := "_retorno" + strconv.FormatUint(uint64(r1), 10) + "_erro" + strconv.FormatUint(uint64(numeroDoErroBruto(e1)), 10) + "_sessoes" + strconv.FormatUint(uint64(n), 10)
	// And the console session asked directly (no listing): its id, how many characters the account name has (never the
	// name) and the error number if the question was refused.
	console := windows.WTSGetActiveConsoleSessionId()
	nome, err := nomeDaSessao(console)
	codigo += "_console" + strconv.FormatUint(uint64(console), 10) + "_nome" + strconv.Itoa(len(nome))
	if err != nil {
		codigo += "_erro" + numeroDoErro(err)
	}
	return codigo
}

func numeroDoErroBruto(e error) uint32 {
	var n windows.Errno
	if errors.As(e, &n) {
		return uint32(n)
	}
	return 0
}
