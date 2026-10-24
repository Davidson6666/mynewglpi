package nucleo

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"cybertec/agente/internal/inventario"
	"cybertec/agente/internal/servidor"
)

// Tests of the offline queue inside the inventory cycle (step 4, D6 of docs/etapa-5.md). The scenario uses the
// real queue on disk (internal/fila) with the test vault.

var semRede = &servidor.ErroRede{Causa: errors.New("sem rede")}

// foraDoAr makes the server fail `n` deliveries of inventory in a row.
func (c *cenario) foraDoAr(n int) {
	c.srv.mu.Lock()
	defer c.srv.mu.Unlock()
	c.srv.respostasInv = nil
	for i := 0; i < n; i++ {
		c.srv.respostasInv = append(c.srv.respostasInv, semRede)
	}
}

// cenarioComFila is novoCenario (the agents of the tests already use the real disk queue).
func cenarioComFila(t *testing.T, pasta string, ciclos int) (*cenario, context.Context) {
	t.Helper()
	return novoCenario(t, pasta, ciclos)
}

func mudaAnyDesk(c *cenario, id string) {
	c.col.muda(func(i *inventario.Inventario) { i.AnyDesk.ID = str(id) })
}

// chavesAceitas lists the keys that the server accepted (each exactly once), in the order of acceptance.
func chavesAceitas(c *cenario) []string {
	var r []string
	vistas := map[string]bool{}
	c.srv.mu.Lock()
	defer c.srv.mu.Unlock()
	for _, e := range c.srv.inventarios {
		if c.srv.armazenadas[e.chave] && !vistas[e.chave] {
			vistas[e.chave] = true
			r = append(r, e.chave)
		}
	}
	return r
}

func TestComOServidorForaDoArTodasAsMudancasChegamEmOrdemSemDuplicar(t *testing.T) {
	c, ctx := cenarioComFila(t, t.TempDir(), 6)
	c.foraDoAr(3)
	// A user logs in and out and the AnyDesk ID changes while the server is away.
	c.gancho = func(n int) {
		switch n {
		case 2:
			mudaAnyDesk(c, "111111111")
		case 3:
			mudaAnyDesk(c, "222222222")
		}
	}
	c.executa(t, ctx)

	// While the server fails there is ONE attempt per cycle (one heartbeat, one try): no hammering a server that just failed.
	c.srv.mu.Lock()
	inicio := strings.Join(c.srv.ordem[:6], ",")
	c.srv.mu.Unlock()
	if inicio != "bat,inv,bat,inv,bat,inv" {
		t.Errorf("com o servidor fora do ar tem que haver uma tentativa por ciclo: %s", inicio)
	}
	aceitas := chavesAceitas(c)
	if len(aceitas) != 3 {
		t.Fatalf("as 3 versões coletadas (início e duas mudanças) tinham que chegar, chegaram %d", len(aceitas))
	}
	// Each version reached the server once, and oldest first.
	var tempos []time.Time
	var anydesks []string
	for _, k := range aceitas {
		for _, e := range c.srv.enviosDeInventario() {
			if e.chave == k {
				tempos = append(tempos, e.coletadoEm)
				anydesks = append(anydesks, string(e.dados))
				break
			}
		}
	}
	for i := 1; i < len(tempos); i++ {
		if tempos[i].Before(tempos[i-1]) {
			t.Fatalf("a entrega não foi do mais antigo ao mais novo: %v", tempos)
		}
	}
	if !strings.Contains(anydesks[0], "123456789") || !strings.Contains(anydesks[1], "111111111") || !strings.Contains(anydesks[2], "222222222") {
		t.Errorf("a ordem das versões entregues está errada")
	}
	s := c.estado(t)
	if s.Inventario == nil || s.Inventario.NaFila != 0 || s.Inventario.UltimoResultado != "ok" {
		t.Errorf("depois de entregar tudo a fila fica vazia: %+v", s.Inventario)
	}
	if _, err := os.Stat(c.caminhos.Fila); !errors.Is(err, os.ErrNotExist) {
		t.Error("fila vazia não deixa arquivo dos itens")
	}
}

