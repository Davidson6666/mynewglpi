package inventario

import (
	"encoding/json"
	"reflect"
	"sort"
	"strings"
	"testing"
)

// The approved list of keys (D4 of docs/etapa-5.md, with the changes of 2026-10-23: the date of the
// last update is out; IP, host name, architecture, cores and disk serials stay; free space and time
// active stay as fields of the schema and are ignored in the comparison). A key that is not here
// makes the tests fail: the list only grows with a new approval from David.
var camposAprovados = []string{
	"agente.versao", "agente.segundosAtivo",
	"maquina.nome", "maquina.fabricante", "maquina.modelo", "maquina.numeroSerie",
	"sistema.nome", "sistema.versao", "sistema.build", "sistema.arquitetura",
	"hardware.processador.modelo", "hardware.processador.nucleos", "hardware.memoriaTotalBytes",
	"hardware.discos[].nome", "hardware.discos[].tipo", "hardware.discos[].tamanhoBytes",
	"hardware.discos[].livreBytes", "hardware.discos[].numeroSerie",
	"rede.macPrincipal", "rede.ipv4",
	"software[].nome", "software[].versao", "software[].editor",
	"servicos[].nome", "servicos[].estado",
	"anydesk.id",
	// Added on 2026-10-26, approved by the David ("tudo que é técnico do PC"): GPU, antivirus and the rest of the hardware data.
	"hardware.threads", "hardware.frequenciaMhz",
	"hardware.memoriaModulos[].capacidadeBytes", "hardware.memoriaModulos[].tipo", "hardware.memoriaModulos[].velocidadeMhz",
	"hardware.memoriaModulos[].fabricante", "hardware.memoriaModulos[].partNumber",
	"hardware.gpus[].modelo", "hardware.gpus[].memoriaBytes", "hardware.gpus[].driver",
	"hardware.placaMae.fabricante", "hardware.placaMae.modelo",
	"hardware.bios.fabricante", "hardware.bios.versao", "hardware.bios.data",
	"sistema.instaladoEm", "sistema.antivirus.estado", "sistema.antivirus.produtos",
	// Added on 2026-10-30, approved by the David (design of the extended inventory): equipment type, monitors and kind of connection.
	"maquina.tipoEquipamento", "rede.conexao",
	"hardware.monitores[].fabricante", "hardware.monitores[].modelo", "hardware.monitores[].polegadas",
	"hardware.monitores[].larguraPx", "hardware.monitores[].alturaPx", "hardware.monitores[].hz", "hardware.monitores[].principal",
	// Added on 2026-11-05, approved by the David (design of machine health): flags and counts only, never a log text or a path;
	// the startup list carries names, never command lines.
	"saude.discos[].nome", "saude.discos[].falhaPrevista", "saude.discos[].temperaturaC", "saude.discos[].horasLigado",
	"saude.discos[].desgastePercent",
	"saude.bateria.capacidadeProjetoMWh", "saude.bateria.capacidadeAtualMWh", "saude.bateria.ciclos",
	"saude.falhas30d.telasAzuis", "saude.falhas30d.desligamentosInesperados", "saude.falhas30d.errosDisco",
	"saude.falhas30d.travamentos",
	"saude.windows.ultimaAtualizacao", "saude.windows.reinicioPendente", "saude.windows.ativado", "saude.windows.firewallLigado",
	"saude.windows.bitlocker",
	// Added on 2026-11-15, approved by the David ("aprovo tudo", the machine report): the memory slots and the socket label (agent 0.24.0), the
	// product code and the input of a monitor (never its serial) and the date of the video driver.
	"hardware.memoriaArranjo.slots", "hardware.memoriaArranjo.livres", "hardware.memoriaArranjo.soldada", "hardware.memoriaArranjo.maximoBytes",
	"hardware.processadorSocket", "hardware.monitores[].codigoProduto", "hardware.monitores[].entrada", "hardware.gpus[].dataDoDriver",
	// Added on 2026-11-14, approved by the David ("fase 2 do backup", design docs/superpowers/specs/2026-11-14-status-de-backup-design.md):
	// the moment of the last successful Windows backup and whether the newest backup event is a failure; never an event text or a path.
	"saude.backup.ultimoSucessoEm", "saude.backup.ultimoFalhou",
	"saude.win11.tpm2", "saude.win11.secureBoot", "saude.win11.uefi",
	"saude.uso.diasLigado", "saude.uso.memoriaUsoPercent", "saude.uso.inicializacao",
}

