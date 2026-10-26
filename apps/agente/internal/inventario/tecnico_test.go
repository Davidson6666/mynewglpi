package inventario

import (
	"encoding/binary"
	"reflect"
	"strings"
	"testing"
)

// memoryDevice builds a type 17 structure (SMBIOS 2.7 layout, 0x22 bytes) followed by its strings.
func memoryDevice(tamanhoMB uint16, tipo byte, nominal, configurada uint16, fabricante, parte string) []byte {
	f := make([]byte, 0x22)
	f[0] = 17
	f[1] = byte(len(f))
	binary.LittleEndian.PutUint16(f[0x0C:], tamanhoMB)
	f[0x12] = tipo
	binary.LittleEndian.PutUint16(f[0x15:], nominal)
	binary.LittleEndian.PutUint16(f[0x20:], configurada)
	var cadeias []string
	if fabricante != "" {
		cadeias = append(cadeias, fabricante)
		f[0x17] = byte(len(cadeias))
	}
	if parte != "" {
		cadeias = append(cadeias, parte)
		f[0x1A] = byte(len(cadeias))
	}
	f = append(f, []byte(strings.Join(cadeias, "\x00"))...)
	if len(cadeias) == 0 {
		return append(f, 0, 0)
	}
	return append(f, 0, 0)
}

func tabelaCom(estruturas ...[]byte) []byte {
	var corpo []byte
	for _, e := range estruturas {
		corpo = append(corpo, e...)
	}
	corpo = append(corpo, 127, 4, 0, 0, 0, 0) // end of table
	cab := make([]byte, 8)
	binary.LittleEndian.PutUint32(cab[4:], uint32(len(corpo)))
	return append(cab, corpo...)
}

func TestModulosDeMemoriaLeTamanhoTipoVelocidadeEFabricante(t *testing.T) {
	bruto := tabelaCom(
		memoryDevice(8192, 0x1A, 3200, 2933, "Samsung", "M471A1K43DB1-CTD"),
		memoryDevice(0, 0x1A, 0, 0, "", ""), // empty slot: out
		memoryDevice(16384, 0x22, 4800, 0, "Kingston", "Not Specified"),
	)
	m := ModulosDeMemoria(bruto)
	if len(m) != 2 {
		t.Fatalf("esperava 2 módulos, vieram %d: %+v", len(m), m)
	}
	if m[0].CapacidadeBytes != 8<<30 || *m[0].Tipo != "DDR4" || *m[0].VelocidadeMhz != 2933 || *m[0].Fabricante != "Samsung" || *m[0].PartNumber != "M471A1K43DB1-CTD" {
		t.Errorf("módulo 1: %+v", m[0])
	}
	// The configured speed is what runs; with none, the rated speed. A part number that says nothing becomes nil.
	if m[1].CapacidadeBytes != 16<<30 || *m[1].Tipo != "DDR5" || *m[1].VelocidadeMhz != 4800 || m[1].PartNumber != nil {
		t.Errorf("módulo 2: %+v", m[1])
	}
}

func TestModulosDeMemoriaComTamanhoEstendidoEmKB(t *testing.T) {
	grande := memoryDevice(0x7FFF, 0x1A, 2666, 0, "", "")
	binary.LittleEndian.PutUint32(grande[0x1C:], 65536)        // 64 GB in MB
	pequeno := memoryDevice(0x8000|2048, 0x12, 400, 0, "", "") // 2048 KB = 2 MB
	m := ModulosDeMemoria(tabelaCom(grande, pequeno))
	if len(m) != 2 || m[0].CapacidadeBytes != 64<<30 || m[1].CapacidadeBytes != 2<<20 {
		t.Fatalf("módulos: %+v", m)
	}
}

func TestModulosDeMemoriaComTabelaRuimNaoQuebra(t *testing.T) {
	for _, bruto := range [][]byte{nil, {1, 2, 3}, make([]byte, 8), append(make([]byte, 8), 17, 2, 0, 0), append(make([]byte, 8), 17, 0xFF, 0, 0)} {
		if m := ModulosDeMemoria(bruto); len(m) != 0 {
			t.Errorf("%v: esperava vazio, veio %+v", bruto, m)
		}
	}
}

