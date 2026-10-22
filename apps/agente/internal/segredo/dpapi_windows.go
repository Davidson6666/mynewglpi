//go:build windows

package segredo

import (
	"errors"
	"unsafe"

	"golang.org/x/sys/windows"
)

// entropia binds the blob to this program and this use: another program running as the same
// account has to know the string to decrypt (a speed bump, not the main protection).
var entropia = []byte("cybertec-agente/token/v1")

// FlagsProteger are the only flags used. CRYPTPROTECT_LOCAL_MACHINE is deliberately absent; a test
// checks it.
const FlagsProteger uint32 = windows.CRYPTPROTECT_UI_FORBIDDEN

// DPAPI is the Windows Cofre, in the context of the current account.
type DPAPI struct{}

func blob(b []byte) windows.DataBlob {
	if len(b) == 0 {
		return windows.DataBlob{}
	}
	return windows.DataBlob{Size: uint32(len(b)), Data: &b[0]}
}

func copiarELiberar(saida windows.DataBlob) []byte {
	if saida.Data == nil {
		return nil
	}
	copia := make([]byte, saida.Size)
	copy(copia, unsafe.Slice(saida.Data, saida.Size))
	// The output buffer belongs to the system and holds a secret: wipe it before freeing.
	zerar := unsafe.Slice(saida.Data, saida.Size)
	for i := range zerar {
		zerar[i] = 0
	}
	_, _ = windows.LocalFree(windows.Handle(unsafe.Pointer(saida.Data)))
	return copia
}

// Proteger encrypts with the account's DPAPI key.
func (DPAPI) Proteger(texto []byte) ([]byte, error) {
	if len(texto) == 0 {
		return nil, errors.New("texto vazio")
	}
	entrada := blob(texto)
	ent := blob(entropia)
	var saida windows.DataBlob
	if err := windows.CryptProtectData(&entrada, nil, &ent, 0, nil, FlagsProteger, &saida); err != nil {
		return nil, err
	}
	return copiarELiberar(saida), nil
}

// Revelar decrypts. It fails for another account, another machine, a different entropy or a
// damaged blob.
func (DPAPI) Revelar(cifrado []byte) ([]byte, error) {
	if len(cifrado) == 0 {
		return nil, errors.New("conteúdo vazio")
	}
	entrada := blob(cifrado)
	ent := blob(entropia)
	var saida windows.DataBlob
	if err := windows.CryptUnprotectData(&entrada, nil, &ent, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &saida); err != nil {
		return nil, err
	}
	return copiarELiberar(saida), nil
}
