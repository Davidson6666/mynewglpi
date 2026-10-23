package nucleo

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"cybertec/agente/internal/estado"
	"cybertec/agente/internal/inventario"
	"cybertec/agente/internal/servidor"
)

// coletorFalso is a machine that the test can change between two cycles.
type coletorFalso struct {
	mu            sync.Mutex
	inv           inventario.Inventario
	problemas     []string
	coletas       int
	verificacoes  int
	segundosAtivo int64
}

func str(s string) *string { return &s }

func novoColetor() *coletorFalso {
	mem := int64(16) << 30
	nuc := 6
	livre := int64(100)
	return &coletorFalso{inv: inventario.Inventario{
		Agente:   inventario.Agente{Versao: "0.3.0"},
		Maquina:  inventario.Maquina{Nome: "PC-DO-TESTE", Fabricante: str("Dell Inc."), Modelo: str("OptiPlex"), NumeroSerie: str("SERIE-SECRETA-123")},
		Sistema:  inventario.Sistema{Nome: "Windows 11 Pro", Versao: str("23H2"), Build: str("22631.1"), Arquitetura: str("x64")},
		Hardware: inventario.Hardware{Processador: inventario.Processador{Modelo: str("Intel i5"), Nucleos: &nuc}, Memoria: &mem, Discos: []inventario.Disco{{Nome: "C:", Tipo: "ssd", Tamanho: 500 << 30, Livre: &livre}}},
		Rede:     inventario.Rede{MacPrincipal: str("AA:BB:CC:DD:EE:01"), IPv4: []string{"192.168.1.10"}},
		Software: []inventario.Program{{Nome: "Programa Reservado Ltda", Versao: str("1.0"), Editor: str("Editora X")}},
		Servicos: []inventario.Servico{{Nome: "Spooler", Estado: "rodando"}},
		Usuario:  inventario.Usuario{ContaAtual: str("maria.financeiro")},
		AnyDesk:  inventario.AnyDesk{ID: str("123456789")},
	}}
}

func (c *coletorFalso) Coletar() (inventario.Inventario, []string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.coletas++
	i := c.inv
	i.Agente.SegundosAtivo = c.segundosAtivo
	i.Normalizar()
	return i, c.problemas
}

func (c *coletorFalso) Verificar() inventario.Verificacao {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.verificacoes++
	i := c.inv
	i.Normalizar()
	return i.DaVerificacao()
}

func (c *coletorFalso) muda(f func(*inventario.Inventario)) {
	c.mu.Lock()
	defer c.mu.Unlock()
	f(&c.inv)
}

func (c *coletorFalso) contagens() (coletas, verificacoes int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.coletas, c.verificacoes
}

// cenario is an enrolled agent with a clock that moves by the length of every wait, a collector the test can
// change, and a hook that runs after each wait (to change the machine between two cycles).
type cenario struct {
	*ambiente
	srv     *servidorFalso
	col     *coletorFalso
	relogio time.Time
	gancho  func(n int)
}

var reUUID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

func novoCenario(t *testing.T, pasta string, ciclos int) (*cenario, context.Context) {
	t.Helper()
	srv := novoServidor()
	a, ctx := novoAmbiente(t, srv, pasta, 1<<30)
	if err := a.ag.Registrar(ctx, codigoBom); err != nil {
		t.Fatal(err)
	}
	// One hour between heartbeats, so that 24 hours are 24 cycles.
	if err := estado.Salvar(a.caminhos.Estado, func() estado.Estado { e := a.estado(t); e.IntervaloBatimentoSegundos = 3600; return e }()); err != nil {
		t.Fatal(err)
	}
	c := &cenario{ambiente: a, srv: srv, col: novoColetor(), relogio: time.Date(2026, 10, 23, 8, 0, 0, 0, time.UTC)}
	a.ag.Coletor = c.col
	a.ag.Agora = func() time.Time { return c.relogio }
	n := 0
	a.ag.NovaChave = func() string {
		n++
		return "7b1e2d6e-1111-4222-8333-00000000000" + string(rune('a'+n%6))
	}
	a.esperas = nil
	a.ag.Esperar = func(ctx context.Context, d time.Duration) error {
		a.esperas = append(a.esperas, d)
		c.relogio = c.relogio.Add(d)
		if c.gancho != nil {
			c.gancho(len(a.esperas))
		}
		if len(a.esperas) >= ciclos+1 { // the first wait is the initial jitter
			return context.Canceled
		}
		return nil
	}
	return c, ctx
}

