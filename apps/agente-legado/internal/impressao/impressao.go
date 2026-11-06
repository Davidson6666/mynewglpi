// Package impressao makes the machine fingerprint: a SHA-256 that binds the agent's token to ONE
// machine. If the token shows up on another machine (a cloned disk image), the fingerprint differs
// and the server refuses and revokes it. The raw identifiers never leave this package and are never
// logged or sent: only the hash is.
//
// This is not inventory. It reads three identifiers, hashes them together and forgets them.
package impressao

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
)

// Fonte gives the raw identifiers. The Windows implementation is in fonte_windows.go; tests use a fake.
type Fonte interface {
	// MachineGuid is the Windows installation GUID (HKLM\SOFTWARE\Microsoft\Cryptography).
	MachineGuid() (string, error)
	// TabelaSMBIOS is the raw SMBIOS table as returned by GetSystemFirmwareTable('RSMB').
	TabelaSMBIOS() ([]byte, error)
}

// ErrSemIdentificador means the installation GUID could not be read: without it there is no
// fingerprint, and the agent does not invent one.
var ErrSemIdentificador = errors.New("não foi possível identificar esta máquina")

// Calcular returns 64 lowercase hexadecimal characters.
func Calcular(f Fonte) (string, error) {
	guid, err := f.MachineGuid()
	guid = strings.ToLower(strings.TrimSpace(guid))
	if err != nil || guid == "" {
		return "", ErrSemIdentificador
	}
	// The SMBIOS data tells apart a disk image copied to other hardware (or another virtual machine).
	// If it cannot be read, the fingerprint still works, only with less power; this is logged by the caller.
	var uuid, serie string
	if tabela, err := f.TabelaSMBIOS(); err == nil {
		uuid, serie = LerSMBIOS(tabela)
	}
	h := sha256.New()
	fmt.Fprintf(h, "cybertec-agente-impressao-v1\nmachineguid=%s\nsmbios_uuid=%s\nsmbios_serial=%s\n", guid, uuid, serie)
	return hex.EncodeToString(h.Sum(nil)), nil
}

// placeholders are values that firmware fills in when it has nothing: they say nothing about the machine.
var placeholders = map[string]bool{
	"":                       true,
	"to be filled by o.e.m.": true,
	"default string":         true,
	"system serial number":   true,
	"none":                   true,
	"not specified":          true,
	"0":                      true,
}

func util(s string) string {
	s = strings.TrimSpace(s)
	if placeholders[strings.ToLower(s)] {
		return ""
	}
	return s
}

// LerSMBIOS extracts the system UUID and serial number (structure type 1) from the raw table that
// GetSystemFirmwareTable returns: an 8-byte header (calling method, SMBIOS major and minor, DMI
// revision, table length) followed by the structures.
func LerSMBIOS(bruto []byte) (uuid, serie string) {
	if len(bruto) < 8 {
		return "", ""
	}
	tamanho := int(binary.LittleEndian.Uint32(bruto[4:8]))
	tabela := bruto[8:]
	if tamanho > 0 && tamanho < len(tabela) {
		tabela = tabela[:tamanho]
	}
	pos := 0
	for pos+4 <= len(tabela) {
		tipo := tabela[pos]
		comp := int(tabela[pos+1])
		if comp < 4 || pos+comp > len(tabela) {
			return "", ""
		}
		formatada := tabela[pos : pos+comp]
		// The strings follow, each ending in NUL, and the set ends with a second NUL.
		fim := pos + comp
		for fim+1 < len(tabela) && !(tabela[fim] == 0 && tabela[fim+1] == 0) {
			fim++
		}
		if fim+1 >= len(tabela) {
			fim = len(tabela) - 2
		}
		cadeias := strings.Split(string(tabela[pos+comp:maior(pos+comp, fim)]), "\x00")
		if tipo == 1 && comp >= 8 {
			if idx := int(formatada[7]); idx >= 1 && idx <= len(cadeias) {
				serie = util(cadeias[idx-1])
			}
			if comp >= 24 {
				uuid = formatarUUID(formatada[8:24])
			}
			return uuid, serie
		}
		if tipo == 127 {
			break
		}
		pos = fim + 2
	}
	return "", ""
}

// formatarUUID follows SMBIOS 2.6: the first three fields are little-endian. All zeros and all ones
// mean "not set".
func formatarUUID(b []byte) string {
	todosZero, todosUm := true, true
	for _, x := range b {
		if x != 0 {
			todosZero = false
		}
		if x != 0xff {
			todosUm = false
		}
	}
	if todosZero || todosUm {
		return ""
	}
	return fmt.Sprintf("%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
		b[3], b[2], b[1], b[0], b[5], b[4], b[7], b[6], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15])
}

// maior is the larger of two numbers (the builtin max needs Go 1.21; the legacy agent is built with Go 1.20).
func maior(a, b int) int {
	if a > b {
		return a
	}
	return b
}
