package inventario

import (
	"encoding/binary"
	"sort"
	"time"
)

// Machine health (2026-11-05, docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md). It is read in two halves: the collector
// (the agent's restricted account) reads what any account may read, and the executor (LocalSystem, once a day, read only) reads the
// disks, the battery, the event log and BitLocker, which the restricted account cannot. The agent joins them into one group.
// Only flags and numbers: never a text of a log, never a path.

// Saude is the optional "saude" group of the inventory. Every part may be missing.
type Saude struct {
	Discos  []DiscoSaude   `json:"discos,omitempty"`
	Bateria *Bateria       `json:"bateria,omitempty"`
	Falhas  *Falhas        `json:"falhas30d,omitempty"`
	Windows *WindowsSaude  `json:"windows,omitempty"`
	Win11   *Win11         `json:"win11,omitempty"`
	Uso     *Uso           `json:"uso,omitempty"`
	Backup  *BackupWindows `json:"backup,omitempty"`
}

// BackupWindows is what the Windows backup log says (agent 0.22.0; David, 2026-11-14, docs/superpowers/specs/2026-11-14-status-de-backup-design.md):
// the moment of the last successful backup (UTC) and whether the newest backup event is a failure. Only a date and a flag: never the text of an
// event, a path or a file name. A machine that never made a backup sends the group with both empty.
type BackupWindows struct {
	UltimoSucessoEm *string `json:"ultimoSucessoEm"`
	UltimoFalhou    *bool   `json:"ultimoFalhou"`
}

// BackupDosEventos works the group out from the newest success and the newest failure of the Windows backup log. `houveEvento` says whether
// the log has any event at all (nil dates with events means the log has no success or failure of the kinds that are read).
func BackupDosEventos(ultimoSucesso, ultimaFalha *time.Time, houveEvento bool) *BackupWindows {
	b := &BackupWindows{}
	if !houveEvento && ultimoSucesso == nil && ultimaFalha == nil {
		return b
	}
	if ultimoSucesso != nil {
		d := ultimoSucesso.UTC().Format(time.RFC3339)
		b.UltimoSucessoEm = &d
	}
	falhou := ultimaFalha != nil && (ultimoSucesso == nil || ultimaFalha.After(*ultimoSucesso))
	b.UltimoFalhou = &falhou
	return b
}

// DiscoSaude is one physical disk. nil = the disk does not report it.
type DiscoSaude struct {
	Nome            string `json:"nome"`
	FalhaPrevista   *bool  `json:"falhaPrevista"`
	TemperaturaC    *int   `json:"temperaturaC"`
	HorasLigado     *int64 `json:"horasLigado"`
	DesgastePercent *int   `json:"desgastePercent"`
}

// Bateria is the notebook battery, in mWh.
type Bateria struct {
	CapacidadeProjeto uint32  `json:"capacidadeProjetoMWh"`
	CapacidadeAtual   uint32  `json:"capacidadeAtualMWh"`
	Ciclos            *uint32 `json:"ciclos"`
}

// Falhas counts the events of the last 30 days.
type Falhas struct {
	TelasAzuis               int `json:"telasAzuis"`
	DesligamentosInesperados int `json:"desligamentosInesperados"`
	ErrosDisco               int `json:"errosDisco"`
	Travamentos              int `json:"travamentos"`
}

// WindowsSaude is the state of Windows. UltimaAtualizacao and BitLocker come from the executor, the rest from the collector.
type WindowsSaude struct {
	UltimaAtualizacao *string `json:"ultimaAtualizacao"`
	ReinicioPendente  *bool   `json:"reinicioPendente"`
	Ativado           *bool   `json:"ativado"`
	FirewallLigado    *bool   `json:"firewallLigado"`
	BitLocker         *string `json:"bitlocker"`
}

// Win11 is what Windows 11 requires of the machine.
type Win11 struct {
	Tpm2       *bool `json:"tpm2"`
	SecureBoot *bool `json:"secureBoot"`
	Uefi       *bool `json:"uefi"`
}

// Uso is how the machine is being used. Inicializacao holds only the NAMES of the startup entries, never their command line.
type Uso struct {
	DiasLigado        *int     `json:"diasLigado"`
	MemoriaUsoPercent *int     `json:"memoriaUsoPercent"`
	Inicializacao     []string `json:"inicializacao"`
}

