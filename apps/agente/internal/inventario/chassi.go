package inventario

// TipoDeChassi tells desktop, notebook or outro from the chassis structure (SMBIOS type 3) of the raw table that
// GetSystemFirmwareTable returns. The chassis type is the byte at offset 5 of the structure; bit 7 is the chassis lock and is not
// part of the type. A table with no chassis structure gives nil.
func TipoDeChassi(bruto []byte) *string {
	var tipo *string
	percorrerSMBIOS(bruto, func(estrutura byte, formatada []byte, _ []string) bool {
		if estrutura != 3 || len(formatada) < 6 {
			return true
		}
		var v string
		switch formatada[5] & 0x7F {
		case 3, 4, 5, 6, 7, 13, 15, 16, 24, 35, 36:
			v = "desktop"
		case 8, 9, 10, 14, 30, 31, 32:
			v = "notebook"
		default:
			v = "outro"
		}
		tipo = &v
		return false
	})
	return tipo
}

// ConexaoDoTipo says how an adapter connects from its IANA interface type: 71 (IEEE 802.11) is wifi, 6 (Ethernet) is cabo and
// anything else (virtual adapters, VPN, mobile broadband) is outro. It never reads the name of a network.
func ConexaoDoTipo(ifType uint32) string {
	switch ifType {
	case 71:
		return "wifi"
	case 6:
		return "cabo"
	default:
		return "outro"
	}
}
