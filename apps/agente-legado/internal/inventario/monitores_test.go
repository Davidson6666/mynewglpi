package inventario

import "testing"

func ponteiro[T any](v T) *T { return &v }

// edidDeTeste builds the 128-byte base block of an EDID: header, maker (three letters), physical size in cm, the preferred timing
// (first detailed descriptor) and, when name is not empty, a monitor-name descriptor.
func edidDeTeste(fab string, larguraCm, alturaCm byte, hAt, hBl, vAt, vBl, clock10kHz int, nome string) []byte {
	b := make([]byte, 128)
	copy(b, []byte{0x00, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x00})
	v := uint16(fab[0]-'A'+1)<<10 | uint16(fab[1]-'A'+1)<<5 | uint16(fab[2]-'A'+1)
	b[8], b[9] = byte(v>>8), byte(v)
	b[21], b[22] = larguraCm, alturaCm
	d := b[54:72]
	d[0], d[1] = byte(clock10kHz), byte(clock10kHz>>8)
	d[2], d[3] = byte(hAt), byte(hBl)
	d[4] = byte(hAt>>8)<<4 | byte(hBl>>8)&0x0F
	d[5], d[6] = byte(vAt), byte(vBl)
	d[7] = byte(vAt>>8)<<4 | byte(vBl>>8)&0x0F
	if nome != "" {
		n := b[72:90]
		copy(n, []byte{0, 0, 0, 0xFC, 0})
		for i := 5; i < 18; i++ {
			n[i] = 0x20
		}
		copy(n[5:], []byte(nome+"\n"))
	}
	return b
}

func TestMonitorDeEDIDLeFabricanteModeloTamanhoEModo(t *testing.T) {
	m, ok := MonitorDeEDID(edidDeTeste("SAM", 53, 30, 1920, 280, 1080, 45, 14850, "S24F350"))
	if !ok {
		t.Fatal("o EDID de teste é válido")
	}
	if m.Fabricante == nil || *m.Fabricante != "SAM" || m.Modelo == nil || *m.Modelo != "S24F350" {
		t.Errorf("fabricante e modelo: %v %v", m.Fabricante, m.Modelo)
	}
	if m.Polegadas == nil || *m.Polegadas != 24.0 {
		t.Errorf("polegadas: %v", m.Polegadas)
	}
	if m.LarguraPx == nil || *m.LarguraPx != 1920 || m.AlturaPx == nil || *m.AlturaPx != 1080 {
		t.Errorf("resolução: %v x %v", m.LarguraPx, m.AlturaPx)
	}
	if m.Hz == nil || *m.Hz != 60 {
		t.Errorf("hz: %v", m.Hz)
	}
	if m.Principal {
		t.Error("o EDID não diz qual é o principal")
	}
}

func TestMonitorDeEDIDSemTamanhoFisicoDaPolegadasNulaNuncaZero(t *testing.T) {
	m, ok := MonitorDeEDID(edidDeTeste("BNQ", 0, 0, 1366, 160, 768, 30, 7200, ""))
	if !ok {
		t.Fatal("um projetor sem tamanho continua sendo um monitor")
	}
	if m.Polegadas != nil {
		t.Errorf("tamanho 0 x 0 cm vira nulo, veio %v", *m.Polegadas)
	}
	if m.LarguraPx == nil || *m.LarguraPx != 1366 {
		t.Errorf("a resolução continua: %v", m.LarguraPx)
	}
	if m.Modelo != nil {
		t.Errorf("sem descritor de nome, modelo é nulo: %v", *m.Modelo)
	}
}

func TestMonitorDeEDIDRecusaCabecalhoErradoOuEntradaCurta(t *testing.T) {
	ruim := edidDeTeste("SAM", 53, 30, 1920, 280, 1080, 45, 14850, "X")
	ruim[1] = 0x00
	if _, ok := MonitorDeEDID(ruim); ok {
		t.Error("cabeçalho errado devia ser recusado")
	}
	if _, ok := MonitorDeEDID(make([]byte, 100)); ok {
		t.Error("menos de 128 bytes devia ser recusado")
	}
	if _, ok := MonitorDeEDID(nil); ok {
		t.Error("vazio devia ser recusado")
	}
}

func TestPolegadasDeUsaADiagonalComUmaCasa(t *testing.T) {
	if p := PolegadasDe(53, 30); p == nil || *p != 24.0 {
		t.Errorf("53 x 30 cm: %v", p)
	}
	if p := PolegadasDe(34, 19); p == nil || *p != 15.3 {
		t.Errorf("34 x 19 cm: %v", p)
	}
	if PolegadasDe(0, 30) != nil || PolegadasDe(53, 0) != nil {
		t.Error("um lado zero não dá polegadas")
	}
}

// comTamanhoEmMm sets the image size, in millimetres, in the preferred timing descriptor (bytes 12 to 14 of it).
func comTamanhoEmMm(b []byte, larguraMm, alturaMm int) []byte {
	d := b[54:72]
	d[12], d[13] = byte(larguraMm), byte(alturaMm)
	d[14] = byte(larguraMm>>8)<<4 | byte(alturaMm>>8)&0x0F
	return b
}

func TestMonitorDeEDIDPrefereOTamanhoEmMilimetrosDoModoPreferido(t *testing.T) {
	// 34 x 19 cm in the base block would give 15.3; 344 x 194 mm in the timing gives the real 15.5.
	m, ok := MonitorDeEDID(comTamanhoEmMm(edidDeTeste("AUO", 34, 19, 1920, 160, 1080, 40, 34650, ""), 344, 194))
	if !ok || m.Polegadas == nil || *m.Polegadas != 15.5 {
		t.Errorf("com milímetros: %v %v", m.Polegadas, ok)
	}
	// Without millimetres in the timing, the centimetres of the base block are the fallback.
	m, _ = MonitorDeEDID(edidDeTeste("AUO", 34, 19, 1920, 160, 1080, 40, 34650, ""))
	if m.Polegadas == nil || *m.Polegadas != 15.3 {
		t.Errorf("fallback em cm: %v", m.Polegadas)
	}
}