func (c *cenario) executa(t *testing.T, ctx context.Context) {
	t.Helper()
	if err := c.ag.Executar(ctx); err != nil {
		t.Fatal(err)
	}
}

// ---------- first run, nothing changed, changes ----------

func TestPrimeiraExecucaoEnviaOInventarioCompleto(t *testing.T) {
	c, ctx := novoCenario(t, t.TempDir(), 1)
	c.executa(t, ctx)
	envios := c.srv.enviosDeInventario()
	if len(envios) != 1 {
		t.Fatalf("o primeiro ciclo deveria enviar o inventário uma vez, enviou %d", len(envios))
	}
	e := envios[0]
	if e.token != tokenA || len(e.impressao) != 64 || !strings.HasPrefix(e.chave, "7b1e2d6e-") {
		t.Errorf("envio: token ok=%v impressão=%d chave=%q", e.token == tokenA, len(e.impressao), e.chave)
	}
	if !e.coletadoEm.Equal(time.Date(2026, 10, 23, 8, 0, 15, 0, time.UTC)) {
		t.Errorf("coletadoEm: %v", e.coletadoEm)
	}
	// The body is the contract's: exactly the nine groups, and no key that is not on the list.
	var corpo map[string]json.RawMessage
	if err := json.Unmarshal(e.dados, &corpo); err != nil {
		t.Fatal(err)
	}
	if len(corpo) != 9 {
		t.Errorf("grupos enviados: %d", len(corpo))
	}
	for _, g := range []string{"agente", "maquina", "sistema", "hardware", "rede", "software", "servicos", "usuario", "anydesk"} {
		if _, ok := corpo[g]; !ok {
			t.Errorf("falta o grupo %q", g)
		}
	}
	if s := c.estado(t); s.Inventario == nil || s.Inventario.UltimoResultado != "ok" || s.Inventario.UltimoHash == "" || s.Inventario.UltimoEnvioEm == nil {
		t.Errorf("estado do inventário: %+v", s.Inventario)
	}
}

func TestSemMudancaNaoEnviaDeNovoEAVerificacaoEBarata(t *testing.T) {
	c, ctx := novoCenario(t, t.TempDir(), 10)
	c.executa(t, ctx)
	if n := len(c.srv.enviosDeInventario()); n != 1 {
		t.Errorf("sem nenhuma mudança deveria haver 1 envio no total, houve %d", n)
	}
	coletas, verif := c.col.contagens()
	if coletas != 1 {
		t.Errorf("a coleta completa deveria acontecer uma vez em 10 horas: %d", coletas)
	}
	if verif < 8 {
		t.Errorf("a verificação barata deveria rodar a cada ciclo: %d", verif)
	}
}

func TestMudancaSoEmEspacoLivreOuTempoAtivoNaoGeraEnvio(t *testing.T) {
	c, ctx := novoCenario(t, t.TempDir(), 26) // 25 hours: the daily reading happens
	c.gancho = func(n int) {
		c.col.mu.Lock()
		c.col.segundosAtivo += 3600
		c.col.mu.Unlock()
		c.col.muda(func(i *inventario.Inventario) {
			l := int64(50 - n)
			i.Hardware.Discos[0].Livre = &l
		})
	}
	c.executa(t, ctx)
	coletas, _ := c.col.contagens()
	if coletas < 2 {
		t.Fatalf("a leitura diária deveria ter acontecido (coletas=%d)", coletas)
	}
	if n := len(c.srv.enviosDeInventario()); n != 1 {
		t.Errorf("espaço livre e tempo ativo não podem gerar envio: %d envios", n)
	}
	if s := c.estado(t); s.Inventario == nil || s.Inventario.UltimoResultado != "igual" {
		t.Errorf("a leitura diária sem mudança deveria terminar como 'igual': %+v", s.Inventario)
	}
	if !strings.Contains(c.log.String(), "inventario_igual") {
		t.Error("o log deveria dizer que o inventário estava igual")
	}
}

