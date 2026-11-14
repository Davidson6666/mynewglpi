package inventario

import (
	"encoding/binary"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func nvmeLog(tempK uint16, usado byte, horas uint64) []byte {
	b := make([]byte, 512)
	binary.LittleEndian.PutUint16(b[1:], tempK)
	b[5] = usado
	binary.LittleEndian.PutUint64(b[128:], horas)
	return b
}

func TestSaudeDoNVMe(t *testing.T) {
	temp, horas, desgaste := SaudeDoNVMe(nvmeLog(273+41, 7, 15234))
	if temp == nil || *temp != 41 || horas == nil || *horas != 15234 || desgaste == nil || *desgaste != 7 {
		t.Fatalf("leitura errada: %v %v %v", temp, horas, desgaste)
	}
	// A log of the wrong size is not read at all.
	if a, b, c := SaudeDoNVMe(make([]byte, 100)); a != nil || b != nil || c != nil {
		t.Fatal("log curto devia dar nada")
	}
	// A temperature of 0 K (not reported) or absurd is dropped; the rest stays.
	temp, horas, _ = SaudeDoNVMe(nvmeLog(0, 3, 10))
	if temp != nil || horas == nil {
		t.Fatal("temperatura 0 K devia sumir, horas ficar")
	}
	// Percentage used above 255 cannot happen (one byte); 255 is kept as is (the schema caps at 255).
	_, _, d := SaudeDoNVMe(nvmeLog(300, 255, 1))
	if d == nil || *d != 255 {
		t.Fatal("desgaste 255 devia ficar")
	}
}

func TestBateriaDaInformacao(t *testing.T) {
	b := make([]byte, 36)
	binary.LittleEndian.PutUint32(b[0:], 0x80000000) // BATTERY_SYSTEM_BATTERY
	b[4] = 1                                         // rechargeable
	binary.LittleEndian.PutUint32(b[12:], 50000)
	binary.LittleEndian.PutUint32(b[16:], 41000)
	binary.LittleEndian.PutUint32(b[32:], 312)
	bat := BateriaDaInformacao(b)
	if bat == nil || bat.CapacidadeProjeto != 50000 || bat.CapacidadeAtual != 41000 || bat.Ciclos == nil || *bat.Ciclos != 312 {
		t.Fatalf("leitura errada: %+v", bat)
	}
	// A UPS or a battery that reports no capacity is not a notebook battery.
	binary.LittleEndian.PutUint32(b[0:], 0)
	if BateriaDaInformacao(b) != nil {
		t.Fatal("bateria que não é do sistema devia ser ignorada")
	}
	binary.LittleEndian.PutUint32(b[0:], 0x80000000)
	binary.LittleEndian.PutUint32(b[12:], 0)
	if BateriaDaInformacao(b) != nil {
		t.Fatal("capacidade 0 devia ser ignorada")
	}
	// Cycle count 0 means "not reported".
	binary.LittleEndian.PutUint32(b[12:], 50000)
	binary.LittleEndian.PutUint32(b[32:], 0)
	if bat := BateriaDaInformacao(b); bat == nil || bat.Ciclos != nil {
		t.Fatal("ciclos 0 devia virar nulo")
	}
	if BateriaDaInformacao(b[:20]) != nil {
		t.Fatal("estrutura curta devia ser ignorada")
	}
}

func TestBitLockerDaPropriedade(t *testing.T) {
	casos := map[uint32]string{1: "ligado", 6: "ligado", 2: "desligado", 5: "suspenso"}
	for v, esperado := range casos {
		if s := BitLockerDaPropriedade(v); s == nil || *s != esperado {
			t.Errorf("%d: esperava %s", v, esperado)
		}
	}
	for _, v := range []uint32{0, 3, 4, 7, 8, 99} {
		if BitLockerDaPropriedade(v) != nil {
			t.Errorf("%d devia ser sem informação", v)
		}
	}
}

func TestSaudeNoInventario(t *testing.T) {
	inv := Inventario{}
	if bruto, _ := json.Marshal(inv); strings.Contains(string(bruto), "saude") {
		t.Fatal("sem saúde, o grupo não vai (agente antigo e servidor antigo continuam iguais)")
	}

	dias, mem := 3, 55
	inv.Saude = &Saude{
		Uso:     &Uso{DiasLigado: &dias, MemoriaUsoPercent: &mem, Inicializacao: []string{"OneDrive", "", "OneDrive", "Teams\x07"}},
		Falhas:  &Falhas{TelasAzuis: 2},
		Bateria: nil,
	}
	inv.Normalizar()
	if got := inv.Saude.Uso.Inicializacao; len(got) != 2 || got[0] != "OneDrive" || got[1] != "Teams" {
		t.Fatalf("lista de inicialização devia ser limpa, sem repetição e ordenada: %q", got)
	}
	bruto, _ := json.Marshal(inv.Saude)
	s := string(bruto)
	for _, esperado := range []string{`"uso":`, `"falhas30d":`, `"telasAzuis":2`} {
		if !strings.Contains(s, esperado) {
			t.Errorf("faltou %s em %s", esperado, s)
		}
	}
	for _, ausente := range []string{`"discos"`, `"windows"`, `"win11"`, `"bateria"`} {
		if strings.Contains(s, ausente) {
			t.Errorf("parte não lida (%s) não devia ir: %s", ausente, s)
		}
	}

	// What changes all the time (days on, memory in use) does not make a new version.
	a := inv
	outroDia, outraMem := 4, 80
	b := inv
	b.Saude = &Saude{Uso: &Uso{DiasLigado: &outroDia, MemoriaUsoPercent: &outraMem, Inicializacao: inv.Saude.Uso.Inicializacao}, Falhas: inv.Saude.Falhas}
	if a.Estavel() != b.Estavel() {
		t.Fatal("dias ligado e memória em uso não podem contar como mudança")
	}
	c := b
	c.Saude = &Saude{Uso: b.Saude.Uso, Falhas: &Falhas{TelasAzuis: 9}}
	if c.Estavel() == b.Estavel() {
		t.Fatal("telas azuis contam como mudança")
	}
}

func TestJuntarSaude(t *testing.T) {
	sim := true
	dias := 2
	coletor := &Saude{Uso: &Uso{DiasLigado: &dias}, Windows: &WindowsSaude{FirewallLigado: &sim}, Win11: &Win11{Tpm2: &sim}}
	data := "2026-10-30"
	bit := "ligado"
	exec := &SaudePrivilegiada{
		Discos:            []DiscoSaude{{Nome: "Disco 0", FalhaPrevista: &sim}},
		Falhas:            &Falhas{TelasAzuis: 1},
		UltimaAtualizacao: &data,
		BitLocker:         &bit,
	}
	s := JuntarSaude(coletor, exec)
	if len(s.Discos) != 1 || s.Falhas.TelasAzuis != 1 || s.Uso.DiasLigado == nil {
		t.Fatalf("faltou parte: %+v", s)
	}
	if s.Windows.FirewallLigado == nil || s.Windows.UltimaAtualizacao == nil || *s.Windows.UltimaAtualizacao != data || s.Windows.BitLocker == nil {
		t.Fatalf("windows devia juntar as duas metades: %+v", s.Windows)
	}
	// Without the executor's half, the collector's half still goes; with neither, nothing goes.
	if s := JuntarSaude(coletor, nil); s == nil || s.Discos != nil {
		t.Fatal("só a metade do coletor")
	}
	if JuntarSaude(nil, nil) != nil {
		t.Fatal("sem nada, sem grupo")
	}
	if s := JuntarSaude(nil, exec); s == nil || s.Windows == nil || s.Windows.BitLocker == nil {
		t.Fatal("só a metade do executor")
	}
}

func TestSaudePrivilegiadaValida(t *testing.T) {
	// The file the executor leaves is read back by the agent: anything out of range is dropped, never sent.
	quente, gasto := 400, 999
	sp := SaudePrivilegiada{Discos: []DiscoSaude{{Nome: strings.Repeat("x", 300), TemperaturaC: &quente, DesgastePercent: &gasto}}}
	sp.Normalizar()
	d := sp.Discos[0]
	if len(d.Nome) != 256 || d.TemperaturaC != nil || d.DesgastePercent != nil {
		t.Fatalf("valores fora da faixa deviam sumir: %+v", d)
	}
	ruim := "2026-13-45"
	sp.UltimaAtualizacao = &ruim
	estranho := "talvez"
	sp.BitLocker = &estranho
	sp.Normalizar()
	if sp.UltimaAtualizacao != nil || sp.BitLocker != nil {
		t.Fatal("data ou estado inválido devia sumir")
	}
}

func instante(s string) *time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		panic(err)
	}
	return &t
}

