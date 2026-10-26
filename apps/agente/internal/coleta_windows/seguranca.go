//go:build windows

package coleta_windows

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	wscapi       = windows.NewLazySystemDLL("wscapi.dll")
	procWscSaude = wscapi.NewProc("WscGetSecurityProviderHealth")
)

// provedorAntivirus is WSC_SECURITY_PROVIDER_ANTIVIRUS of the Security Center API.
const provedorAntivirus = 0x4

// saudeDoAntivirus asks the Windows Security Center (the same place the Security app of Windows reads) how the antivirus is: a
// single number, never a product name (the API does not give names). `lido` is false when the API is missing (Windows Server) or
// refuses the call.
func saudeDoAntivirus() (saude uint32, lido bool) {
	if procWscSaude.Find() != nil {
		return 0, false
	}
	r, _, _ := procWscSaude.Call(uintptr(provedorAntivirus), uintptr(unsafe.Pointer(&saude)))
	return saude, r == 0 // S_OK
}