// caminhosDosTipos walks the struct types and returns every JSON path they can produce.
func caminhosDosTipos(t reflect.Type, prefixo string, saida *[]string) {
	switch t.Kind() {
	case reflect.Ptr:
		caminhosDosTipos(t.Elem(), prefixo, saida)
	case reflect.Slice:
		if t.Elem().Kind() == reflect.Struct {
			caminhosDosTipos(t.Elem(), prefixo+"[]", saida)
		} else {
			caminhosDosTipos(t.Elem(), prefixo, saida) // a list of plain values is one key
		}
	case reflect.Struct:
		for i := 0; i < t.NumField(); i++ {
			nome, _, _ := strings.Cut(t.Field(i).Tag.Get("json"), ",")
			if nome == "" || nome == "-" {
				*saida = append(*saida, prefixo+".<campo-sem-nome-json:"+t.Field(i).Name+">")
				continue
			}
			caminho := nome
			if prefixo != "" {
				caminho = prefixo + "." + nome
			}
			caminhosDosTipos(t.Field(i).Type, caminho, saida)
		}
	default:
		*saida = append(*saida, prefixo)
	}
}

func TestOEnvioTemSoOsCamposDaListaAprovada(t *testing.T) {
	var achados []string
	caminhosDosTipos(reflect.TypeOf(Inventario{}), "", &achados)
	sort.Strings(achados)
	quer := append([]string(nil), camposAprovados...)
	sort.Strings(quer)
	if !reflect.DeepEqual(achados, quer) {
		t.Fatalf("os campos do envio mudaram.\nno código: %v\naprovados: %v\n(campo novo precisa de aprovação do David)", achados, quer)
	}
}

// Same check on the bytes that really go out: a fully populated inventory, marshalled, walked key by key.
func completo() Inventario {
	s := func(v string) *string { return &v }
	n := 6
	threads := 12
	mhz := 2712
	mem := int64(16) << 30
	livre := int64(200_000_000_000)
	pol, larg, alt, hz := 24.0, 1920, 1080, 60
	soldada, maximo := false, int64(64)<<30
	return Inventario{
		Agente:  Agente{Versao: "0.3.0", SegundosAtivo: 120},
		Maquina: Maquina{Nome: "PC-FINANCEIRO", Fabricante: s("Dell Inc."), Modelo: s("OptiPlex 7090"), NumeroSerie: s("ABC123"), TipoEquipamento: s("desktop")},
		Sistema: Sistema{Nome: "Windows 11 Pro", Versao: s("23H2"), Build: s("22631.4317"), Arquitetura: s("x64"), InstaladoEm: s("2024-03-05"), Antivirus: Antivirus{Estado: EstadoAVProtegido, Produtos: []string{"Microsoft Defender"}}},
		Hardware: Hardware{
			Processador: Processador{Modelo: s("Intel Core i5-11500"), Nucleos: &n}, Memoria: &mem,
			Discos:            []Disco{{Nome: "C:", Tipo: "ssd", Tamanho: 512_110_190_592, Livre: &livre, NumeroSerie: s("XYZ")}},
			Threads:           &threads,
			FrequenciaMhz:     &mhz,
			MemoriaModulos:    []ModuloMemoria{{CapacidadeBytes: 8 << 30, Tipo: s("DDR4"), VelocidadeMhz: &mhz, Fabricante: s("Samsung"), PartNumber: s("M471A1K43")}},
			GPUs:              []GPU{{Modelo: "Intel(R) UHD Graphics 750", MemoriaBytes: &mem, Driver: s("30.0.101.1340"), DataDoDriver: s("2024-03-05")}},
			PlacaMae:          PlacaMae{Fabricante: s("Dell Inc."), Modelo: s("0K3CM7")},
			BIOS:              BIOS{Fabricante: s("Dell Inc."), Versao: s("1.12.0"), Data: s("07/20/2021")},
			Monitores:         []Monitor{{Fabricante: s("SAM"), Modelo: s("S24F350"), Polegadas: &pol, LarguraPx: &larg, AlturaPx: &alt, Hz: &hz, Principal: true, CodigoProduto: s("04AE"), Entrada: s("digital")}},
			MemoriaArranjo:    &ArranjoMemoria{Slots: 2, Livres: 1, Soldada: &soldada, MaximoBytes: &maximo},
			ProcessadorSocket: s("LGA1200"),
		},
		Rede:     Rede{MacPrincipal: s("AA:BB:CC:DD:EE:01"), IPv4: []string{"192.168.1.25", "10.0.0.4"}, Conexao: s("cabo")},
		Software: []Program{{Nome: "Google Chrome", Versao: s("130.0.0.0"), Editor: s("Google LLC")}},
		Servicos: []Servico{{Nome: "Spooler", Estado: "rodando"}},
		AnyDesk:  AnyDesk{ID: s("123456789")},
		Saude:    saudeCompleta(),
	}
}

