// Package inventario is the shape of what the agent sends (docs/agente-contrato.md, D4 of
// docs/etapa-5.md) and the pure rules around it: the fixed list of fields, the limits the server
// enforces, the comparison that decides whether something changed, and the small parsers (the
// AnyDesk line, the Windows name, a MAC, an IPv4). It talks to no system: the collector that reads
// the machine is internal/coleta_windows, the only package that touches the registry and the
// Windows APIs for this.
//
// The field list only grows with a new approval from David. A test reads the struct tags and fails
// if a key appears that is not on the approved list.
package inventario

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// Inventario is the body of "dados" in POST /api/agente/inventario. Every group is mandatory, and
// every object is strict on the server.
type Inventario struct {
	Agente   Agente    `json:"agente"`
	Maquina  Maquina   `json:"maquina"`
	Sistema  Sistema   `json:"sistema"`
	Hardware Hardware  `json:"hardware"`
	Rede     Rede      `json:"rede"`
	Software []Program `json:"software"`
	Servicos []Servico `json:"servicos"`
	AnyDesk  AnyDesk   `json:"anydesk"`
	// Saude is optional (2026-11-05): nil = not sent, and a server without the group never sees it.
	Saude *Saude `json:"saude,omitempty"`
}

// Agente: the agent's version and the time since the service started. SegundosAtivo is a field of the
// schema but NEVER takes part in the comparison.
type Agente struct {
	Versao        string `json:"versao"`
	SegundosAtivo int64  `json:"segundosAtivo"`
}

// Maquina: the host name, the maker and the model, and the serial number of the equipment (SMBIOS).
type Maquina struct {
	Nome        string  `json:"nome"`
	Fabricante  *string `json:"fabricante"`
	Modelo      *string `json:"modelo"`
	NumeroSerie *string `json:"numeroSerie"`
	// TipoEquipamento: desktop, notebook or outro, from the chassis type the firmware reports (agent 0.15.0).
	TipoEquipamento *string `json:"tipoEquipamento"`
}

// Sistema: name, version, build and architecture. (The date of the last update was taken out of the
// contract by David on 2026-10-23.)
type Sistema struct {
	Nome        string  `json:"nome"`
	Versao      *string `json:"versao"`
	Build       *string `json:"build"`
	Arquitetura *string `json:"arquitetura"`
	// InstaladoEm is the day Windows was installed (YYYY-MM-DD), from the registry. Technical data of the machine (2026-10-26).
	InstaladoEm *string `json:"instaladoEm"`
	// Antivirus: the state the Windows Security Center reports and the products recognised by name.
	Antivirus Antivirus `json:"antivirus"`
}

// Antivirus: Estado is what the Windows Security Center says (protegido, atencao, nao_monitorado or desconhecido); Produtos are the
// products recognised by name among the installed programs and services (never read from another place).
type Antivirus struct {
	Estado   string   `json:"estado"`
	Produtos []string `json:"produtos"`
}

// Hardware: processor, installed memory and disks.
//
// Added on 2026-10-26 (the David: "tudo que é técnico do PC"): logical processors and clock, the memory modules, the video
// adapters, the board and the BIOS. They are siblings of `processador` ON PURPOSE: the server puts the whole `processador`
// object in its "hardware changed" summary, and a new key inside it would raise a false hardware change on every machine.
type Hardware struct {
	Processador Processador `json:"processador"`
	Memoria     *int64      `json:"memoriaTotalBytes"`
	Discos      []Disco     `json:"discos"`
	// Threads: logical processors. FrequenciaMhz: the nominal clock of the processor.
	Threads        *int            `json:"threads"`
	FrequenciaMhz  *int            `json:"frequenciaMhz"`
	MemoriaModulos []ModuloMemoria `json:"memoriaModulos"`
	GPUs           []GPU           `json:"gpus"`
	PlacaMae       PlacaMae        `json:"placaMae"`
	BIOS           BIOS            `json:"bios"`
	// Monitores: the active monitors, the main one flagged (agent 0.15.0). Always a list, never null.
	Monitores []Monitor `json:"monitores"`
	// MemoriaArranjo and ProcessadorSocket (agent 0.24.0, 2026-11-15): the memory slots (how many, how many free, soldered or not, the
	// maximum) and the socket label of the processor. Siblings of `Processador` on purpose (a new key inside it would raise a false
	// "hardware changed" on every machine). Absent when the firmware does not say.
	MemoriaArranjo    *ArranjoMemoria `json:"memoriaArranjo,omitempty"`
	ProcessadorSocket *string         `json:"processadorSocket,omitempty"`
}

