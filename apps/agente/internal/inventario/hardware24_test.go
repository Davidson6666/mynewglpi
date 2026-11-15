package inventario

import "testing"

// Agent 0.24.0 (2026-11-15): what the monitor tells beyond its name (the product code of the EDID and whether the input is digital or
// analog), the date of the video driver, the memory array and the socket in the inventory.

func TestMonitorDeEDIDLeOCodigoDoProdutoEATipoDeEntrada(t *testing.T) {
	b := edidDeTeste("LGD", 53, 30, 1920, 280, 1080, 45, 14850, "") // no name descriptor: the case that needs the product code
	b[10], b[11] = 0xAE, 0x04
	b[20] = 0x80 // digital input
	m, ok := MonitorDeEDID(b)
	if !ok {
		t.Fatal("EDID válido")
	}
	if m.Modelo != nil {
		t.Errorf("sem descritor de nome não há modelo: %v", *m.Modelo)
	}
	if m.CodigoProduto == nil || *m.CodigoProduto != "04AE" {
		t.Errorf("código do produto: %v", m.CodigoProduto)
	}
	if m.Entrada == nil || *m.Entrada != "digital" {
		t.Errorf("entrada: %v", m.Entrada)
	}
	b[20] = 0x0A // analog (bit 7 clear): VGA
	m, _ = MonitorDeEDID(b)
	if m.Entrada == nil || *m.Entrada != "analogica" {
		t.Errorf("entrada analógica: %v", m.Entrada)
	}
	// A product code of zero says nothing.
	b[10], b[11] = 0, 0
	m, _ = MonitorDeEDID(b)
	if m.CodigoProduto != nil {
		t.Errorf("código 0000 devia ser nil, veio %q", *m.CodigoProduto)
	}
}

func TestDataDoDriverDaPlacaDeVideo(t *testing.T) {
	casos := map[string]string{
		"11-19-2024": "2024-11-19", // the registry writes month-day-year
		"6-1-2019":   "2019-06-01",
		"2023-03-04": "2023-03-04",
	}
	for entrada, quer := range casos {
		if got := DataDoDriver(entrada); got == nil || *got != quer {
			t.Errorf("%q: quis %s, veio %v", entrada, quer, got)
		}
	}
	for _, ruim := range []string{"", "ontem", "13-40-2020", "1-1-1980", "12-31-2099", "0-0-0"} {
		if got := DataDoDriver(ruim); got != nil {
			t.Errorf("%q devia ser nil, veio %s", ruim, *got)
		}
	}
}

func TestNormalizacaoDoArranjoEDoSocket(t *testing.T) {
	inv := completo()
	sim := true
	max := int64(64 << 30)
	inv.Hardware.MemoriaArranjo = &ArranjoMemoria{Slots: 2, Livres: 1, Soldada: &sim, MaximoBytes: &max}
	inv.Hardware.ProcessadorSocket = Texto("  LGA1151  ", 30)
	inv.Normalizar()
	a := inv.Hardware.MemoriaArranjo
	if a == nil || a.Slots != 2 || a.Livres != 1 || *inv.Hardware.ProcessadorSocket != "LGA1151" {
		t.Fatalf("normalizado: %+v %v", a, inv.Hardware.ProcessadorSocket)
	}
	// Absurd values are dropped or clamped, never sent: more free than slots, too many slots, a maximum above any board.
	inv.Hardware.MemoriaArranjo = &ArranjoMemoria{Slots: 200, Livres: 300}
	inv.Normalizar()
	if inv.Hardware.MemoriaArranjo != nil {
		t.Errorf("200 slots não existe: %+v", inv.Hardware.MemoriaArranjo)
	}
	enorme := int64(1) << 60
	inv.Hardware.MemoriaArranjo = &ArranjoMemoria{Slots: 2, Livres: 5, MaximoBytes: &enorme}
	inv.Normalizar()
	if a := inv.Hardware.MemoriaArranjo; a == nil || a.Livres != 2 || a.MaximoBytes != nil {
		t.Errorf("livres vira no máximo os slots e o máximo absurdo some: %+v", a)
	}
}
