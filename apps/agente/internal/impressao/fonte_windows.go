//go:build windows

package impressao

import (
	"errors"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// FonteWindows reads the identifiers from the running Windows.
type FonteWindows struct{}

// MachineGuid reads the 64-bit view of HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid.
func (FonteWindows) MachineGuid() (string, error) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Cryptography`,
		registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return "", err
	}
	defer k.Close()
	v, _, err := k.GetStringValue("MachineGuid")
	return v, err
}

var procGetSystemFirmwareTable = windows.NewLazySystemDLL("kernel32.dll").NewProc("GetSystemFirmwareTable")

// assinaturaRSMB is the provider signature 'RSMB' (raw SMBIOS).
const assinaturaRSMB = 0x52534D42

// TabelaSMBIOS returns the raw SMBIOS table.
func (FonteWindows) TabelaSMBIOS() ([]byte, error) {
	if err := procGetSystemFirmwareTable.Find(); err != nil {
		return nil, err
	}
	n, _, _ := procGetSystemFirmwareTable.Call(assinaturaRSMB, 0, 0, 0)
	if n == 0 || n > 4<<20 {
		return nil, errors.New("tabela SMBIOS indisponível")
	}
	buf := make([]byte, n)
	r, _, _ := procGetSystemFirmwareTable.Call(assinaturaRSMB, 0, uintptr(unsafe.Pointer(&buf[0])), n)
	if r == 0 || r > n {
		return nil, errors.New("tabela SMBIOS indisponível")
	}
	return buf[:r], nil
}