// Monitor: what the monitor tells about itself (EDID) and how it is set. The serial number of a monitor is never read.
type Monitor struct {
	Fabricante *string  `json:"fabricante"`
	Modelo     *string  `json:"modelo"`
	Polegadas  *float64 `json:"polegadas"`
	LarguraPx  *int     `json:"larguraPx"`
	AlturaPx   *int     `json:"alturaPx"`
	Hz         *int     `json:"hz"`
	Principal  bool     `json:"principal"`
	// CodigoProduto is the product code of the EDID (4 hexadecimal digits, a model identifier and NEVER the serial number), and Entrada
	// says whether the monitor takes a digital or an analog (VGA) signal. Agent 0.24.0.
	CodigoProduto *string `json:"codigoProduto,omitempty"`
	Entrada       *string `json:"entrada,omitempty"`
}

// ModuloMemoria: one memory stick (capacity, DDR generation, speed, maker and part number; never the serial number).
type ModuloMemoria struct {
	CapacidadeBytes int64   `json:"capacidadeBytes"`
	Tipo            *string `json:"tipo"`
	VelocidadeMhz   *int    `json:"velocidadeMhz"`
	Fabricante      *string `json:"fabricante"`
	PartNumber      *string `json:"partNumber"`
}

// GPU: a video adapter as the driver names it, its dedicated memory when the driver says it, and the driver version.
type GPU struct {
	Modelo       string  `json:"modelo"`
	MemoriaBytes *int64  `json:"memoriaBytes"`
	Driver       *string `json:"driver"`
	// DataDoDriver is the date of the driver, AAAA-MM-DD (agent 0.24.0): an old driver is a common cause of a screen that glitches.
	DataDoDriver *string `json:"dataDoDriver,omitempty"`
}

// PlacaMae: maker and product of the motherboard.
type PlacaMae struct {
	Fabricante *string `json:"fabricante"`
	Modelo     *string `json:"modelo"`
}

// BIOS: maker, version and date (as the firmware writes it).
type BIOS struct {
	Fabricante *string `json:"fabricante"`
	Versao     *string `json:"versao"`
	Data       *string `json:"data"`
}

// Processador: the model name and the number of cores.
type Processador struct {
	Modelo  *string `json:"modelo"`
	Nucleos *int    `json:"nucleos"`
}

// Disco: letter, type, size, free space (a field of the schema, ignored in the comparison) and serial.
type Disco struct {
	Nome        string  `json:"nome"`
	Tipo        string  `json:"tipo"`
	Tamanho     int64   `json:"tamanhoBytes"`
	Livre       *int64  `json:"livreBytes"`
	NumeroSerie *string `json:"numeroSerie"`
}

// Rede: the MAC of the main interface only, and the internal IPv4 of the active adapters (the main
// interface's first).
type Rede struct {
	MacPrincipal *string  `json:"macPrincipal"`
	IPv4         []string `json:"ipv4"`
	// Conexao: wifi, cabo or outro, the kind of the adapter of the main interface (never the name of a Wi-Fi network). Agent 0.15.0.
	Conexao *string `json:"conexao"`
}

// Program: name, version and publisher of an installed program. No path, no date.
type Program struct {
	Nome   string  `json:"nome"`
	Versao *string `json:"versao"`
	Editor *string `json:"editor"`
}

// Servico: name and state only (no display name, no start type, no path, no command line).
type Servico struct {
	Nome   string `json:"nome"`
	Estado string `json:"estado"` // rodando | parado
}

// AnyDesk: the ID only (8 to 12 digits). Never a password.
type AnyDesk struct {
	ID *string `json:"id"`
}