func saudeCompleta() *Saude {
	sim, nao := true, false
	temp, desg, dias, mem := 38, 4, 2, 41
	horas := int64(1200)
	ciclos := uint32(300)
	data, bit := "2026-10-30", BitLockerLigado
	backupEm := "2026-11-12T22:05:00Z"
	return &Saude{
		Discos:  []DiscoSaude{{Nome: "Disco 0", FalhaPrevista: &nao, TemperaturaC: &temp, HorasLigado: &horas, DesgastePercent: &desg}},
		Bateria: &Bateria{CapacidadeProjeto: 50000, CapacidadeAtual: 45000, Ciclos: &ciclos},
		Falhas:  &Falhas{TelasAzuis: 1, DesligamentosInesperados: 1, ErrosDisco: 1, Travamentos: 1},
		Windows: &WindowsSaude{UltimaAtualizacao: &data, ReinicioPendente: &nao, Ativado: &sim, FirewallLigado: &sim, BitLocker: &bit},
		Win11:   &Win11{Tpm2: &sim, SecureBoot: &sim, Uefi: &sim},
		Uso:     &Uso{DiasLigado: &dias, MemoriaUsoPercent: &mem, Inicializacao: []string{"OneDrive"}},
		Backup:  &BackupWindows{UltimoSucessoEm: &backupEm, UltimoFalhou: &nao},
	}
}

func chavesDoJSON(v any, prefixo string, saida map[string]bool) {
	switch x := v.(type) {
	case map[string]any:
		for k, f := range x {
			c := k
			if prefixo != "" {
				c = prefixo + "." + k
			}
			if _, folha := f.(map[string]any); !folha {
				if l, ok := f.([]any); ok && len(l) > 0 {
					if _, objeto := l[0].(map[string]any); objeto {
						chavesDoJSON(l[0], c+"[]", saida)
						continue
					}
				}
				saida[c] = true
				continue
			}
			chavesDoJSON(f, c, saida)
		}
	}
}