func TestMudarUsuarioIPOuAnyDeskEnviaNoCicloSeguinteSemEsperarVinteEQuatroHoras(t *testing.T) {
	casos := map[string]func(*inventario.Inventario){
		"usuário": func(i *inventario.Inventario) { i.Usuario.ContaAtual = str("joao.recepcao") },
		"ip":      func(i *inventario.Inventario) { i.Rede.IPv4 = []string{"192.168.1.99"} },
		"anydesk": func(i *inventario.Inventario) { i.AnyDesk.ID = str("987654321") },
	}
	for nome, muda := range casos {
		c, ctx := novoCenario(t, t.TempDir(), 5)
		c.gancho = func(n int) {
			if n == 3 { // between the cycles
				c.col.muda(muda)
			}
		}
		c.executa(t, ctx)
		envios := c.srv.enviosDeInventario()
		if len(envios) != 2 {
			t.Errorf("%s: deveria haver 2 envios (início e mudança), houve %d", nome, len(envios))
			continue
		}
		if envios[0].chave == envios[1].chave {
			t.Errorf("%s: o inventário novo tem que ter chave nova", nome)
		}
		coletas, _ := c.col.contagens()
		if coletas != 2 {
			t.Errorf("%s: coletas=%d (a completa só roda ao iniciar e quando a verificação barata vê mudança)", nome, coletas)
		}
	}
}

func TestMudancaRealEmProgramaApareceNaLeituraDiaria(t *testing.T) {
	c, ctx := novoCenario(t, t.TempDir(), 27)
	c.gancho = func(n int) {
		if n == 5 {
			c.col.muda(func(i *inventario.Inventario) {
				i.Software = append(i.Software, inventario.Program{Nome: "Programa Novo"})
			})
		}
	}
	c.executa(t, ctx)
	envios := c.srv.enviosDeInventario()
	if len(envios) != 2 {
		t.Fatalf("esperava o envio do início e o da leitura diária que viu o programa novo, houve %d", len(envios))
	}
	if !strings.Contains(string(envios[1].dados), "Programa Novo") || strings.Contains(string(envios[0].dados), "Programa Novo") {
		t.Error("o programa novo deveria estar só no segundo envio")
	}
}

// ---------- failures ----------

func TestEnvioQueFalhaVoltaComAMesmaChaveENuncaDuplica(t *testing.T) {
	for nome, falha := range map[string]error{
		"rede":    &servidor.ErroRede{Causa: errors.New("sem rede")},
		"429":     servidor.ErrLimite,
		"5xx":     &servidor.ErroServidor{Status: 503},
		"redirec": servidor.ErrRedirecionamento,
	} {
		c, ctx := novoCenario(t, t.TempDir(), 4)
		c.srv.respostasInv = []error{falha, falha}
		c.executa(t, ctx)
		envios := c.srv.enviosDeInventario()
		if len(envios) != 3 {
			t.Errorf("%s: 2 falhas e 1 sucesso = 3 tentativas, houve %d", nome, len(envios))
			continue
		}
		if envios[0].chave != envios[1].chave || envios[1].chave != envios[2].chave {
			t.Errorf("%s: o reenvio tem que repetir a MESMA chave", nome)
		}
		if coletas, _ := c.col.contagens(); coletas != 1 {
			t.Errorf("%s: o reenvio não coleta de novo (coletas=%d)", nome, coletas)
		}
		if s := c.estado(t); s.Inventario == nil || s.Inventario.UltimoResultado != "ok" {
			t.Errorf("%s: depois do sucesso o estado deveria ser ok: %+v", nome, s.Inventario)
		}
	}
}

func TestEnvioRecusadoComQuatrocentosNaoSeRepete(t *testing.T) {
	c, ctx := novoCenario(t, t.TempDir(), 6)
	c.srv.respostasInv = []error{&servidor.ErroRecusado{Status: 400, Mensagem: "fora do contrato"}}
	c.executa(t, ctx)
	if n := len(c.srv.enviosDeInventario()); n != 1 {
		t.Errorf("um corpo recusado (defeito do agente) não pode ser reenviado: %d envios", n)
	}
	s := c.estado(t)
	if s.Inventario == nil || s.Inventario.UltimoResultado != "recusado" || s.Inventario.UltimoHash != "" {
		t.Errorf("estado: %+v", s.Inventario)
	}
	if s.Parado != nil || s.Situacao != "ativo" {
		t.Errorf("um 400 não pára o agente: %+v", s)
	}
	if !strings.Contains(c.log.String(), "inventario_recusado") {
		t.Error("o log deveria dizer que o inventário foi recusado")
	}
}