// Limits of the server's schema (packages/shared/src/agente.ts). The agent cuts to them so that an
// odd machine (a very long name, thousands of programs) never makes the whole inventory a 400.
const (
	maxNomeMaquina   = 255
	maxCurto         = 120
	maxVersaoCurta   = 60
	maxArquitetura   = 30
	maxProcessador   = 160
	maxDiscos        = 64
	maxNomeDisco     = 64
	maxIPv4          = 8
	maxSoftware      = 3000
	maxNomeSoftware  = 255
	maxVersaoSoft    = 100
	maxEditor        = 200
	maxServicos      = 1500
	maxNomeServico   = 256
	maxSistemaNome   = 120
	maxVersaoAgente  = 40
	maxNucleos       = 1024
	maxThreads       = 4096
	maxMhz           = 20000
	maxModulos       = 32
	maxGPUs          = 8
	maxMonitores     = 8
	maxFabricanteMon = 60
	maxModeloMonitor = 80
	maxModeloGPU     = 160
	maxProdutosAV    = 8
	maxNomeProdutoAV = 80
	maxBytes         = int64(1) << 50
	minDigitosAnydes = 8
	maxDigitosAnydes = 12
)

// dataValida is the shape of a day: the server accepts nothing else.
var dataValida = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// The states of the antivirus, as the Windows Security Center reports them.
const (
	EstadoAVProtegido     = "protegido"
	EstadoAVAtencao       = "atencao"
	EstadoAVNaoMonitorado = "nao_monitorado"
	EstadoAVDesconhecido  = "desconhecido"
)

// Texto cleans a text read from the machine: control characters become spaces, the ends are trimmed
// and it is cut to `max` characters. An empty result is nil (the server wants null, not "").
func Texto(s string, max int) *string {
	t := limpar(s, max)
	if t == "" {
		return nil
	}
	return &t
}

func limpar(s string, max int) string {
	if !utf8.ValidString(s) {
		s = strings.ToValidUTF8(s, "")
	}
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, s)
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) > max {
		r := []rune(s)
		s = strings.TrimSpace(string(r[:max]))
	}
	return s
}