func TestNenhumaChaveForaDaListaApareceNoEnvio(t *testing.T) {
	bruto, err := completo().Marshal()
	if err != nil {
		t.Fatal(err)
	}
	var generico any
	if err := json.Unmarshal(bruto, &generico); err != nil {
		t.Fatal(err)
	}
	chaves := map[string]bool{}
	chavesDoJSON(generico, "", chaves)
	aprovado := map[string]bool{}
	for _, c := range camposAprovados {
		aprovado[c] = true
	}
	for c := range chaves {
		if !aprovado[c] {
			t.Errorf("a chave %q está no envio e não está na lista aprovada", c)
		}
	}
	for c := range aprovado {
		if !chaves[c] {
			t.Errorf("a chave aprovada %q não saiu no envio completo", c)
		}
	}
	// And in text: nothing that is not data of the list.
	proibidos := []string{"ultimaAtualizacao", "uuid", "caminho", "path", "comando", "senha", "password", "token", "cookie", "historico"}
	baixo := strings.ToLower(string(bruto))
	for _, p := range proibidos {
		if strings.Contains(baixo, p) {
			t.Errorf("o envio contém %q", p)
		}
	}
}

func TestTextoVazioViraNuloEControleViraEspaco(t *testing.T) {
	if Texto("   ", 10) != nil || Texto("\x00\x01", 10) != nil {
		t.Error("texto vazio ou só de controle deveria ser nulo")
	}
	if got := Texto("a\x00b\tc", 10); got == nil || *got != "a b c" {
		t.Errorf("controle não virou espaço: %v", got)
	}
	if got := Texto("abcdef", 3); got == nil || *got != "abc" {
		t.Errorf("não cortou: %v", got)
	}
	if got := Texto("ação-ação", 4); got == nil || *got != "ação" {
		t.Errorf("cortou no meio de um caractere: %v", got)
	}
}

func TestNormalizarPoeOEnvioDentroDoContrato(t *testing.T) {
	inv := completo()
	inv.Maquina.Nome = strings.Repeat("x", 400)
	inv.Maquina.NumeroSerie = func() *string { s := "To Be Filled By O.E.M."; return &s }()
	inv.Rede.MacPrincipal = func() *string { s := "aa:bb:cc:dd:ee:ff"; return &s }()
	inv.Rede.IPv4 = []string{"192.168.1.25", "192.168.1.25", "lixo", "999.1.1.1", "10.0.0.4"}
	inv.AnyDesk.ID = func() *string { s := "12ab"; return &s }()
	inv.Servicos = []Servico{{Nome: "Z", Estado: "starting"}, {Nome: "A", Estado: "rodando"}, {Nome: "A", Estado: "parado"}, {Nome: "  ", Estado: "rodando"}}
	inv.Hardware.Discos[0].Tipo = "nvme"
	for i := 0; i < 3500; i++ {
		inv.Software = append(inv.Software, Program{Nome: "P" + strings.Repeat("a", i%7) + string(rune('A'+i%26)) + strings.Repeat("b", i/26)})
	}
	inv.Normalizar()
	if len(inv.Maquina.Nome) != 255 {
		t.Errorf("nome com %d caracteres", len(inv.Maquina.Nome))
	}
	if inv.Maquina.NumeroSerie != nil {
		t.Error("serial de preenchimento do fabricante deveria sair")
	}
	if inv.Rede.MacPrincipal == nil || *inv.Rede.MacPrincipal != "AA:BB:CC:DD:EE:FF" {
		t.Errorf("MAC: %v", inv.Rede.MacPrincipal)
	}
	if !reflect.DeepEqual(inv.Rede.IPv4, []string{"192.168.1.25", "10.0.0.4"}) {
		t.Errorf("IPv4: %v", inv.Rede.IPv4)
	}
	if inv.AnyDesk.ID != nil {
		t.Error("ID do AnyDesk inválido deveria virar nulo")
	}
	if len(inv.Servicos) != 2 || inv.Servicos[0].Nome != "A" || inv.Servicos[0].Estado != "rodando" || inv.Servicos[1].Estado != "parado" {
		t.Errorf("serviços: %+v", inv.Servicos)
	}
	if inv.Hardware.Discos[0].Tipo != "outro" {
		t.Errorf("tipo de disco: %q", inv.Hardware.Discos[0].Tipo)
	}
	if len(inv.Software) > 3000 {
		t.Errorf("software com %d itens", len(inv.Software))
	}
}