func TestInventarioNaoVaiSeOBatimentoFalhou(t *testing.T) {
	c, ctx := novoCenario(t, t.TempDir(), 3)
	c.srv.respostasBat = []error{&servidor.ErroRede{Causa: errors.New("sem rede")}, &servidor.ErroRede{Causa: errors.New("sem rede")}}
	c.executa(t, ctx)
	envios := c.srv.enviosDeInventario()
	if len(envios) != 1 {
		t.Fatalf("envios: %d", len(envios))
	}
	if _, bat := c.srv.contagens(); bat < 3 {
		t.Errorf("batimentos: %d", bat)
	}
	// Only the third heartbeat (the first that worked) was followed by the inventory: before it, nothing.
	c.srv.mu.Lock()
	ordem := append([]string(nil), c.srv.ordem...)
	c.srv.mu.Unlock()
	if len(ordem) < 4 || ordem[0] != "bat" || ordem[1] != "bat" || ordem[2] != "bat" || ordem[3] != "inv" {
		t.Errorf("o inventário só pode vir depois de um batimento que funcionou: %v", ordem)
	}
	if coletas, _ := c.col.contagens(); coletas != 1 {
		t.Errorf("coletas: %d", coletas)
	}
}

// ---------- the 401 ----------

func TestComBatimento401NaoHaEnvioDeInventarioNenhum(t *testing.T) {
	c, ctx := novoCenario(t, t.TempDir(), 5)
	c.srv.mu.Lock()
	c.srv.tokenValido = "cba_outro-token-que-o-servidor-reconhece-agora"
	c.srv.mu.Unlock()
	cctx, cancelar := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancelar()
	c.executa(t, cctx)
	if n := len(c.srv.enviosDeInventario()); n != 0 {
		t.Errorf("depois de um 401 o agente não envia inventário (enviou %d)", n)
	}
	if coletas, _ := c.col.contagens(); coletas != 0 {
		t.Errorf("nem coleta: %d coletas", coletas)
	}
	if s := c.estado(t); s.Parado == nil || s.Parado.Motivo != "401" {
		t.Errorf("estado: %+v", s)
	}
}

func TestResposta401NoInventarioParaOAgenteParaSempre(t *testing.T) {
	pasta := t.TempDir()
	c, ctx := novoCenario(t, pasta, 6)
	c.srv.respostasInv = []error{servidor.ErrNaoAutorizado}
	cctx, cancelar := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancelar()
	c.executa(t, cctx)
	if n := len(c.srv.enviosDeInventario()); n != 1 {
		t.Errorf("depois do 401 do inventário não há novo envio: %d", n)
	}
	_, bat := c.srv.contagens()
	if bat != 1 {
		t.Errorf("nem novo batimento: %d", bat)
	}
	s := c.estado(t)
	if s.Parado == nil || s.Parado.Motivo != "401" || s.Situacao != "parado" {
		t.Errorf("estado: %+v", s)
	}
	if !strings.Contains(c.log.String(), "inventario_401_parado") {
		t.Error("o 401 do inventário deve ficar no log")
	}

	// A restart stays idle, with no traffic at all.
	b, ctx2 := novoAmbiente(t, c.srv, pasta, 99)
	b.ag.Coletor = novoColetor()
	cctx2, cancelar2 := context.WithTimeout(ctx2, 200*time.Millisecond)
	defer cancelar2()
	if err := b.ag.Executar(cctx2); err != nil {
		t.Fatal(err)
	}
	if n := len(c.srv.enviosDeInventario()); n != 1 {
		t.Errorf("depois de reiniciar houve envio: %d", n)
	}
}

// ---------- restart and new enrollment ----------