// The Windows backup (agent 0.22.0): only the date of the last success and whether the last one failed, never the text of an event.
func TestBackupDosEventos(t *testing.T) {
	// Nothing recorded at all in the backup log: the machine never made one (the group goes, with no date).
	b := BackupDosEventos(nil, nil, false)
	if b == nil || b.UltimoSucessoEm != nil || b.UltimoFalhou != nil {
		t.Fatalf("sem nenhum evento devia dar um grupo vazio: %+v", b)
	}
	// Only successes: the date of the newest and "did not fail".
	b = BackupDosEventos(instante("2026-11-12T22:05:00Z"), nil, true)
	if b.UltimoSucessoEm == nil || *b.UltimoSucessoEm != "2026-11-12T22:05:00Z" || b.UltimoFalhou == nil || *b.UltimoFalhou {
		t.Fatalf("só sucesso: %+v", b)
	}
	// A failure older than the success: the last one worked.
	b = BackupDosEventos(instante("2026-11-12T22:05:00Z"), instante("2026-11-10T22:05:00Z"), true)
	if *b.UltimoFalhou {
		t.Fatal("falha antiga não conta")
	}
	// A failure newer than the success: the last one failed (the date of the last success stays).
	b = BackupDosEventos(instante("2026-11-12T22:05:00Z"), instante("2026-11-13T22:05:00Z"), true)
	if !*b.UltimoFalhou || *b.UltimoSucessoEm != "2026-11-12T22:05:00Z" {
		t.Fatalf("falha mais nova: %+v", b)
	}
	// Failures only, never a success.
	b = BackupDosEventos(nil, instante("2026-11-13T22:05:00Z"), true)
	if b.UltimoSucessoEm != nil || b.UltimoFalhou == nil || !*b.UltimoFalhou {
		t.Fatalf("só falha: %+v", b)
	}
	// The date goes in UTC whatever the zone of the time.
	local := time.FixedZone("BRT", -3*3600)
	t0 := time.Date(2026, 11, 12, 19, 5, 0, 0, local)
	b = BackupDosEventos(&t0, nil, true)
	if *b.UltimoSucessoEm != "2026-11-12T22:05:00Z" {
		t.Fatalf("devia ir em UTC: %s", *b.UltimoSucessoEm)
	}
}

