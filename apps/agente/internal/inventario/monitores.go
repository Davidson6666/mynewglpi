package inventario

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
	"strings"
)

var cabecalhoEDID = []byte{0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00}

// PolegadasDe is the diagonal of a screen in inches (one decimal) from its physical size in centimetres, as the EDID reports it.
// A side of zero (a projector, a TV, an incomplete EDID) gives nil, never 0.
func PolegadasDe(larguraCm, alturaCm int) *float64 {
	if larguraCm <= 0 || alturaCm <= 0 {
		return nil
	}
	diagonal := math.Hypot(float64(larguraCm), float64(alturaCm)) / 2.54
	v := math.Round(diagonal*10) / 10
	return &v
}

// MonitorDeEDID reads the 128-byte base block of an EDID: the maker (three letters), the physical size, the preferred timing (the
// native resolution and its refresh rate) and the monitor name. The serial number inside the EDID is never read and the checksum is
// not required (some monitors get it wrong). The second value is false when the block is not an EDID.
func MonitorDeEDID(edid []byte) (Monitor, bool) {
	var m Monitor
	if len(edid) < 128 || !bytes.Equal(edid[:8], cabecalhoEDID) {
		return m, false
	}
	v := uint16(edid[8])<<8 | uint16(edid[9])
	letras := []byte{byte(v>>10&0x1F) + 'A' - 1, byte(v>>5&0x1F) + 'A' - 1, byte(v&0x1F) + 'A' - 1}
	if letras[0] >= 'A' && letras[0] <= 'Z' && letras[1] >= 'A' && letras[1] <= 'Z' && letras[2] >= 'A' && letras[2] <= 'Z' {
		m.Fabricante = Texto(string(letras), maxFabricanteMon)
	}
	m.Polegadas = PolegadasDe(int(edid[21]), int(edid[22]))
	// The product code (bytes 10 and 11, little endian) identifies the MODEL when the monitor has no name; the serial number (bytes 12 to 15)
	// is never read. Byte 20, bit 7: a digital input; clear: analog (VGA).
	if codigo := binary.LittleEndian.Uint16(edid[10:12]); codigo != 0 {
		c := strings.ToUpper(fmt.Sprintf("%04x", codigo))
		m.CodigoProduto = &c
	}
	entrada := "analogica"
	if edid[20]&0x80 != 0 {
		entrada = "digital"
	}
	m.Entrada = &entrada

	// The first detailed descriptor (18 bytes from byte 54) is the preferred timing when its pixel clock is not zero.
	d := edid[54:72]
	relogio := float64(binary.LittleEndian.Uint16(d[0:2])) * 10000 // Hz
	if relogio > 0 {
		hAtivo := int(d[2]) | int(d[4]&0xF0)<<4
		hBlank := int(d[3]) | int(d[4]&0x0F)<<8
		vAtivo := int(d[5]) | int(d[7]&0xF0)<<4
		vBlank := int(d[6]) | int(d[7]&0x0F)<<8
		// The preferred timing also carries the image size in millimetres, more exact than the centimetres of the base block.
		larguraMm := int(d[12]) | int(d[14]&0xF0)<<4
		alturaMm := int(d[13]) | int(d[14]&0x0F)<<8
		if larguraMm > 0 && alturaMm > 0 {
			v := math.Round(math.Hypot(float64(larguraMm), float64(alturaMm))/25.4*10) / 10
			m.Polegadas = &v
		}
		if hAtivo > 0 && vAtivo > 0 {
			m.LarguraPx, m.AlturaPx = &hAtivo, &vAtivo
			if hz := int(math.Round(relogio / float64((hAtivo+hBlank)*(vAtivo+vBlank)))); hz > 0 {
				m.Hz = &hz
			}
		}
	}

	// The monitor name is a descriptor that starts with 00 00 00 FC 00 and carries up to 13 characters ending in a line feed.
	for deslocamento := 54; deslocamento+18 <= 126; deslocamento += 18 {
		desc := edid[deslocamento : deslocamento+18]
		if desc[0] == 0 && desc[1] == 0 && desc[2] == 0 && desc[3] == 0xFC {
			nome := string(desc[5:18])
			if i := strings.IndexByte(nome, '\n'); i >= 0 {
				nome = nome[:i]
			}
			m.Modelo = Texto(nome, maxModeloMonitor)
			break
		}
	}
	return m, true
}
