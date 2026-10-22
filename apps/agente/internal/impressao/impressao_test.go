package impressao

import (
	"encoding/binary"
	"errors"
	"regexp"
	"strings"
	"testing"
)

type fonteFalsa struct {
	guid    string
	guidErr error
	tabela  []byte
	tabErr  error
}

func (f fonteFalsa) MachineGuid() (string, error)  { return f.guid, f.guidErr }
func (f fonteFalsa) TabelaSMBIOS() ([]byte, error) { return f.tabela, f.tabErr }

// estrutura builds one SMBIOS structure: type, formatted part (header included) and strings.
func estrutura(tipo byte, formatada []byte, cadeias ...string) []byte {
	b := append([]byte{tipo, byte(len(formatada) + 4), 0, 0}, formatada...)
	if len(cadeias) == 0 {
		return append(b, 0, 0)
	}
	for _, c := range cadeias {
		b = append(append(b, []byte(c)...), 0)
	}
	return append(b, 0)
}

// tabela wraps structures in the 8-byte header that GetSystemFirmwareTable returns.
func tabela(estruturas ...[]byte) []byte {
	var corpo []byte
	for _, e := range estruturas {
		corpo = append(corpo, e...)
	}
	cab := make([]byte, 8)
	cab[1], cab[2] = 3, 6
	binary.LittleEndian.PutUint32(cab[4:], uint32(len(corpo)))
	return append(cab, corpo...)
}

// sistema is a type 1 structure: manufacturer, product, version, serial (string numbers 1 to 4) and a UUID.
func sistema(uuid [16]byte, serie string) []byte {
	// string numbers at offsets 4..7 of the structure, then the UUID at offsets 8..23
	formatada := append([]byte{1, 2, 3, 4}, uuid[:]...)
	return estrutura(1, formatada, "Dell Inc.", "OptiPlex", "1.0", serie)
}

func TestLerSMBIOSTipo1(t *testing.T) {
	uuid := [16]byte{0x33, 0x22, 0x11, 0x00, 0x55, 0x44, 0x77, 0x66, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff}
	bios := estrutura(0, []byte{1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}, "Fornecedor", "1.2.3")
	raw := tabela(bios, sistema(uuid, "ABC123"), estrutura(127, nil))
	id, serie := LerSMBIOS(raw)
	if id != "00112233-4455-6677-8899-aabbccddeeff" {
		t.Errorf("uuid = %q", id)
	}
	if serie != "ABC123" {
		t.Errorf("serie = %q", serie)
	}
}

func TestLerSMBIOSIgnoraValoresDePreenchimento(t *testing.T) {
	var zero [16]byte
	_, serie := LerSMBIOS(tabela(sistema(zero, "To Be Filled By O.E.M.")))
	if serie != "" {
		t.Errorf("serie de preenchimento deveria virar vazio, veio %q", serie)
	}
	id, _ := LerSMBIOS(tabela(sistema(zero, "X")))
	if id != "" {
		t.Errorf("uuid zerado deveria virar vazio, veio %q", id)
	}
	var ff [16]byte
	for i := range ff {
		ff[i] = 0xff
	}
	id, _ = LerSMBIOS(tabela(sistema(ff, "X")))
	if id != "" {
		t.Errorf("uuid todo ff deveria virar vazio, veio %q", id)
	}
}

func TestLerSMBIOSResisteALixo(t *testing.T) {
	casos := [][]byte{nil, {}, {1, 2, 3}, make([]byte, 8), append(make([]byte, 8), 1, 0xff, 0, 0, 1, 2),
		append(make([]byte, 8), 1, 3, 0), tabela([]byte{1, 4, 0, 0})}
	for i, c := range casos {
		func() {
			defer func() {
				if r := recover(); r != nil {
					t.Errorf("caso %d: pânico %v", i, r)
				}
			}()
			LerSMBIOS(c)
		}()
	}
}

var hex64 = regexp.MustCompile(`^[0-9a-f]{64}$`)

func TestCalcularFormatoEEstabilidade(t *testing.T) {
	uuid := [16]byte{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16}
	f := fonteFalsa{guid: "AAAA-BBBB", tabela: tabela(sistema(uuid, "SERIE-1"))}
	a, err := Calcular(f)
	if err != nil || !hex64.MatchString(a) {
		t.Fatalf("impressão inválida: %q, %v", a, err)
	}
	b, _ := Calcular(f)
	if a != b {
		t.Error("a impressão deve ser estável")
	}
	// The same machine, GUID in another case or with spaces: the same fingerprint.
	f2 := f
	f2.guid = "  aaaa-bbbb "
	if c, _ := Calcular(f2); c != a {
		t.Error("caixa e espaços não devem mudar a impressão")
	}
}

func TestCalcularMudaQuandoAMaquinaMuda(t *testing.T) {
	uuid := [16]byte{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16}
	base := fonteFalsa{guid: "guid-1", tabela: tabela(sistema(uuid, "SERIE-1"))}
	a, _ := Calcular(base)

	outroGuid := base
	outroGuid.guid = "guid-2"
	if b, _ := Calcular(outroGuid); b == a {
		t.Error("outro MachineGuid deve dar outra impressão")
	}
	outroHardware := base
	outroHardware.tabela = tabela(sistema([16]byte{9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9}, "SERIE-2"))
	if b, _ := Calcular(outroHardware); b == a {
		t.Error("o mesmo disco em outro hardware (outro SMBIOS) deve dar outra impressão: é a cópia de disco")
	}
}

func TestCalcularNaoVazaOsIdentificadores(t *testing.T) {
	f := fonteFalsa{guid: "guid-secreto-123", tabela: tabela(sistema([16]byte{1}, "SERIE-SECRETA"))}
	imp, _ := Calcular(f)
	for _, bruto := range []string{"guid-secreto-123", "SERIE-SECRETA", "serie-secreta"} {
		if strings.Contains(strings.ToLower(imp), strings.ToLower(bruto)) {
			t.Errorf("a impressão contém %q", bruto)
		}
	}
}

func TestCalcularSemGuidFalha(t *testing.T) {
	for _, f := range []fonteFalsa{
		{guid: "", tabela: nil},
		{guidErr: errors.New("sem acesso")},
		{guid: "   "},
	} {
		if _, err := Calcular(f); !errors.Is(err, ErrSemIdentificador) {
			t.Errorf("sem GUID deveria falhar, veio %v", err)
		}
	}
}

func TestCalcularSemSMBIOSAindaFunciona(t *testing.T) {
	f := fonteFalsa{guid: "guid-1", tabErr: errors.New("indisponível")}
	imp, err := Calcular(f)
	if err != nil || !hex64.MatchString(imp) {
		t.Fatalf("sem SMBIOS deveria funcionar só com o GUID: %q %v", imp, err)
	}
}