func TestEstavelIgnoraEspacoLivreTempoAtivoEOrdemDasListas(t *testing.T) {
	a := completo()
	b := completo()
	b.Agente.SegundosAtivo = 99999
	nl := int64(1)
	b.Hardware.Discos[0].Livre = &nl
	if a.Estavel() != b.Estavel() {
		t.Error("espaço livre e tempo ativo não podem mudar a versão")
	}
	a.Software = []Program{{Nome: "B"}, {Nome: "A"}}
	b.Software = []Program{{Nome: "A"}, {Nome: "B"}}
	a.Servicos = []Servico{{Nome: "Y", Estado: "parado"}, {Nome: "X", Estado: "rodando"}}
	b.Servicos = []Servico{{Nome: "X", Estado: "rodando"}, {Nome: "Y", Estado: "parado"}}
	if a.Estavel() != b.Estavel() {
		t.Error("a ordem das listas não pode mudar a versão")
	}
}

func TestEstavelMudaComMudancaReal(t *testing.T) {
	base := completo().Estavel()
	cabecas := map[string]func(*Inventario){
		"memória": func(i *Inventario) { m := int64(32) << 30; i.Hardware.Memoria = &m },
		"programa novo": func(i *Inventario) {
			i.Software = append(i.Software, Program{Nome: "Novo"})
		},
		"serviço parou": func(i *Inventario) { i.Servicos[0].Estado = "parado" },
		"anydesk":       func(i *Inventario) { s := "987654321"; i.AnyDesk.ID = &s },
		"ip":            func(i *Inventario) { i.Rede.IPv4 = []string{"192.168.1.99"} },
		"ordem do ip (a interface principal mudou)": func(i *Inventario) { i.Rede.IPv4 = []string{"10.0.0.4", "192.168.1.25"} },
		"tamanho do disco":                          func(i *Inventario) { i.Hardware.Discos[0].Tamanho++ },
		"build":                                     func(i *Inventario) { s := "22631.9999"; i.Sistema.Build = &s },
		"nome da máquina":                           func(i *Inventario) { i.Maquina.Nome = "OUTRO" },
		"versão do agente":                          func(i *Inventario) { i.Agente.Versao = "0.4.0" },
	}
	for nome, muda := range cabecas {
		x := completo()
		muda(&x)
		if x.Estavel() == base {
			t.Errorf("mudança real não mudou a versão: %s", nome)
		}
	}
}

func TestVerificacaoMudou(t *testing.T) {
	s := func(v string) *string { return &v }
	a := Verificacao{AnyDesk: s("123456789"), IPv4: []string{"192.168.1.2"}}
	if a.Mudou(a) {
		t.Error("igual não é mudança")
	}
	for nome, b := range map[string]Verificacao{
		"sem anydesk":  {IPv4: []string{"192.168.1.2"}},
		"anydesk":      {AnyDesk: s("111111111"), IPv4: []string{"192.168.1.2"}},
		"ip":           {AnyDesk: s("123456789"), IPv4: []string{"192.168.1.3"}},
		"mais um ip":   {AnyDesk: s("123456789"), IPv4: []string{"192.168.1.2", "10.0.0.1"}},
		"ordem dos ip": {AnyDesk: s("123456789"), IPv4: []string{}},
	} {
		if !b.Mudou(a) {
			t.Errorf("deveria ter mudado: %s", nome)
		}
	}
	inv := completo()
	if inv.DaVerificacao().Mudou(inv.DaVerificacao()) {
		t.Error("a verificação tirada do mesmo inventário não pode diferir")
	}
}

// ---------- AnyDesk ----------