// Normalizar puts the inventory inside the contract: cleaned and cut texts, empty text as null,
// entries with no name dropped, lists capped and sorted (so that the same machine always gives the
// same bytes), the MAC in capitals, the IPv4 list free of repeats (the order is kept: the main
// interface's address comes first). It never invents a value.
func (inv *Inventario) Normalizar() {
	inv.Agente.Versao = limpar(inv.Agente.Versao, maxVersaoAgente)
	if inv.Agente.SegundosAtivo < 0 {
		inv.Agente.SegundosAtivo = 0
	}

	inv.Maquina.Nome = limpar(inv.Maquina.Nome, maxNomeMaquina)
	inv.Maquina.Fabricante = refTexto(inv.Maquina.Fabricante, maxCurto)
	inv.Maquina.Modelo = refTexto(inv.Maquina.Modelo, maxCurto)
	inv.Maquina.NumeroSerie = refSerie(inv.Maquina.NumeroSerie)
	inv.Maquina.TipoEquipamento = daLista(inv.Maquina.TipoEquipamento, "desktop", "notebook", "outro")

	inv.Sistema.Nome = limpar(inv.Sistema.Nome, maxSistemaNome)
	inv.Sistema.Versao = refTexto(inv.Sistema.Versao, maxVersaoCurta)
	inv.Sistema.Build = refTexto(inv.Sistema.Build, maxVersaoCurta)
	inv.Sistema.Arquitetura = refTexto(inv.Sistema.Arquitetura, maxArquitetura)
	if d := inv.Sistema.InstaladoEm; d != nil && !dataValida.MatchString(*d) {
		inv.Sistema.InstaladoEm = nil
	}
	switch inv.Sistema.Antivirus.Estado {
	case EstadoAVProtegido, EstadoAVAtencao, EstadoAVNaoMonitorado:
	default:
		inv.Sistema.Antivirus.Estado = EstadoAVDesconhecido
	}
	produtosAV := []string{}
	vistoAV := map[string]bool{}
	for _, p := range inv.Sistema.Antivirus.Produtos {
		p = limpar(p, maxNomeProdutoAV)
		if p == "" || vistoAV[p] {
			continue
		}
		vistoAV[p] = true
		produtosAV = append(produtosAV, p)
		if len(produtosAV) == maxProdutosAV {
			break
		}
	}
	sort.Strings(produtosAV)
	inv.Sistema.Antivirus.Produtos = produtosAV

	inv.Hardware.Processador.Modelo = refTexto(inv.Hardware.Processador.Modelo, maxProcessador)
	if n := inv.Hardware.Processador.Nucleos; n != nil && (*n < 1 || *n > maxNucleos) {
		inv.Hardware.Processador.Nucleos = nil
	}
	if m := inv.Hardware.Memoria; m != nil && (*m < 0 || *m > maxBytes) {
		inv.Hardware.Memoria = nil
	}
	var discos []Disco
	for _, d := range inv.Hardware.Discos {
		d.Nome = limpar(d.Nome, maxNomeDisco)
		if d.Nome == "" || d.Tamanho < 0 || d.Tamanho > maxBytes {
			continue
		}
		if d.Tipo != "ssd" && d.Tipo != "hdd" {
			d.Tipo = "outro"
		}
		if d.Livre != nil && (*d.Livre < 0 || *d.Livre > maxBytes) {
			d.Livre = nil
		}
		d.NumeroSerie = refSerie(d.NumeroSerie)
		discos = append(discos, d)
	}
	sort.Slice(discos, func(i, j int) bool { return discos[i].Nome < discos[j].Nome })
	if len(discos) > maxDiscos {
		discos = discos[:maxDiscos]
	}
	inv.Hardware.Discos = discos

	if n := inv.Hardware.Threads; n != nil && (*n < 1 || *n > maxThreads) {
		inv.Hardware.Threads = nil
	}
	if n := inv.Hardware.FrequenciaMhz; n != nil && (*n < 1 || *n > maxMhz) {
		inv.Hardware.FrequenciaMhz = nil
	}
	modulos := []ModuloMemoria{}
	for _, m := range inv.Hardware.MemoriaModulos {
		if m.CapacidadeBytes <= 0 || m.CapacidadeBytes > maxBytes {
			continue
		}
		m.Tipo = refTexto(m.Tipo, 20)
		if v := m.VelocidadeMhz; v != nil && (*v < 1 || *v > maxMhz) {
			m.VelocidadeMhz = nil
		}
		m.Fabricante = refTexto(m.Fabricante, 60)
		m.PartNumber = refTexto(m.PartNumber, 60)
		modulos = append(modulos, m)
		if len(modulos) == maxModulos {
			break
		}
	}
	inv.Hardware.MemoriaModulos = modulos
	gpus := []GPU{}
	for _, g := range inv.Hardware.GPUs {
		g.Modelo = limpar(g.Modelo, maxModeloGPU)
		if g.Modelo == "" {
			continue
		}
		if m := g.MemoriaBytes; m != nil && (*m <= 0 || *m > maxBytes) {
			g.MemoriaBytes = nil
		}
		g.Driver = refTexto(g.Driver, maxVersaoCurta)
		g.DataDoDriver = dataPlausivel(g.DataDoDriver)
		gpus = append(gpus, g)
		if len(gpus) == maxGPUs {
			break
		}
	}
	inv.Hardware.GPUs = gpus
	inv.Hardware.Monitores = monitoresNormalizados(inv.Hardware.Monitores)
	inv.Hardware.MemoriaArranjo = arranjoNormalizado(inv.Hardware.MemoriaArranjo)
	inv.Hardware.ProcessadorSocket = refTexto(inv.Hardware.ProcessadorSocket, 30)
	inv.Hardware.PlacaMae.Fabricante = refTexto(inv.Hardware.PlacaMae.Fabricante, maxCurto)
	inv.Hardware.PlacaMae.Modelo = refTexto(inv.Hardware.PlacaMae.Modelo, maxCurto)
	inv.Hardware.BIOS.Fabricante = refTexto(inv.Hardware.BIOS.Fabricante, maxCurto)
	inv.Hardware.BIOS.Versao = refTexto(inv.Hardware.BIOS.Versao, maxCurto)
	inv.Hardware.BIOS.Data = refTexto(inv.Hardware.BIOS.Data, 30)

	inv.Rede.Conexao = daLista(inv.Rede.Conexao, "wifi", "cabo", "outro")

	if inv.Rede.MacPrincipal != nil {
		mac := strings.ToUpper(strings.TrimSpace(*inv.Rede.MacPrincipal))
		if MACValido(mac) {
			inv.Rede.MacPrincipal = &mac
		} else {
			inv.Rede.MacPrincipal = nil
		}
	}
	var ips []string
	visto := map[string]bool{}
	for _, ip := range inv.Rede.IPv4 {
		ip = strings.TrimSpace(ip)
		if !IPv4Valido(ip) || visto[ip] {
			continue
		}
		visto[ip] = true
		ips = append(ips, ip)
		if len(ips) == maxIPv4 {
			break
		}
	}
	inv.Rede.IPv4 = ips

	var progs []Program
	vistos := map[string]bool{}
	for _, p := range inv.Software {
		p.Nome = limpar(p.Nome, maxNomeSoftware)
		if p.Nome == "" {
			continue
		}
		p.Versao = refTexto(p.Versao, maxVersaoSoft)
		p.Editor = refTexto(p.Editor, maxEditor)
		chave := p.Nome + "\x00" + valor(p.Versao) + "\x00" + valor(p.Editor)
		if vistos[chave] {
			continue
		}
		vistos[chave] = true
		progs = append(progs, p)
	}
	sort.Slice(progs, func(i, j int) bool {
		a, b := progs[i], progs[j]
		if a.Nome != b.Nome {
			return a.Nome < b.Nome
		}
		if valor(a.Versao) != valor(b.Versao) {
			return valor(a.Versao) < valor(b.Versao)
		}
		return valor(a.Editor) < valor(b.Editor)
	})
	if len(progs) > maxSoftware {
		progs = progs[:maxSoftware]
	}
	inv.Software = progs

	var servs []Servico
	vistoS := map[string]bool{}
	for _, s := range inv.Servicos {
		s.Nome = limpar(s.Nome, maxNomeServico)
		if s.Nome == "" || vistoS[s.Nome] {
			continue
		}
		vistoS[s.Nome] = true
		if s.Estado != "rodando" {
			s.Estado = "parado"
		}
		servs = append(servs, s)
	}
	sort.Slice(servs, func(i, j int) bool { return servs[i].Nome < servs[j].Nome })
	if len(servs) > maxServicos {
		servs = servs[:maxServicos]
	}
	inv.Servicos = servs

	if id := inv.AnyDesk.ID; id != nil && !AnyDeskValido(*id) {
		inv.AnyDesk.ID = nil
	}

	if inv.Saude != nil {
		inv.Saude.normalizar()
	}
}