func TestOQueFicouNaFilaSobreviveAoReinicioEChegaAntesDoNovoComAMesmaChave(t *testing.T) {
	pasta := t.TempDir()
	c, ctx := cenarioComFila(t, pasta, 3)
	c.foraDoAr(1 << 20) // down for the whole first run
	mudaAnyDesk(c, "111111111")
	c.executa(t, ctx)
	if len(chavesAceitas(c)) != 0 {
		t.Fatal("com o servidor fora do ar nada pode ter sido aceito")
	}
	enviosAntes := c.srv.enviosDeInventario()
	chaveDoPrimeiro := enviosAntes[0].chave
	if s := c.estado(t); s.Inventario == nil || s.Inventario.NaFila < 1 {
		t.Fatalf("o estado devia dizer quantos esperam na fila: %+v", s.Inventario)
	}

	// The service restarts (or the PC was switched off) and the server is back.
	c.srv.mu.Lock()
	c.srv.respostasInv = nil
	c.srv.mu.Unlock()
	mudaAnyDesk(c, "333333333")
	b, ctx2 := novoAmbiente(t, c.srv, pasta, 2)
	b.ag.Coletor = c.col
	b.ag.Agora = func() time.Time { return c.relogio }
	if err := b.ag.Executar(ctx2); err != nil {
		t.Fatal(err)
	}
	aceitas := chavesAceitas(c)
	if len(aceitas) < 2 {
		t.Fatalf("depois do reinício o que esperava e o novo tinham que chegar: %d", len(aceitas))
	}
	if aceitas[0] != chaveDoPrimeiro {
		t.Errorf("o que esperava na fila tem que chegar PRIMEIRO e com a mesma chave de envio (%s != %s)", aceitas[0], chaveDoPrimeiro)
	}
	if s := b.estado(t); s.Inventario == nil || s.Inventario.NaFila != 0 {
		t.Errorf("fila vazia no fim: %+v", s.Inventario)
	}
}

func TestFilaLimitadaEmVinteItensDescartaOsMaisAntigosEAvisaNoLog(t *testing.T) {
	c, ctx := cenarioComFila(t, t.TempDir(), 28)
	c.foraDoAr(26) // 26 deliveries fail, one per cycle: the queue only grows
	c.gancho = func(n int) { mudaAnyDesk(c, fmt.Sprintf("%09d", 100000000+n)) }
	c.executa(t, ctx)
	if !strings.Contains(c.log.String(), "fila_descartou") {
		t.Error("o log deveria dizer que a fila descartou itens")
	}
	// When the server comes back the queue holds 20; the last two cycles still collect and deliver one more each.
	aceitas := chavesAceitas(c)
	if len(aceitas) < 20 || len(aceitas) > 22 {
		t.Fatalf("a fila guarda no máximo 20 (mais o que foi coletado depois que o servidor voltou): chegaram %d", len(aceitas))
	}
	// What arrived is the 20 NEWEST: the first version (initial ID) is among the dropped.
	for _, e := range c.srv.enviosDeInventario() {
		if strings.Contains(string(e.dados), "123456789") && c.srv.armazenadas[e.chave] {
			t.Error("a versão mais antiga devia ter sido descartada, não entregue")
		}
	}
}

