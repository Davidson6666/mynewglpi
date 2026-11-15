package inventario

import (
	"encoding/binary"
	"strings"
	"testing"
)

// The memory array and the socket (agent 0.24.0, 2026-11-15): how many slots, how many are free, whether the memory is soldered, the most
// the board takes, and the socket label of the processor. Pure bytes of the SMBIOS table, like the memory modules.

// dispositivo builds a type 17 structure with the form factor and the locator.
func dispositivo(tamanhoMB uint16, formato byte, localizador string) []byte {
	f := make([]byte, 0x22)
	f[0] = 17
	f[1] = byte(len(f))
	binary.LittleEndian.PutUint16(f[0x0C:], tamanhoMB)
	f[0x0E] = formato
	f[0x12] = 0x1A
	var cadeias []string
	if localizador != "" {
		cadeias = append(cadeias, localizador)
		f[0x10] = byte(len(cadeias))
	}
	f = append(f, []byte(strings.Join(cadeias, "\x00"))...)
	return append(f, 0, 0)
}

// arranjoFisico builds a type 16 structure: the maximum capacity in KB (or 0x80000000 and the extended value in bytes).
func arranjoFisico(maxKB uint32, estendidoBytes uint64) []byte {
	f := make([]byte, 0x17)
	f[0] = 16
	f[1] = byte(len(f))
	binary.LittleEndian.PutUint32(f[0x07:], maxKB)
	binary.LittleEndian.PutUint16(f[0x0D:], 4)
	binary.LittleEndian.PutUint64(f[0x0F:], estendidoBytes)
	return append(f, 0, 0)
}

// processadorSMBIOS builds a type 4 structure: the type of processor (3 = central) and the socket label.
func processadorSMBIOS(tipo byte, soquete string) []byte {
	f := make([]byte, 0x30)
	f[0] = 4
	f[1] = byte(len(f))
	f[0x05] = tipo
	var cadeias []string
	if soquete != "" {
		cadeias = append(cadeias, soquete)
		f[0x04] = byte(len(cadeias))
	}
	f = append(f, []byte(strings.Join(cadeias, "\x00"))...)
	return append(f, 0, 0)
}

const (
	formatoDimm         = 0x09
	formatoSodimm       = 0x0D
	formatoChip         = 0x05
	formatoLinhaDeChips = 0x0B
)

func TestArranjoContaSlotsLivresEOMaximo(t *testing.T) {
	bruto := tabelaCom(
		arranjoFisico(64*1024*1024, 0), // 64 GB in KB
		dispositivo(8192, formatoSodimm, "DIMM A"),
		dispositivo(0, formatoSodimm, "DIMM B"),
	)
	a := ArranjoDeMemoria(bruto)
	if a == nil || a.Slots != 2 || a.Livres != 1 {
		t.Fatalf("arranjo: %+v", a)
	}
	if a.Soldada == nil || *a.Soldada {
		t.Fatalf("SODIMM não é soldada: %+v", a.Soldada)
	}
	if a.MaximoBytes == nil || *a.MaximoBytes != 64<<30 {
		t.Fatalf("máximo: %v", a.MaximoBytes)
	}
}

func TestArranjoReconheceMemoriaSoldadaPeloFormatoOuPeloLocal(t *testing.T) {
	soldada := func(bruto []byte) bool {
		a := ArranjoDeMemoria(bruto)
		return a != nil && a.Soldada != nil && *a.Soldada
	}
	if !soldada(tabelaCom(dispositivo(4096, formatoChip, "Bottom-Slot 1"), dispositivo(0, formatoSodimm, "Bottom-Slot 2"))) {
		t.Error("formato Chip é soldada")
	}
	if !soldada(tabelaCom(dispositivo(8192, formatoLinhaDeChips, "Controller0-ChannelA"))) {
		t.Error("formato linha de chips é soldada")
	}
	if !soldada(tabelaCom(dispositivo(8192, formatoDimm, "Onboard Memory"))) {
		t.Error("local 'Onboard' é soldada")
	}
	if soldada(tabelaCom(dispositivo(8192, formatoDimm, "ChannelA-DIMM0"))) {
		t.Error("DIMM comum não é soldada")
	}
	// Notebook with one soldered module and one free socket: the case that matters most.
	a := ArranjoDeMemoria(tabelaCom(dispositivo(4096, formatoChip, "Onboard"), dispositivo(0, formatoSodimm, "SODIMM 1")))
	if a.Slots != 2 || a.Livres != 1 || !*a.Soldada {
		t.Errorf("soldada com slot livre: %+v", a)
	}
}

func TestArranjoMaximoEstendidoEValoresAbsurdos(t *testing.T) {
	a := ArranjoDeMemoria(tabelaCom(arranjoFisico(0x80000000, 2<<40), dispositivo(8192, formatoDimm, "A")))
	if a.MaximoBytes == nil || *a.MaximoBytes != 2<<40 {
		t.Fatalf("máximo estendido: %v", a.MaximoBytes)
	}
	// Zero, or something bigger than any board, is "not known".
	for _, kb := range []uint32{0, 0x7FFFFFFF} {
		a = ArranjoDeMemoria(tabelaCom(arranjoFisico(kb, 0), dispositivo(8192, formatoDimm, "A")))
		if kb == 0 && a.MaximoBytes != nil {
			t.Errorf("máximo zero devia ser nil, veio %d", *a.MaximoBytes)
		}
	}
}

func TestArranjoSemDispositivoOuComTabelaRuimEhNil(t *testing.T) {
	for _, bruto := range [][]byte{nil, {1, 2, 3}, make([]byte, 8), tabelaCom(), tabelaCom(arranjoFisico(1024, 0))} {
		if a := ArranjoDeMemoria(bruto); a != nil {
			t.Errorf("%v: esperava nil, veio %+v", bruto, a)
		}
	}
}

func TestSocketDoProcessadorLeORotuloDaBIOS(t *testing.T) {
	if s := SocketDoProcessador(tabelaCom(processadorSMBIOS(0x03, "LGA1151"))); s == nil || *s != "LGA1151" {
		t.Fatalf("socket: %v", s)
	}
	// A coprocessor entry is not the processor; the first CENTRAL one is.
	if s := SocketDoProcessador(tabelaCom(processadorSMBIOS(0x04, "MATH"), processadorSMBIOS(0x03, "AM4"))); s == nil || *s != "AM4" {
		t.Fatalf("socket: %v", s)
	}
	// Labels that say nothing are not sent.
	for _, vago := range []string{"", "Unknown", "Not Specified", "To Be Filled By O.E.M.", "0000"} {
		if s := SocketDoProcessador(tabelaCom(processadorSMBIOS(0x03, vago))); s != nil {
			t.Errorf("%q devia ser nil, veio %q", vago, *s)
		}
	}
	if SocketDoProcessador(nil) != nil || SocketDoProcessador(make([]byte, 8)) != nil {
		t.Error("tabela ruim é nil")
	}
}