func TestDepoisDeReiniciarOInventarioIgualNaoSaiDeNovo(t *testing.T) {
	pasta := t.TempDir()
	c, ctx := novoCenario(t, pasta, 2)
	c.executa(t, ctx)
	if n := len(c.srv.enviosDeInventario()); n != 1 {
		t.Fatalf("envios antes de reiniciar: %d", n)
	}
	// Another run of the service on the same folder: same machine, same inventory.
	b, ctx2 := novoAmbiente(t, c.srv, pasta, 2)
	b.ag.Coletor = c.col
	if err := b.ag.Executar(ctx2); err != nil {
		t.Fatal(err)
	}
	if n := len(c.srv.enviosDeInventario()); n != 1 {
		t.Errorf("depois de reiniciar, o inventário igual foi enviado de novo (%d envios)", n)
	}
	if coletas, _ := c.col.contagens(); coletas != 2 {
		t.Errorf("ao iniciar o agente lê a máquina de novo (coletas=%d)", coletas)
	}
}

func TestNovoRegistroMandaOInventarioDeNovo(t *testing.T) {
	pasta := t.TempDir()
	c, ctx := novoCenario(t, pasta, 2)
	c.executa(t, ctx)
	c.srv.mu.Lock()
	c.srv.proximoToken = tokenB
	c.srv.mu.Unlock()
	b, ctx2 := novoAmbiente(t, c.srv, pasta, 2)
	b.ag.Coletor = c.col
	if err := b.ag.Registrar(ctx2, codigoBom2); err != nil {
		t.Fatal(err)
	}
	if e := b.estado(t); e.Inventario != nil {
		t.Errorf("um novo registro é um agente novo: o estado do inventário deveria ser limpo (%+v)", e.Inventario)
	}
	if err := b.ag.Executar(ctx2); err != nil {
		t.Fatal(err)
	}
	if n := len(c.srv.enviosDeInventario()); n != 2 {
		t.Errorf("o agente novo manda o inventário completo: %d envios", n)
	}
}

// ---------- what never happens ----------

func TestSemColetorNaoHaInventarioMasHaBatimento(t *testing.T) {
	c, ctx := novoCenario(t, t.TempDir(), 3)
	c.ag.Coletor = nil
	c.executa(t, ctx)
	if n := len(c.srv.enviosDeInventario()); n != 0 {
		t.Errorf("envios: %d", n)
	}
	if _, bat := c.srv.contagens(); bat < 3 {
		t.Errorf("batimentos: %d", bat)
	}
}

func TestLogEEstadoNuncaTemOsDadosDoInventario(t *testing.T) {
	c, ctx := novoCenario(t, t.TempDir(), 4)
	c.col.problemas = []string{"disco_propriedades_negadas"}
	c.executa(t, ctx)
	bruto, _ := os.ReadFile(c.caminhos.Estado)
	log := c.log.String()
	for _, dado := range []string{"PC-DO-TESTE", "SERIE-SECRETA-123", "Programa Reservado Ltda", "maria.financeiro", "123456789", "192.168.1.10", "AA:BB:CC:DD:EE:01", "Spooler"} {
		if strings.Contains(log, dado) {
			t.Errorf("o log tem dado do inventário: %q", dado)
		}
		if strings.Contains(string(bruto), dado) {
			t.Errorf("o estado tem dado do inventário: %q", dado)
		}
	}
	if !strings.Contains(log, "inventario_leitura_falhou") || !strings.Contains(log, "disco_propriedades_negadas") {
		t.Error("o log deveria ter só o código do problema de leitura")
	}
}

func TestACadaCicloUmBatimentoEOInventarioNaoViajaNele(t *testing.T) {
	// The heartbeat (Batimento) has no body parameter for inventory at all: it is the interface itself.
	var _ func(context.Context, string, string) error = (&servidorFalso{}).Batimento
	c, ctx := novoCenario(t, t.TempDir(), 6)
	c.executa(t, ctx)
	_, bat := c.srv.contagens()
	if bat < 6 || len(c.srv.enviosDeInventario()) != 1 {
		t.Errorf("batimentos=%d inventários=%d", bat, len(c.srv.enviosDeInventario()))
	}
}

func TestChaveDeEnvioTemFormatoDeUUIDV4(t *testing.T) {
	var a Agente
	vistas := map[string]bool{}
	for i := 0; i < 200; i++ {
		k := a.novaChave()
		if !reUUID.MatchString(k) {
			t.Fatalf("chave fora do formato: %q", k)
		}
		if vistas[k] {
			t.Fatal("chave repetida")
		}
		vistas[k] = true
	}
}