func TestOQueEstaNaFilaNaoVaiParaOLogNemParaOEstadoNemTemOTokenNoArquivo(t *testing.T) {
	pasta := t.TempDir()
	c, ctx := cenarioComFila(t, pasta, 3)
	c.foraDoAr(1 << 20)
	c.executa(t, ctx)
	arq, err := os.ReadFile(c.caminhos.Fila)
	if err != nil {
		t.Fatal(err)
	}
	chave, _ := os.ReadFile(c.caminhos.FilaChave)
	estadoJSON, _ := os.ReadFile(c.caminhos.Estado)
	for nome, conteudo := range map[string][]byte{"fila": arq, "chave": chave, "estado": estadoJSON, "log": c.log.Bytes()} {
		for _, segredoDeTeste := range []string{"PC-DO-TESTE", "SERIE-SECRETA-123", "Programa Reservado Ltda", "maria.financeiro", "123456789", "AA:BB:CC:DD:EE:01"} {
			if bytes.Contains(conteudo, []byte(segredoDeTeste)) {
				t.Errorf("%s tem %q em texto puro", nome, segredoDeTeste)
			}
		}
		if bytes.Contains(conteudo, []byte(tokenA)) {
			t.Errorf("%s tem o token", nome)
		}
	}
}

func TestOTokenNaoVaiParaAFilaMesmoDepoisDeVariasMudancas(t *testing.T) {
	c, ctx := cenarioComFila(t, t.TempDir(), 5)
	c.foraDoAr(1 << 20)
	c.gancho = func(n int) { mudaAnyDesk(c, fmt.Sprintf("%09d", 200000000+n)) }
	c.executa(t, ctx)
	arq, _ := os.ReadFile(c.caminhos.Fila)
	if bytes.Contains(arq, []byte(tokenA)) || bytes.Contains(arq, []byte("Bearer")) {
		t.Error("o arquivo da fila tem o token")
	}
}

func TestResposta401ComFilaCheiaParaParaSempreEEsvaziaAFila(t *testing.T) {
	pasta := t.TempDir()
	c, ctx := cenarioComFila(t, pasta, 6)
	// The first delivery fails, two more versions queue up, then the server does not know this token any more.
	c.srv.mu.Lock()
	c.srv.respostasInv = []error{semRede, semRede, servidor.ErrNaoAutorizado}
	c.srv.mu.Unlock()
	c.gancho = func(n int) {
		if n == 2 {
			mudaAnyDesk(c, "111111111")
		}
	}
	cctx, cancelar := context.WithTimeout(ctx, 400*time.Millisecond)
	defer cancelar()
	c.executa(t, cctx)
	s := c.estado(t)
	if s.Parado == nil || s.Parado.Motivo != "401" || s.Situacao != "parado" {
		t.Fatalf("estado: %+v", s)
	}
	if s.Inventario != nil && s.Inventario.NaFila != 0 {
		t.Errorf("depois do 401 a fila é esvaziada (é de um agente que o servidor não conhece): %+v", s.Inventario)
	}
	if _, err := os.Stat(c.caminhos.Fila); !errors.Is(err, os.ErrNotExist) {
		t.Error("o arquivo da fila devia ter saído do disco")
	}
	if n := len(c.srv.enviosDeInventario()); n != 3 {
		t.Errorf("depois do 401 não há mais nenhum envio: %d", n)
	}
}

func TestUmRecusadoNoMeioDaFilaSaiESeguemOsDeTras(t *testing.T) {
	c, ctx := cenarioComFila(t, t.TempDir(), 5)
	// v1 fails (stays), v2 is queued behind it; later the server REFUSES v1 for good and takes v2.
	c.srv.mu.Lock()
	c.srv.respostasInv = []error{semRede, semRede, &servidor.ErroRecusado{Status: 400, Mensagem: "fora do contrato"}}
	c.srv.mu.Unlock()
	c.gancho = func(n int) {
		if n == 2 {
			mudaAnyDesk(c, "111111111")
		}
	}
	c.executa(t, ctx)
	aceitas := chavesAceitas(c)
	if len(aceitas) != 1 {
		t.Fatalf("o recusado sai da fila e o de trás chega: %d aceitos", len(aceitas))
	}
	for _, e := range c.srv.enviosDeInventario() {
		if e.chave == aceitas[0] && !strings.Contains(string(e.dados), "111111111") {
			t.Error("o aceito devia ser o segundo (o que tem o AnyDesk novo)")
		}
	}
	if !strings.Contains(c.log.String(), "inventario_recusado") {
		t.Error("o log deveria registrar o recusado")
	}
	// The one behind goes in the same cycle as the refusal: two deliveries in a row, with no heartbeat between them.
	c.srv.mu.Lock()
	defer c.srv.mu.Unlock()
	ordem := strings.Join(c.srv.ordem, ",")
	if !strings.Contains(ordem, "bat,inv,bat,inv,bat,inv,inv") {
		t.Errorf("depois do recusado o de trás tem que ser entregue no mesmo ciclo: %s", ordem)
	}
}