// SaudePrivilegiada is the half the executor reads and leaves in the agent's data folder (saude.json).
type SaudePrivilegiada struct {
	Discos            []DiscoSaude   `json:"discos,omitempty"`
	Bateria           *Bateria       `json:"bateria,omitempty"`
	Falhas            *Falhas        `json:"falhas30d,omitempty"`
	UltimaAtualizacao *string        `json:"ultimaAtualizacao,omitempty"`
	BitLocker         *string        `json:"bitlocker,omitempty"`
	Backup            *BackupWindows `json:"backup,omitempty"`
}

// The limits are the same as the server's (packages/shared/src/agente.ts, saudeSchema).
const (
	maxDiscosSaude    = 32
	maxInicializacao  = 200
	maxNomeSaude      = 256
	maxContagemFalhas = 100_000
)

// Estados of BitLocker, as the server accepts them.
const (
	BitLockerLigado    = "ligado"
	BitLockerDesligado = "desligado"
	BitLockerSuspenso  = "suspenso"
)

// SaudeDoNVMe reads the NVMe "SMART / Health Information" log page (02h, 512 bytes): composite temperature (bytes 1-2, kelvin),
// percentage used (byte 5) and power-on hours (bytes 128-143; the low 8 bytes are enough for any real disk).
func SaudeDoNVMe(log []byte) (temperaturaC *int, horas *int64, desgaste *int) {
	if len(log) < 512 {
		return nil, nil, nil
	}
	if k := int(binary.LittleEndian.Uint16(log[1:3])); k > 0 {
		if c := k - 273; c >= -40 && c <= 150 {
			temperaturaC = &c
		}
	}
	d := int(log[5])
	desgaste = &d
	if h := binary.LittleEndian.Uint64(log[128:136]); h <= 2_000_000 {
		v := int64(h)
		horas = &v
	}
	return temperaturaC, horas, desgaste
}

// BATTERY_INFORMATION flags.
const (
	bateriaDoSistema  = 0x80000000
	capacidadeRelativ = 0x40000000
)

// BateriaDaInformacao reads a BATTERY_INFORMATION (36 bytes): Capabilities, Technology, Reserved[3], Chemistry[4], DesignedCapacity,
// FullChargedCapacity, DefaultAlert1, DefaultAlert2, CriticalBias, CycleCount. Only a system battery that reports capacities in mWh
// (not relative) is kept: a UPS on USB is not the notebook's battery.
func BateriaDaInformacao(b []byte) *Bateria {
	if len(b) < 36 {
		return nil
	}
	cap := binary.LittleEndian.Uint32(b[0:4])
	if cap&bateriaDoSistema == 0 || cap&capacidadeRelativ != 0 {
		return nil
	}
	projeto := binary.LittleEndian.Uint32(b[12:16])
	atual := binary.LittleEndian.Uint32(b[16:20])
	if projeto == 0 || projeto > 10_000_000 || atual > 10_000_000 {
		return nil
	}
	bat := &Bateria{CapacidadeProjeto: projeto, CapacidadeAtual: atual}
	if ciclos := binary.LittleEndian.Uint32(b[32:36]); ciclos > 0 && ciclos <= 1_000_000 {
		bat.Ciclos = &ciclos
	}
	return bat
}

// BitLockerDaPropriedade translates the shell property System.Volume.BitLockerProtection (what Explorer uses for the lock icon):
// 1 and 6 on (6 = on and locked), 2 off, 5 suspended. Encrypting, decrypting and the other values are "no information".
func BitLockerDaPropriedade(v uint32) *string {
	var s string
	switch v {
	case 1, 6:
		s = BitLockerLigado
	case 2:
		s = BitLockerDesligado
	case 5:
		s = BitLockerSuspenso
	default:
		return nil
	}
	return &s
}

// JuntarSaude joins the collector's half and the executor's half. nil when there is nothing at all.
func JuntarSaude(coletor *Saude, exec *SaudePrivilegiada) *Saude {
	if coletor == nil && exec == nil {
		return nil
	}
	s := Saude{}
	if coletor != nil {
		s = *coletor
	}
	if exec != nil {
		s.Discos = exec.Discos
		s.Bateria = exec.Bateria
		s.Falhas = exec.Falhas
		s.Backup = exec.Backup
		if exec.UltimaAtualizacao != nil || exec.BitLocker != nil {
			w := WindowsSaude{}
			if s.Windows != nil {
				w = *s.Windows
			}
			w.UltimaAtualizacao = exec.UltimaAtualizacao
			w.BitLocker = exec.BitLocker
			s.Windows = &w
		}
	}
	return &s
}