func TestAnyDeskLeSoAChaveDoID(t *testing.T) {
	conf := strings.Join([]string{
		"ad.telemetry.enabled=false",
		"ad.session.password_hash=SEGREDO-DA-SENHA",
		"  ad.anynet.id = 123456789  ",
		"ad.anynet.pwd_hash=OUTRO-SEGREDO",
	}, "\r\n")
	got := AnyDeskDeConf(strings.NewReader(conf))
	if got == nil || *got != "123456789" {
		t.Fatalf("ID: %v", got)
	}
	for _, ruim := range []string{"", "ad.anynet.id=", "ad.anynet.id=12345", "ad.anynet.id=1234567890123", "ad.anynet.id=12ab5678", "ad.anynet.id.outro=123456789", "# ad.anynet.id=123456789", "x ad.anynet.id=123456789"} {
		if g := AnyDeskDeConf(strings.NewReader(ruim)); g != nil {
			t.Errorf("%q deveria ser 'não encontrado', veio %q", ruim, *g)
		}
	}
}

func TestAnyDeskNaoLePastaGrandeNemLinhaLonga(t *testing.T) {
	longa := "ad.anynet.id=123456789" + strings.Repeat("0", 10000)
	if g := AnyDeskDeConf(strings.NewReader(longa)); g != nil {
		t.Errorf("linha enorme aceita: %q", *g)
	}
	grande := strings.Repeat("a=b\n", 400_000) + "ad.anynet.id=123456789\n"
	if g := AnyDeskDeConf(strings.NewReader(grande)); g != nil {
		t.Errorf("a leitura passou do limite: %q", *g)
	}
}

// ---------- Small parsers ----------

func TestNomeDoWindows(t *testing.T) {
	for _, c := range []struct {
		produto string
		build   int
		quer    string
	}{
		{"Windows 10 Pro", 26300, "Windows 11 Pro"},
		{"Windows 10 Home", 22000, "Windows 11 Home"},
		{"Windows 10 Pro", 19045, "Windows 10 Pro"},
		{"Windows 11 Pro", 26300, "Windows 11 Pro"},
		{"Windows Server 2022 Standard", 20348, "Windows Server 2022 Standard"},
		{"", 0, "Windows"},
	} {
		if got := NomeDoWindows(c.produto, c.build); got != c.quer {
			t.Errorf("NomeDoWindows(%q, %d) = %q, quer %q", c.produto, c.build, got, c.quer)
		}
	}
}

func TestMACeIPv4(t *testing.T) {
	if m := MACDe([]byte{0xaa, 0xbb, 0x0c, 0xdd, 0xee, 0x01}); m == nil || *m != "AA:BB:0C:DD:EE:01" {
		t.Errorf("MAC: %v", m)
	}
	if MACDe([]byte{0, 0, 0, 0, 0, 0}) != nil || MACDe([]byte{1, 2, 3}) != nil {
		t.Error("MAC zerado ou de tamanho errado deveria ser nulo")
	}
	if got := IPv4De([]byte{192, 168, 1, 25}); got != "192.168.1.25" {
		t.Errorf("IPv4De: %q", got)
	}
	for ip, quer := range map[string]bool{"192.168.1.25": true, "10.0.0.1": true, "127.0.0.1": false, "169.254.3.4": false, "0.0.0.0": false, "300.1.1.1": false, "1.2.3": false, "a.b.c.d": false, "": false} {
		if IPv4Interno(ip) != quer {
			t.Errorf("IPv4Interno(%q) deveria ser %v", ip, quer)
		}
	}
}

func TestSerieValida(t *testing.T) {
	for s, quer := range map[string]bool{"ABC123": true, "5CG1234XYZ": true, "To Be Filled By O.E.M.": false, "Default string": false, "System Serial Number": false, "None": false, "0": false, "": false, "   ": false, "00000000": false, "FFFFFFFF": false, "N/A": false, "a": true} {
		if SerieValida(s) != quer {
			t.Errorf("SerieValida(%q) deveria ser %v", s, quer)
		}
	}
}
