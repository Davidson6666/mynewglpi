// Package servico is the Windows service: how it is installed, with which account and which
// permissions, and how it runs. The pure parts (the service SID and the permission strings) are in
// this file and are tested everywhere; the Windows calls are in the *_windows.go files.
package servico

import (
	"crypto/sha1" //nolint:gosec // not a security use: Windows derives service SIDs with SHA-1
	"encoding/binary"
	"fmt"
	"strings"
	"unicode/utf16"
)

// Nome is the service name. The virtual account is NT SERVICE\<Nome>.
const Nome = "CybertecAgente"

// Conta is the virtual account the service runs as: its own identity, no password to keep, no
// interactive logon, and no extra privileges.
const Conta = `NT SERVICE\` + Nome

// SIDDoServico computes the service SID the way Windows does (`sc showsid`): S-1-5-80 followed by
// the five 32-bit little-endian parts of the SHA-1 of the upper-cased service name in UTF-16LE.
func SIDDoServico(nome string) string {
	u16 := utf16.Encode([]rune(strings.ToUpper(nome)))
	bruto := make([]byte, 0, len(u16)*2)
	for _, c := range u16 {
		bruto = append(bruto, byte(c), byte(c>>8))
	}
	h := sha1.Sum(bruto) //nolint:gosec
	partes := make([]string, 5)
	for i := range partes {
		partes[i] = fmt.Sprint(binary.LittleEndian.Uint32(h[i*4 : i*4+4]))
	}
	return "S-1-5-80-" + strings.Join(partes, "-")
}

// SDDLDados is the permission of the data folder: protected (nothing inherited), full control only
// for SYSTEM, the Administrators and the service's own SID. No "Users" entry: a common user cannot
// even list the folder. The token file inside is also DPAPI-encrypted, so an administrator who can
// copy it still cannot read it.
func SDDLDados(sidServico string) string {
	return "D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;" + sidServico + ")"
}

// SDDLPapel is the permission of the folder of the wallpaper pictures (2026-11-06): SYSTEM and the administrators have everything, and every
// user (BU) reads and opens (GRGX), because the picture is read by the process that runs in THEIR session. Nobody but them writes. Protected,
// and inherited by the files inside.
func SDDLPapel() string {
	return "D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;GRGX;;;BU)"
}

// SDDLAtalho is the permission of the file of the shortcut "Abrir chamado" on the public desktop (protected, nothing inherited). The
// service keeps a fresh link inside it, so ITS SID gets read and write over this one file (the service runs with a restricted token, so
// the permission has to name its SID); nothing over the folder. Everybody can read and open the shortcut; only the service and the
// administrators can change it.
func SDDLAtalho(sidServico string) string {
	return "D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;GRGW;;;" + sidServico + ")(A;;GRGX;;;BU)"
}

// SDDLPrograma is the permission of the program folder: only administrators (and SYSTEM) write;
// everybody can read and run. The service cannot replace its own program file, which is deliberate.
const SDDLPrograma = "D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;GRGX;;;BU)"