func TestArquivoDaFilaEstragadoNaoParaOAgenteEFicaNoLogSoOCodigo(t *testing.T) {
	pasta := t.TempDir()
	c, ctx := cenarioComFila(t, pasta, 2)
	c.foraDoAr(1 << 20)
	c.executa(t, ctx)
	arq, _ := os.ReadFile(c.caminhos.Fila)
	arq[len(arq)-2] ^= 0xff
	if err := os.WriteFile(c.caminhos.Fila, arq, 0o600); err != nil {
		t.Fatal(err)
	}

	c.srv.mu.Lock()
	c.srv.respostasInv = nil
	c.srv.mu.Unlock()
	b, ctx2 := novoAmbiente(t, c.srv, pasta, 2)
	b.ag.Coletor = novoColetor()
	if err := b.ag.Executar(ctx2); err != nil {
		t.Fatalf("um arquivo estragado não pode derrubar o agente: %v", err)
	}
	if !strings.Contains(b.log.String(), "fila_descartada") || !strings.Contains(b.log.String(), "fila_ilegivel") {
		t.Errorf("o log deveria ter só o código do problema: %s", b.log.String())
	}
	if len(chavesAceitas(c)) < 1 {
		t.Error("o agente segue coletando e entregando depois de descartar a fila")
	}
}

func TestSeAFilaEmDiscoNaoAbreOAgenteUsaAFilaEmMemoria(t *testing.T) {
	pasta := t.TempDir()
	c, ctx := cenarioComFila(t, pasta, 3)
	c.ag.fila = nil // the enrollment opened the queue in the good folder: start again with a bad one
	c.ag.Caminhos.FilaChave = pasta + "/pasta-que-nao-existe/fila.chave"
	c.ag.Caminhos.Fila = pasta + "/pasta-que-nao-existe/fila.bin"
	c.executa(t, ctx)
	if !strings.Contains(c.log.String(), "fila_nao_aberta") {
		t.Error("o log deveria dizer que a fila em disco não abriu")
	}
	if len(chavesAceitas(c)) != 1 {
		t.Error("o inventário tem que chegar mesmo assim, pela fila em memória")
	}
}

func TestUmNovoRegistroLimpaAFilaDoAgenteAntigo(t *testing.T) {
	pasta := t.TempDir()
	c, ctx := cenarioComFila(t, pasta, 2)
	c.foraDoAr(1 << 20)
	c.executa(t, ctx)
	if _, err := os.Stat(c.caminhos.Fila); err != nil {
		t.Fatalf("devia haver fila: %v", err)
	}
	c.srv.mu.Lock()
	c.srv.respostasInv = nil
	c.srv.proximoToken = tokenB
	c.srv.mu.Unlock()
	b, ctx2 := novoAmbiente(t, c.srv, pasta, 2)
	b.ag.Coletor = c.col
	if err := b.ag.Registrar(ctx2, codigoBom2); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(c.caminhos.Fila); !errors.Is(err, os.ErrNotExist) {
		t.Error("o agente novo não herda a fila do antigo")
	}
	if e := b.estado(t); e.Inventario != nil {
		t.Errorf("um registro novo começa sem estado de inventário: %+v", e.Inventario)
	}
}