// Normalizar keeps only what the server accepts: out-of-range numbers and unknown states become nil.
func (sp *SaudePrivilegiada) Normalizar() {
	sp.Discos = normalizarDiscos(sp.Discos)
	if sp.Bateria != nil && (sp.Bateria.CapacidadeProjeto == 0 || sp.Bateria.CapacidadeProjeto > 10_000_000 || sp.Bateria.CapacidadeAtual > 10_000_000) {
		sp.Bateria = nil
	}
	sp.Falhas = normalizarFalhas(sp.Falhas)
	sp.UltimaAtualizacao = dataSaude(sp.UltimaAtualizacao)
	sp.BitLocker = daLista(sp.BitLocker, BitLockerLigado, BitLockerDesligado, BitLockerSuspenso)
	sp.Backup = normalizarBackup(sp.Backup)
}

func (s *Saude) normalizar() {
	s.Discos = normalizarDiscos(s.Discos)
	s.Falhas = normalizarFalhas(s.Falhas)
	s.Backup = normalizarBackup(s.Backup)
	if s.Windows != nil {
		s.Windows.UltimaAtualizacao = dataSaude(s.Windows.UltimaAtualizacao)
		s.Windows.BitLocker = daLista(s.Windows.BitLocker, BitLockerLigado, BitLockerDesligado, BitLockerSuspenso)
	}
	if s.Uso != nil {
		s.Uso.DiasLigado = faixa(s.Uso.DiasLigado, 0, 100_000)
		s.Uso.MemoriaUsoPercent = faixa(s.Uso.MemoriaUsoPercent, 0, 100)
		nomes := []string{}
		visto := map[string]bool{}
		for _, n := range s.Uso.Inicializacao {
			n = limpar(n, maxNomeSaude)
			if n == "" || visto[n] {
				continue
			}
			visto[n] = true
			nomes = append(nomes, n)
		}
		sort.Strings(nomes)
		if len(nomes) > maxInicializacao {
			nomes = nomes[:maxInicializacao]
		}
		s.Uso.Inicializacao = nomes
	}
}

func normalizarDiscos(ds []DiscoSaude) []DiscoSaude {
	var r []DiscoSaude
	for _, d := range ds {
		d.Nome = limpar(d.Nome, maxNomeSaude)
		if d.Nome == "" {
			continue
		}
		d.TemperaturaC = faixa(d.TemperaturaC, -40, 150)
		d.DesgastePercent = faixa(d.DesgastePercent, 0, 255)
		if d.HorasLigado != nil && (*d.HorasLigado < 0 || *d.HorasLigado > 2_000_000) {
			d.HorasLigado = nil
		}
		r = append(r, d)
	}
	if len(r) > maxDiscosSaude {
		r = r[:maxDiscosSaude]
	}
	return r
}

// normalizarBackup keeps a date only when it reads as an instant (UTC, RFC 3339); the group itself stays (empty = never made a backup).
func normalizarBackup(b *BackupWindows) *BackupWindows {
	if b == nil {
		return nil
	}
	c := *b
	if c.UltimoSucessoEm != nil {
		if t, err := time.Parse(time.RFC3339, *c.UltimoSucessoEm); err != nil {
			c.UltimoSucessoEm = nil
		} else {
			d := t.UTC().Format(time.RFC3339)
			c.UltimoSucessoEm = &d
		}
	}
	return &c
}

func normalizarFalhas(f *Falhas) *Falhas {
	if f == nil {
		return nil
	}
	c := *f
	for _, p := range []*int{&c.TelasAzuis, &c.DesligamentosInesperados, &c.ErrosDisco, &c.Travamentos} {
		if *p < 0 {
			*p = 0
		}
		if *p > maxContagemFalhas {
			*p = maxContagemFalhas
		}
	}
	return &c
}

func faixa(p *int, min, max int) *int {
	if p == nil || *p < min || *p > max {
		return nil
	}
	return p
}

func dataSaude(p *string) *string {
	if p == nil {
		return nil
	}
	if _, err := time.Parse("2006-01-02", *p); err != nil {
		return nil
	}
	return p
}

// semVariacao is the health without what changes all the time (days on, memory in use, disk temperature and hours), for Estavel.
func (s *Saude) semVariacao() *Saude {
	if s == nil {
		return nil
	}
	c := *s
	if c.Uso != nil {
		u := *c.Uso
		u.DiasLigado, u.MemoriaUsoPercent = nil, nil
		c.Uso = &u
	}
	if c.Discos != nil {
		ds := make([]DiscoSaude, len(c.Discos))
		copy(ds, c.Discos)
		for i := range ds {
			ds[i].TemperaturaC, ds[i].HorasLigado = nil, nil
		}
		c.Discos = ds
	}
	return &c
}
