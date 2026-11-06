package inventario

import (
	"encoding/binary"
	"strings"
)

// percorrerSMBIOS walks the structures of the raw table that GetSystemFirmwareTable returns: an 8-byte header (calling method,
// SMBIOS major and minor, DMI revision, table length) followed by the structures. For each one it calls fn with the type, the
// formatted part (header included) and the text strings that follow. fn returns false to stop; the walk also ends after the
// end-of-table structure (type 127). Pure bytes: the collector reads the table, this only parses it.
func percorrerSMBIOS(bruto []byte, fn func(tipo byte, formatada []byte, cadeias []string) bool) {
	if len(bruto) < 8 {
		return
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
			return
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
		if !fn(tipo, formatada, cadeias) || tipo == 127 {
			return
		}
		pos = fim + 2
	}
}

// ModulosDeMemoria reads the memory devices (SMBIOS structure type 17). Empty slots are left out. The serial number of a stick is
// never read.
func ModulosDeMemoria(bruto []byte) []ModuloMemoria {
	var modulos []ModuloMemoria
	percorrerSMBIOS(bruto, func(tipo byte, formatada []byte, cadeias []string) bool {
		if tipo == 17 {
			if m, ok := moduloDe(formatada, cadeias); ok {
				modulos = append(modulos, m)
			}
		}
		return true
	})
	return modulos
}

func moduloDe(f []byte, cadeias []string) (ModuloMemoria, bool) {
	var m ModuloMemoria
	if len(f) < 0x15 {
		return m, false
	}
	tamanho := int64(binary.LittleEndian.Uint16(f[0x0C:0x0E]))
	switch {
	case tamanho == 0 || tamanho == 0xFFFF:
		return m, false // empty slot, or unknown size
	case tamanho == 0x7FFF:
		if len(f) < 0x20 {
			return m, false
		}
		tamanho = int64(binary.LittleEndian.Uint32(f[0x1C:0x20])) & 0x7FFFFFFF // in MB
	case tamanho&0x8000 != 0:
		tamanho = (tamanho & 0x7FFF) / 1024 // in KB: rounded down to MB
	}
	if tamanho <= 0 {
		return m, false
	}
	m.CapacidadeBytes = tamanho * 1024 * 1024
	if len(f) > 0x12 {
		if nome := tipoDeMemoria(f[0x12]); nome != "" {
			m.Tipo = &nome
		}
	}
	// The configured speed (SMBIOS 2.7) says what the module really runs at; the rated speed is the fallback.
	velocidade := int(binary.LittleEndian.Uint16(f[0x15:0x17]))
	if len(f) >= 0x22 {
		if v := int(binary.LittleEndian.Uint16(f[0x20:0x22])); v > 0 && v != 0xFFFF {
			velocidade = v
		}
	}
	if velocidade > 0 && velocidade != 0xFFFF {
		m.VelocidadeMhz = &velocidade
	}
	m.Fabricante = cadeiaDe(f, 0x17, cadeias)
	m.PartNumber = cadeiaDe(f, 0x1A, cadeias)
	return m, true
}

// cadeiaDe returns the text a structure points to at `deslocamento` (1-based index into the string set), cleaned; the vague
// values firmwares put in (empty, "Not Specified", "Unknown", "00000000") become nil.
func cadeiaDe(f []byte, deslocamento int, cadeias []string) *string {
	if len(f) <= deslocamento {
		return nil
	}
	i := int(f[deslocamento])
	if i < 1 || i > len(cadeias) {
		return nil
	}
	t := Texto(cadeias[i-1], 60)
	if t == nil {
		return nil
	}
	baixo := strings.ToLower(*t)
	if strings.Contains(baixo, "not specified") || strings.Contains(baixo, "unknown") || strings.Trim(*t, "0 ") == "" {
		return nil
	}
	return t
}

func tipoDeMemoria(codigo byte) string {
	switch codigo {
	case 0x0F:
		return "SDRAM"
	case 0x12:
		return "DDR"
	case 0x13:
		return "DDR2"
	case 0x18:
		return "DDR3"
	case 0x1A:
		return "DDR4"
	case 0x1B:
		return "LPDDR"
	case 0x1C:
		return "LPDDR2"
	case 0x1D:
		return "LPDDR3"
	case 0x1E:
		return "LPDDR4"
	case 0x22:
		return "DDR5"
	case 0x23:
		return "LPDDR5"
	}
	return ""
}

// maior is the larger of two numbers (the builtin max needs Go 1.21; the legacy agent is built with Go 1.20).
func maior(a, b int) int {
	if a > b {
		return a
	}
	return b
}