// daLista keeps the value only when it is one of the allowed ones (the server refuses the whole inventory for a value outside the list).
func daLista(p *string, permitidos ...string) *string {
	if p == nil {
		return nil
	}
	for _, v := range permitidos {
		if *p == v {
			return p
		}
	}
	return nil
}

// monitoresNormalizados cleans the texts, turns values outside the limits into null (never an error), keeps at most maxMonitores and
// at most ONE flagged as the main one (the first). The result is never nil: the contract takes an empty list, not null.
func monitoresNormalizados(entrada []Monitor) []Monitor {
	saida := []Monitor{}
	principalVisto := false
	for _, m := range entrada {
		m.Fabricante = refTexto(m.Fabricante, maxFabricanteMon)
		m.Modelo = refTexto(m.Modelo, maxModeloMonitor)
		if p := m.Polegadas; p != nil {
			v := math.Round(*p*10) / 10
			if math.IsNaN(v) || v < 0.1 || v > 200 {
				m.Polegadas = nil
			} else {
				m.Polegadas = &v
			}
		}
		m.LarguraPx = dentro(m.LarguraPx, 1, 20000)
		m.AlturaPx = dentro(m.AlturaPx, 1, 20000)
		m.Hz = dentro(m.Hz, 1, 1000)
		m.CodigoProduto = codigoDeProdutoValido(m.CodigoProduto)
		if m.Entrada != nil && *m.Entrada != "digital" && *m.Entrada != "analogica" {
			m.Entrada = nil
		}
		if m.Principal {
			m.Principal = !principalVisto
			principalVisto = true
		}
		saida = append(saida, m)
		if len(saida) == maxMonitores {
			break
		}
	}
	return saida
}

// dentro keeps an integer only when it is inside [min, max].
func dentro(p *int, min, max int) *int {
	if p == nil || *p < min || *p > max {
		return nil
	}
	return p
}

func refTexto(p *string, max int) *string {
	if p == nil {
		return nil
	}
	return Texto(*p, max)
}

func refSerie(p *string) *string {
	if p == nil {
		return nil
	}
	t := Texto(*p, maxCurto)
	if t == nil || !SerieValida(*t) {
		return nil
	}
	return t
}