func TestDetectarAntivirusReconhecePorNomeSemInventarNada(t *testing.T) {
	soft := []Program{
		{Nome: "Google Chrome"}, {Nome: "ESET Endpoint Security"}, {Nome: "Kaspersky Small Office Security"},
		{Nome: "Reset Password Tool"}, // contains "eset" inside a word: not ESET
		{Nome: "AVG AntiVirus Free"}, {Nome: "Avast Free Antivirus"}, {Nome: "Havgood"},
	}
	servicos := []Servico{{Nome: "WinDefend", Estado: "rodando"}, {Nome: "Spooler", Estado: "rodando"}}
	got := DetectarAntivirus(soft, servicos)
	quer := []string{"AVG", "Avast", "ESET", "Kaspersky", "Microsoft Defender"}
	if !reflect.DeepEqual(got, quer) {
		t.Errorf("veio %v, esperava %v", got, quer)
	}
	// Defender stopped (a third-party antivirus took over) is not listed; nothing found is an empty list, not nil names.
	if g := DetectarAntivirus(nil, []Servico{{Nome: "WinDefend", Estado: "parado"}}); len(g) != 0 {
		t.Errorf("defender parado: %v", g)
	}
}

func TestEstadoDoCentroDeSegurancaTraduzOsCodigosDaApi(t *testing.T) {
	casos := []struct {
		saude uint32
		lido  bool
		quer  string
	}{
		{0, true, EstadoAVProtegido}, {1, true, EstadoAVNaoMonitorado}, {2, true, EstadoAVAtencao}, {3, true, EstadoAVAtencao},
		{9, true, EstadoAVDesconhecido}, {0, false, EstadoAVDesconhecido},
	}
	for _, c := range casos {
		if got := EstadoDoCentroDeSeguranca(c.saude, c.lido); got != c.quer {
			t.Errorf("%d/%v: %s, esperava %s", c.saude, c.lido, got, c.quer)
		}
	}
}

func TestNormalizarCortaEDescartaOsCamposTecnicosNovos(t *testing.T) {
	s := func(v string) *string { return &v }
	ruim, enorme := -5, 99999
	neg := int64(-1)
	inv := Inventario{
		Sistema: Sistema{Nome: "Windows", InstaladoEm: s("05/03/2024"), Antivirus: Antivirus{Estado: "qualquer", Produtos: []string{"  ", "B", "A", "B", strings.Repeat("x", 200)}}},
		Hardware: Hardware{
			Threads: &ruim, FrequenciaMhz: &enorme,
			MemoriaModulos: []ModuloMemoria{{CapacidadeBytes: 0}, {CapacidadeBytes: 4 << 30, VelocidadeMhz: &ruim, Tipo: s("DDR4\x00")}},
			GPUs:           []GPU{{Modelo: "  "}, {Modelo: "Placa\tX", MemoriaBytes: &neg, Driver: s(" 1.2 ")}},
		},
	}
	inv.Normalizar()
	if inv.Sistema.InstaladoEm != nil {
		t.Errorf("data fora do formato devia sair: %v", *inv.Sistema.InstaladoEm)
	}
	if inv.Sistema.Antivirus.Estado != EstadoAVDesconhecido {
		t.Errorf("estado: %s", inv.Sistema.Antivirus.Estado)
	}
	if p := inv.Sistema.Antivirus.Produtos; len(p) != 3 || p[0] != "A" || p[1] != "B" || len(p[2]) != 80 {
		t.Errorf("produtos: %v", p)
	}
	if inv.Hardware.Threads != nil || inv.Hardware.FrequenciaMhz != nil {
		t.Error("threads e frequência fora da faixa deviam sair")
	}
	if m := inv.Hardware.MemoriaModulos; len(m) != 1 || m[0].VelocidadeMhz != nil || *m[0].Tipo != "DDR4" {
		t.Errorf("módulos: %+v", m)
	}
	if g := inv.Hardware.GPUs; len(g) != 1 || g[0].Modelo != "Placa X" || g[0].MemoriaBytes != nil || *g[0].Driver != "1.2" {
		t.Errorf("gpus: %+v", g)
	}
	// Lists that are empty go out as [] (never null: the server's schema wants an array).
	var vazio Inventario
	vazio.Normalizar()
	bruto, _ := vazio.Marshal()
	for _, quer := range []string{`"memoriaModulos":[]`, `"gpus":[]`, `"produtos":[]`} {
		if !strings.Contains(string(bruto), quer) {
			t.Errorf("faltou %s em %s", quer, bruto)
		}
	}
}

func TestOsCamposNovosEntramNaComparacaoDeMudanca(t *testing.T) {
	a := completo()
	b := completo()
	if a.Estavel() != b.Estavel() {
		t.Fatal("o mesmo inventário tem que dar a mesma impressão")
	}
	g := "Outra placa"
	b.Hardware.GPUs = append(b.Hardware.GPUs, GPU{Modelo: g})
	if a.Estavel() == b.Estavel() {
		t.Error("uma placa de vídeo nova tem que contar como mudança")
	}
	c := completo()
	c.Sistema.Antivirus.Estado = EstadoAVAtencao
	if a.Estavel() == c.Estavel() {
		t.Error("o antivírus que passa a pedir atenção tem que contar como mudança")
	}
}