func TestBatimentoNuncaEntraNaFilaEoInventarioSoVaiDepoisDeUmBatimentoQueDeuCerto(t *testing.T) {
	c, ctx := cenarioComFila(t, t.TempDir(), 4)
	c.foraDoAr(1 << 20)
	c.srv.mu.Lock()
	c.srv.respostasBat = []error{semRede, semRede}
	c.srv.mu.Unlock()
	c.executa(t, ctx)
	c.srv.mu.Lock()
	defer c.srv.mu.Unlock()
	for i, o := range c.srv.ordem {
		if o == "inv" && (i == 0 || c.srv.ordem[i-1] != "bat" && c.srv.ordem[i-1] != "inv") {
			t.Fatalf("inventário sem batimento antes: %v", c.srv.ordem)
		}
	}
}

func TestMaquinaIgualNaoEncheAFilaComCopias(t *testing.T) {
	c, ctx := cenarioComFila(t, t.TempDir(), 26) // 25 hours: the daily reading happens too
	c.foraDoAr(1 << 20)
	c.executa(t, ctx)
	coletas, _ := c.col.contagens()
	if coletas < 2 {
		t.Fatalf("a leitura diária tinha que acontecer (coletas=%d)", coletas)
	}
	s := c.estado(t)
	if s.Inventario == nil || s.Inventario.NaFila != 1 {
		t.Errorf("a máquina não mudou: a fila tem 1 item, não cópias dele: %+v", s.Inventario)
	}
	if !strings.Contains(c.log.String(), "inventario_igual") {
		t.Error("a leitura sem mudança tem que ser registrada como igual")
	}
}

// The point of an OFFLINE queue: while the network is down the machine is still read, and what changed is kept.
func TestDuranteUmaQuedaDeRedeAMaquinaContinuaSendoLidaENadaSaiAteARedeVoltar(t *testing.T) {
	c, ctx := cenarioComFila(t, t.TempDir(), 9)
	c.srv.mu.Lock()
	c.srv.respostasBat = []error{semRede, semRede, semRede, semRede}
	c.srv.mu.Unlock()
	naFilaNaQueda := -1
	c.gancho = func(n int) {
		switch n {
		case 2:
			mudaAnyDesk(c, "111111111") // somebody changes the AnyDesk ID while the network is down
		case 3:
			mudaAnyDesk(c, "222222222")
		case 5: // still down: the three versions must be waiting on disk
			if s := c.estado(t); s.Inventario != nil {
				naFilaNaQueda = s.Inventario.NaFila
			}
		}
	}
	c.executa(t, ctx)
	if naFilaNaQueda != 3 {
		t.Errorf("durante a queda a fila devia ter as 3 versões (início e duas mudanças): %d", naFilaNaQueda)
	}
	// Nothing was sent before a heartbeat worked.
	c.srv.mu.Lock()
	ordem := append([]string(nil), c.srv.ordem...)
	c.srv.mu.Unlock()
	if len(ordem) < 6 || strings.Join(ordem[:5], ",") != "bat,bat,bat,bat,bat" || ordem[5] != "inv" {
		t.Fatalf("nenhum inventário pode sair antes de um batimento que deu certo: %v", ordem)
	}
	aceitas := chavesAceitas(c)
	if len(aceitas) != 3 {
		t.Fatalf("as 3 versões tinham que chegar quando a rede voltou: %d", len(aceitas))
	}
	var ids []string
	for _, k := range aceitas {
		for _, e := range c.srv.enviosDeInventario() {
			if e.chave == k {
				ids = append(ids, string(e.dados))
				break
			}
		}
	}
	if !strings.Contains(ids[0], "123456789") || !strings.Contains(ids[1], "111111111") || !strings.Contains(ids[2], "222222222") {
		t.Error("as versões têm que chegar na ordem em que foram coletadas")
	}
}
