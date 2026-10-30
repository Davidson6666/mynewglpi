package inventario

import (
	"encoding/binary"
	"testing"
)

// tabelaComChassi is a raw SMBIOS table (8-byte header and the structures) with one chassis structure (type 3) and the end mark.
func tabelaComChassi(tipo byte) []byte {
	corpo := []byte{3, 9, 0, 0, 1, tipo, 0, 0, 0, 0, 0}
	corpo = append(corpo, 127, 4, 0, 0, 0, 0)
	cab := make([]byte, 8)
	binary.LittleEndian.PutUint32(cab[4:8], uint32(len(corpo)))
	return append(cab, corpo...)
}

func TestTipoDeChassi(t *testing.T) {
	casos := []struct {
		chassi byte
		quer   string
	}{
		{3, "desktop"}, {4, "desktop"}, {6, "desktop"}, {7, "desktop"}, {13, "desktop"}, {35, "desktop"},
		{8, "notebook"}, {9, "notebook"}, {10, "notebook"}, {14, "notebook"}, {31, "notebook"},
		{0x8A, "notebook"}, // bit 7 is the chassis lock, not part of the type
		{17, "outro"}, {23, "outro"}, {2, "outro"},
	}
	for _, c := range casos {
		got := TipoDeChassi(tabelaComChassi(c.chassi))
		if got == nil || *got != c.quer {
			t.Errorf("chassi %d: %v, esperava %s", c.chassi, got, c.quer)
		}
	}
}

func TestTipoDeChassiSemEstruturaOuTabelaInvalidaEhNulo(t *testing.T) {
	semChassi := append(make([]byte, 8), 127, 4, 0, 0, 0, 0)
	binary.LittleEndian.PutUint32(semChassi[4:8], 6)
	if TipoDeChassi(semChassi) != nil || TipoDeChassi(nil) != nil || TipoDeChassi([]byte{1, 2, 3}) != nil {
		t.Error("sem estrutura tipo 3, ou tabela inválida, o tipo é nulo")
	}
}

func TestConexaoDoTipoDeAdaptador(t *testing.T) {
	for tipo, quer := range map[uint32]string{71: "wifi", 6: "cabo", 53: "outro", 24: "outro", 0: "outro"} {
		if got := ConexaoDoTipo(tipo); got != quer {
			t.Errorf("tipo %d: %s, esperava %s", tipo, got, quer)
		}
	}
}

func TestConexaoDeIgnoraAdaptadorVirtualMesmoQueDigaEthernet(t *testing.T) {
	casos := []struct {
		tipo            uint32
		descricao, quer string
	}{
		{6, "Realtek PCIe GbE Family Controller", "cabo"},
		{6, "Intel(R) Ethernet Connection (7) I219-V", "cabo"},
		{71, "Intel(R) Wi-Fi 6 AX201 160MHz", "wifi"},
		{6, "Hyper-V Virtual Ethernet Adapter #2", "outro"},
		{6, "VMware Virtual Ethernet Adapter for VMnet8", "outro"},
		{6, "VirtualBox Host-Only Ethernet Adapter", "outro"},
		{6, "TAP-Windows Adapter V9", "outro"},
		{6, "Cisco AnyConnect Secure Mobility Client Virtual Miniport Adapter", "outro"},
		{6, "Bluetooth Device (Personal Area Network)", "outro"},
		{53, "Qualquer coisa", "outro"},
	}
	for _, c := range casos {
		if got := ConexaoDe(c.tipo, c.descricao); got != c.quer {
			t.Errorf("%d %q: %s, esperava %s", c.tipo, c.descricao, got, c.quer)
		}
	}
}