func valor(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// Marshal returns the JSON the server receives. The inventory is normalized first.
func (inv Inventario) Marshal() ([]byte, error) {
	inv.Normalizar()
	return json.Marshal(inv)
}

// Estavel is the fingerprint of the part of the inventory that counts as "changed": the same
// stable parts the server compares. It ignores the time since the service started (segundosAtivo)
// and the free space of the disks (livreBytes), which change all the time and never make a new
// version. It does not look at the order of the lists (they are sorted by Normalizar) but it does
// keep the order of the IPv4 addresses, because the first one is the main interface's.
func (inv Inventario) Estavel() string {
	inv.Normalizar()
	inv.Agente.SegundosAtivo = 0
	discos := make([]Disco, len(inv.Hardware.Discos))
	copy(discos, inv.Hardware.Discos)
	for i := range discos {
		discos[i].Livre = nil
	}
	inv.Hardware.Discos = discos
	inv.Saude = inv.Saude.semVariacao()
	bruto, err := json.Marshal(inv)
	if err != nil {
		return ""
	}
	soma := sha256.Sum256(bruto)
	return hex.EncodeToString(soma[:])
}

// Verificacao is the cheap look the agent takes every 5 minutes: the three things that, when they
// change, make a full collection go out at once (David, 2026-10-23: the IP and the AnyDesk ID; the current user was
// taken out on 2026-10-24, because the service account is not allowed to read the sessions).
type Verificacao struct {
	AnyDesk *string
	IPv4    []string
}

// Mudou says whether the cheap look differs from the last one that was sent. The order of the IPv4
// list matters (the first is the main interface).
func (v Verificacao) Mudou(antes Verificacao) bool {
	if valor(v.AnyDesk) != valor(antes.AnyDesk) {
		return true
	}
	if len(v.IPv4) != len(antes.IPv4) {
		return true
	}
	for i := range v.IPv4 {
		if v.IPv4[i] != antes.IPv4[i] {
			return true
		}
	}
	return false
}

// DaVerificacao extracts the cheap look from a full inventory.
func (inv Inventario) DaVerificacao() Verificacao {
	return Verificacao{AnyDesk: inv.AnyDesk.ID, IPv4: inv.Rede.IPv4}
}

// Coletor reads the machine. The Windows one is internal/coleta_windows; the tests use a fake.
type Coletor interface {
	// Coletar reads everything on the approved list. A part that cannot be read is left null/empty and
	// its code is returned in the second value (for the local log); it never aborts the whole inventory.
	Coletar() (Inventario, []string)
	// Verificar is the cheap look: current user, AnyDesk ID and IPv4 addresses.
	Verificar() Verificacao
}

// arranjoNormalizado keeps the memory array only when it makes sense (1 to 64 slots; the free ones are at most the slots; a maximum above any
// board is dropped).
func arranjoNormalizado(a *ArranjoMemoria) *ArranjoMemoria {
	if a == nil || a.Slots < 1 || a.Slots > 64 {
		return nil
	}
	c := *a
	if c.Livres < 0 {
		c.Livres = 0
	}
	if c.Livres > c.Slots {
		c.Livres = c.Slots
	}
	if c.MaximoBytes != nil && (*c.MaximoBytes <= 0 || *c.MaximoBytes > 1<<45) {
		c.MaximoBytes = nil
	}
	return &c
}

// codigoDeProdutoValido keeps a code of exactly four hexadecimal digits (upper case) and drops anything else, including 0000.
func codigoDeProdutoValido(p *string) *string {
	if p == nil {
		return nil
	}
	t := strings.ToUpper(strings.TrimSpace(*p))
	if len(t) != 4 || t == "0000" {
		return nil
	}
	for _, r := range t {
		if (r < '0' || r > '9') && (r < 'A' || r > 'F') {
			return nil
		}
	}
	return &t
}

// dataPlausivel keeps a date AAAA-MM-DD between 1995 and today plus a year; anything else is nil.
func dataPlausivel(p *string) *string {
	if p == nil {
		return nil
	}
	t, err := time.Parse("2006-01-02", *p)
	if err != nil || t.Year() < 1995 || t.After(time.Now().AddDate(1, 0, 0)) {
		return nil
	}
	return p
}

// DataDoDriver turns the date the registry keeps for a driver ("11-19-2024", month-day-year) into AAAA-MM-DD; nil when it is not a plausible date.
func DataDoDriver(texto string) *string {
	t := strings.TrimSpace(texto)
	for _, formato := range []string{"1-2-2006", "2006-01-02"} {
		if d, err := time.Parse(formato, t); err == nil {
			s := d.Format("2006-01-02")
			return dataPlausivel(&s)
		}
	}
	return nil
}