func TestBackupJuntaEValida(t *testing.T) {
	ok := "2026-11-12T22:05:00Z"
	nao := false
	exec := &SaudePrivilegiada{Backup: &BackupWindows{UltimoSucessoEm: &ok, UltimoFalhou: &nao}}
	if s := JuntarSaude(nil, exec); s == nil || s.Backup == nil || s.Backup.UltimoSucessoEm == nil {
		t.Fatal("o backup do executor devia ir no grupo")
	}
	// An invalid date from the file is dropped, never sent.
	ruim := "ontem"
	exec = &SaudePrivilegiada{Backup: &BackupWindows{UltimoSucessoEm: &ruim, UltimoFalhou: &nao}}
	exec.Normalizar()
	if exec.Backup == nil || exec.Backup.UltimoSucessoEm != nil {
		t.Fatalf("data inválida devia sumir: %+v", exec.Backup)
	}
	// A change of the date counts as a change of the inventory (it must reach the server).
	a := &Inventario{Saude: &Saude{Backup: &BackupWindows{UltimoSucessoEm: &ok}}}
	novo := "2026-11-13T22:05:00Z"
	b := &Inventario{Saude: &Saude{Backup: &BackupWindows{UltimoSucessoEm: &novo}}}
	if a.Estavel() == b.Estavel() {
		t.Fatal("a data do último backup conta como mudança")
	}
}
