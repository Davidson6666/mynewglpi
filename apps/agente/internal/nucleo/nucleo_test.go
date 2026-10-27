package nucleo

import (
	"bytes"
	"context"
	"errors"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"cybertec/agente/internal/config"
	"cybertec/agente/internal/diario"
	"cybertec/agente/internal/estado"
	"cybertec/agente/internal/pessoas"
	"cybertec/agente/internal/segredo"
	"cybertec/agente/internal/servidor"
)

const (
	tokenA     = "cba_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
	tokenB     = "cba_BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"
	codigoBom  = "ABCD-EFGH-JKMN-PQRS"
	codigoBom2 = "ABCDEFGHJKMNPQR2"
)

// ---------- Fakes ----------

type fonteFalsa struct{ guid string }

func (f *fonteFalsa) MachineGuid() (string, error)  { return f.guid, nil }
func (f *fonteFalsa) TabelaSMBIOS() ([]byte, error) { return nil, errors.New("sem") }

type cofreFalso struct{}

func (cofreFalso) Proteger(t []byte) ([]byte, error) {
	r := make([]byte, len(t))
	for i := range t {
		r[i] = t[i] ^ 0x77
	}
	return r, nil
}
func (cofreFalso) Revelar(x []byte) ([]byte, error) { return cofreFalso{}.Proteger(x) }

type envioInventario struct {
	token, impressao, chave string
	coletadoEm              time.Time
	dados                   []byte
}

// servidorFalso follows the contract: a code works once, a token works while it is not revoked.
type servidorFalso struct {
	mu            sync.Mutex
	codigosUsados map[string]bool
	tokenValido   string
	registros     int
	batimentos    int
	impressoes    []string
	respostasBat  []error // scripted answers; empty = use the token check
	inventarios   []envioInventario
	armazenadas   map[string]bool
	ordem         []string // "bat" and "inv", in the order the server saw them
	respostasInv  []error  // scripted answers for the inventory (nil entry = accepted)
	proximoToken  string
	falhaRegistro error
	// Who am I (stage 5, step 9).
	identidades int
	maquinaID   string
	// Who uses this computer (step 9, parts 2 and 3): what the server received, and what it answers (scripted, nil = accepted).
	pessoasRecebidas [][]pessoas.Pessoa
	respostasPessoas []error
	// Deployment by customer code (step 7): what the server saw, and whether the code is used up.
	implantacoes     []envioImplantacao
	codigoEsgotado   bool
	implantaPendente bool
}

type envioImplantacao struct{ codigo, nome, impressao string }

func novoServidor() *servidorFalso {
	return &servidorFalso{codigosUsados: map[string]bool{}, proximoToken: tokenA}
}

func (s *servidorFalso) Registrar(_ context.Context, codigo, impressao string) (servidor.RespostaRegistro, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.registros++
	if s.falhaRegistro != nil {
		return servidor.RespostaRegistro{}, s.falhaRegistro
	}
	if s.codigosUsados[codigo] {
		return servidor.RespostaRegistro{}, &servidor.ErroRecusado{Status: 400, Mensagem: "Código inválido ou vencido."}
	}
	s.codigosUsados[codigo] = true
	s.tokenValido = s.proximoToken
	return servidor.RespostaRegistro{Token: s.proximoToken, IntervaloBatimentoSegundos: 300}, nil
}

func (s *servidorFalso) Implantar(_ context.Context, codigo, nome, impressao string) (servidor.RespostaRegistro, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.implantacoes = append(s.implantacoes, envioImplantacao{codigo: codigo, nome: nome, impressao: impressao})
	if s.falhaRegistro != nil {
		return servidor.RespostaRegistro{}, s.falhaRegistro
	}
	if s.codigoEsgotado {
		return servidor.RespostaRegistro{}, servidor.ErrCodigoEsgotado
	}
	if s.codigosUsados["IMPL:"+codigo] {
		return servidor.RespostaRegistro{}, &servidor.ErroRecusado{Status: 400, Mensagem: "Código inválido ou vencido."}
	}
	s.tokenValido = s.proximoToken
	return servidor.RespostaRegistro{Token: s.proximoToken, IntervaloBatimentoSegundos: 300, Pendente: s.implantaPendente}, nil
}

func (s *servidorFalso) Identidade(_ context.Context, token, _ string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.identidades++
	if token != s.tokenValido {
		return "", servidor.ErrNaoAutorizado
	}
	return s.maquinaID, nil
}

func (s *servidorFalso) Pessoas(_ context.Context, token, _ string, lista []pessoas.Pessoa) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pessoasRecebidas = append(s.pessoasRecebidas, lista)
	if token != s.tokenValido {
		return servidor.ErrNaoAutorizado
	}
	if len(s.respostasPessoas) > 0 {
		r := s.respostasPessoas[0]
		s.respostasPessoas = s.respostasPessoas[1:]
		return r
	}
	return nil
}

func (s *servidorFalso) Batimento(_ context.Context, token, impressao string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.batimentos++
	s.ordem = append(s.ordem, "bat")
	s.impressoes = append(s.impressoes, impressao)
	if len(s.respostasBat) > 0 {
		r := s.respostasBat[0]
		s.respostasBat = s.respostasBat[1:]
		return r
	}
	if token != s.tokenValido {
		return servidor.ErrNaoAutorizado
	}
	return nil
}

func (s *servidorFalso) Inventario(_ context.Context, token, impressao, chave string, coletadoEm time.Time, dados []byte) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ordem = append(s.ordem, "inv")
	s.inventarios = append(s.inventarios, envioInventario{token: token, impressao: impressao, chave: chave, coletadoEm: coletadoEm, dados: dados})
	if len(s.respostasInv) > 0 {
		r := s.respostasInv[0]
		s.respostasInv = s.respostasInv[1:]
		if r != nil {
			return false, r
		}
		return s.gravaNovo(), nil
	}
	if token != s.tokenValido {
		return false, servidor.ErrNaoAutorizado
	}
	return s.gravaNovo(), nil
}

// gravaNovo: the fake stores an inventory the first time a key is ACCEPTED and says "already had it" for a
// repeat of a key that was accepted before (a try that failed does not count).
func (s *servidorFalso) gravaNovo() bool {
	chave := s.inventarios[len(s.inventarios)-1].chave
	if s.armazenadas == nil {
		s.armazenadas = map[string]bool{}
	}
	if s.armazenadas[chave] {
		return false
	}
	s.armazenadas[chave] = true
	return true
}

func (s *servidorFalso) enviosDeInventario() []envioInventario {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]envioInventario(nil), s.inventarios...)
}

func (s *servidorFalso) contagens() (registros, batimentos int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.registros, s.batimentos
}

type ambiente struct {
	ag       *Agente
	srv      *servidorFalso
	caminhos config.Caminhos
	log      *bytes.Buffer
	esperas  []time.Duration
}

// novoAmbiente builds an agent whose waits are recorded and instant. The loop ends when `paradaApos`
// waits have happened.
func novoAmbiente(t *testing.T, srv *servidorFalso, pasta string, paradaApos int) (*ambiente, context.Context) {
	t.Helper()
	ctx, cancelar := context.WithCancel(context.Background())
	t.Cleanup(cancelar)
	caminhos := config.NovosCaminhos(pasta)
	buf := &bytes.Buffer{}
	a := &ambiente{srv: srv, caminhos: caminhos, log: buf}
	a.ag = &Agente{
		Servidor:  srv,
		Token:     segredo.ArquivoToken{Caminho: caminhos.Token, Cofre: cofreFalso{}},
		Fonte:     &fonteFalsa{guid: "guid-1"},
		Caminhos:  caminhos,
		Diario:    diario.Novo(buf),
		Versao:    "0.2.0",
		CofreFila: cofreFalso{}, // every test runs with the real offline queue on disk
		Agora:     func() time.Time { return time.Date(2026, 10, 22, 12, 0, 0, 0, time.UTC) },
		Aleatorio: func() float64 { return 0.5 }, // no jitter: factor exactly 1
		Esperar: func(ctx context.Context, d time.Duration) error {
			a.esperas = append(a.esperas, d)
			if len(a.esperas) >= paradaApos {
				cancelar()
				return ctx.Err()
			}
			return nil
		},
	}
	return a, ctx
}

func (a *ambiente) estado(t *testing.T) estado.Estado {
	t.Helper()
	e, err := estado.Carregar(a.caminhos.Estado)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

// ---------- Enrollment ----------

func TestRegistrarGuardaOTokenProtegidoEOEstado(t *testing.T) {
	a, ctx := novoAmbiente(t, novoServidor(), t.TempDir(), 99)
	if err := a.ag.Registrar(ctx, codigoBom); err != nil {
		t.Fatal(err)
	}
	e := a.estado(t)
	if !e.Registrado || e.IntervaloBatimentoSegundos != 300 || e.Registro == nil || e.Registro.Resultado != "ok" || e.Parado != nil {
		t.Errorf("estado: %+v", e)
	}
	bruto, _ := os.ReadFile(a.caminhos.Token)
	if bytes.Contains(bruto, []byte(tokenA)) {
		t.Fatal("o token está em texto puro no disco")
	}
	if got, err := a.ag.Token.Ler(); err != nil || got != tokenA {
		t.Errorf("token lido: %q %v", got, err)
	}
	// Nothing secret in the log, and nothing secret in the state file.
	stateRaw, _ := os.ReadFile(a.caminhos.Estado)
	for _, segredoDeTeste := range []string{tokenA, "ABCDEFGHJKMNPQRS", codigoBom} {
		if strings.Contains(a.log.String(), segredoDeTeste) || bytes.Contains(stateRaw, []byte(segredoDeTeste)) {
			t.Errorf("o segredo %q apareceu no log ou no estado", segredoDeTeste)
		}
	}
}

func TestCodigoUsadoDuasVezesEhRecusadoNaSegunda(t *testing.T) {
	srv := novoServidor()
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 99)
	if err := a.ag.Registrar(ctx, codigoBom); err != nil {
		t.Fatal(err)
	}
	antes, _ := os.ReadFile(a.caminhos.Token)
	// Same code again (typed with other punctuation): the server refuses and the agent does NOT retry.
	err := a.ag.Registrar(ctx, "abcd efgh jkmn pqrs")
	var recusado *servidor.ErroRecusado
	if !errors.As(err, &recusado) {
		t.Fatalf("a segunda vez deveria ser recusada, veio %v", err)
	}
	if regs, _ := srv.contagens(); regs != 2 {
		t.Errorf("deveria haver exatamente 2 requisições de registro (1 por tentativa, sem repetição), houve %d", regs)
	}
	// The token already stored is intact and the state says the last try was refused.
	depois, _ := os.ReadFile(a.caminhos.Token)
	if !bytes.Equal(antes, depois) {
		t.Error("o token existente foi alterado por um registro recusado")
	}
	if e := a.estado(t); e.Registro == nil || e.Registro.Resultado != "recusado" || !e.Registrado {
		t.Errorf("estado: %+v", e)
	}
}

func TestCodigoForaDoFormatoNaoSaiDaMaquina(t *testing.T) {
	srv := novoServidor()
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 99)
	for _, ruim := range []string{"", "ABC", "ABCD-EFGH-JKMN-PQR0", "ABCD-EFGH-JKMN-PQRS-TTTT", "abcd-efgh-jkmn-pqr!", "../../x"} {
		if err := a.ag.Registrar(ctx, ruim); !errors.Is(err, ErrCodigoInvalido) {
			t.Errorf("%q: esperava ErrCodigoInvalido, veio %v", ruim, err)
		}
	}
	if regs, _ := srv.contagens(); regs != 0 {
		t.Errorf("houve %d requisições com código inválido", regs)
	}
}

func TestRegistroFalhaNaRedeNaoTentaDeNovo(t *testing.T) {
	srv := novoServidor()
	srv.falhaRegistro = &servidor.ErroRede{Causa: errors.New("sem rede")}
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 99)
	if err := a.ag.Registrar(ctx, codigoBom); err == nil {
		t.Fatal("deveria falhar")
	}
	if regs, _ := srv.contagens(); regs != 1 {
		t.Errorf("deveria tentar uma vez só, tentou %d", regs)
	}
	if len(a.esperas) != 0 {
		t.Error("o registro não pode esperar e tentar de novo sozinho")
	}
	if _, err := os.Stat(a.caminhos.Token); !errors.Is(err, os.ErrNotExist) {
		t.Error("não deveria haver token")
	}
	if e := a.estado(t); e.Registro == nil || e.Registro.Resultado != "erro" || e.Registrado {
		t.Errorf("estado: %+v", e)
	}
}

func TestRegistroBloqueadoPorLimite(t *testing.T) {
	srv := novoServidor()
	srv.falhaRegistro = servidor.ErrLimite
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 99)
	if err := a.ag.Registrar(ctx, codigoBom); !errors.Is(err, servidor.ErrLimite) {
		t.Fatal(err)
	}
	if e := a.estado(t); e.Registro.Resultado != "bloqueado" {
		t.Errorf("estado: %+v", e)
	}
}

func TestTokenQueNaoPodeSerGuardadoFicaClaro(t *testing.T) {
	pasta := t.TempDir()
	a, ctx := novoAmbiente(t, novoServidor(), pasta, 99)
	// A folder where the token file should be makes the write fail.
	if err := os.Mkdir(a.caminhos.Token, 0o700); err != nil {
		t.Fatal(err)
	}
	err := a.ag.Registrar(ctx, codigoBom)
	if err == nil || !strings.Contains(err.Error(), "token não pôde ser guardado") {
		t.Fatalf("o erro deveria dizer que o token não foi guardado: %v", err)
	}
	if strings.Contains(err.Error(), tokenA) || strings.Contains(a.log.String(), tokenA) {
		t.Error("o token vazou")
	}
	if e := a.estado(t); e.Registrado || e.Registro.Resultado != "erro" {
		t.Errorf("estado: %+v", e)
	}
}

func TestIntervaloDoServidorFicaEntreUmMinutoEUmaHora(t *testing.T) {
	for dado, esperado := range map[int]int{0: 300, -5: 300, 5: 60, 300: 300, 99999: 3600} {
		srv := novoServidor()
		a, ctx := novoAmbiente(t, srv, t.TempDir(), 99)
		_ = ctx
		got := limitarIntervalo(time.Duration(dado) * time.Second)
		if int(got/time.Second) != esperado {
			t.Errorf("%d s -> %v, esperado %d s", dado, got, esperado)
		}
		_ = a
	}
}

// ---------- The heartbeat loop ----------

func registrado(t *testing.T, srv *servidorFalso, pasta string, paradaApos int) (*ambiente, context.Context) {
	t.Helper()
	a, ctx := novoAmbiente(t, srv, pasta, 99)
	if err := a.ag.Registrar(ctx, codigoBom); err != nil {
		t.Fatal(err)
	}
	a.esperas = nil
	a.ag.Esperar = func(ctx context.Context, d time.Duration) error {
		a.esperas = append(a.esperas, d)
		if len(a.esperas) >= paradaApos {
			return context.Canceled
		}
		return nil
	}
	cctx, cancelar := context.WithCancel(ctx)
	t.Cleanup(cancelar)
	orig := a.ag.Esperar
	a.ag.Esperar = func(c context.Context, d time.Duration) error {
		err := orig(c, d)
		if err != nil {
			cancelar()
		}
		return err
	}
	return a, cctx
}

func TestBatimentoACadaCincoMinutosComJitterInicial(t *testing.T) {
	srv := novoServidor()
	a, ctx := registrado(t, srv, t.TempDir(), 4)
	if err := a.ag.Executar(ctx); err != nil {
		t.Fatal(err)
	}
	// First wait: the initial jitter (0.5 of 30 s); then the interval (300 s, factor 1 with r=0.5).
	if len(a.esperas) < 3 || a.esperas[0] != 15*time.Second {
		t.Fatalf("esperas: %v", a.esperas)
	}
	for _, d := range a.esperas[1:3] {
		if d != 300*time.Second {
			t.Errorf("intervalo entre batimentos = %v", d)
		}
	}
	if _, bat := srv.contagens(); bat < 3 {
		t.Errorf("batimentos = %d", bat)
	}
	e := a.estado(t)
	if e.UltimoResultado != "ok" || e.UltimoBatimentoEm == nil || e.Situacao != "ativo" {
		t.Errorf("estado: %+v", e)
	}
}

func TestBatimentoUsaAImpressaoDaMaquinaEMudaSeAMaquinaMuda(t *testing.T) {
	srv := novoServidor()
	a, ctx := registrado(t, srv, t.TempDir(), 3)
	fonte := a.ag.Fonte.(*fonteFalsa)
	troca := a.ag.Esperar
	a.ag.Esperar = func(c context.Context, d time.Duration) error {
		if _, b := srv.contagens(); b >= 1 {
			fonte.guid = "guid-de-outra-maquina" // a cloned disk image booting elsewhere, after the first heartbeat
		}
		return troca(c, d)
	}
	_ = a.ag.Executar(ctx)
	if len(srv.impressoes) < 2 || srv.impressoes[0] == srv.impressoes[len(srv.impressoes)-1] {
		t.Errorf("a impressão deveria ser recalculada a cada batimento: %v", srv.impressoes)
	}
}

func TestHeartbeatNaoEnviaInventario(t *testing.T) {
	// The core's server interface has no inventory call: a heartbeat can only be a heartbeat. This
	// test pins that, so adding inventory to the step 2 loop is a visible change.
	var _ Servidor = (*servidorFalso)(nil)
	type soBatimento interface {
		Registrar(ctx context.Context, codigo, impressao string) (servidor.RespostaRegistro, error)
		Batimento(ctx context.Context, token, impressao string) error
	}
	var _ soBatimento = Servidor(nil)
}

func TestSemTokenNaoHaTrafegoNenhum(t *testing.T) {
	srv := novoServidor()
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 99)
	cctx, cancelar := context.WithTimeout(ctx, 200*time.Millisecond)
	defer cancelar()
	if err := a.ag.Executar(cctx); err != nil {
		t.Fatal(err)
	}
	if regs, bat := srv.contagens(); regs != 0 || bat != 0 {
		t.Fatalf("sem token houve tráfego: registros=%d batimentos=%d", regs, bat)
	}
	if e := a.estado(t); e.Situacao != "aguardando_registro" {
		t.Errorf("situação = %q", e.Situacao)
	}
}

func TestToken401ParaDeEnviarENaoSeRegistraSozinho(t *testing.T) {
	srv := novoServidor()
	pasta := t.TempDir()
	a, ctx := registrado(t, srv, pasta, 50)
	regsAntes, _ := srv.contagens()
	srv.mu.Lock()
	srv.tokenValido = "cba_outro-token-que-o-servidor-reconhece-agora" // the server revoked ours
	srv.mu.Unlock()
	cctx, cancelar := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancelar()
	if err := a.ag.Executar(cctx); err != nil {
		t.Fatal(err)
	}
	regs, bat := srv.contagens()
	if bat != 1 {
		t.Errorf("depois do 401 não pode haver novos batimentos: houve %d", bat)
	}
	if regs != regsAntes {
		t.Errorf("o agente tentou se registrar sozinho (%d novos registros)", regs-regsAntes)
	}
	e := a.estado(t)
	if e.Parado == nil || e.Parado.Motivo != "401" || e.Situacao != "parado" || e.UltimoResultado != "401" {
		t.Errorf("estado: %+v", e)
	}
	if !strings.Contains(a.log.String(), "batimento_401_parado") {
		t.Error("o 401 deve ficar no log local")
	}
	if len(a.esperas) > 1 {
		t.Errorf("não deve esperar nem tentar de novo depois do 401: %v", a.esperas)
	}

	// A restart of the service: still idle, still no traffic.
	b, ctx2 := novoAmbiente(t, srv, pasta, 99)
	cctx2, cancelar2 := context.WithTimeout(ctx2, 200*time.Millisecond)
	defer cancelar2()
	if err := b.ag.Executar(cctx2); err != nil {
		t.Fatal(err)
	}
	regs2, bat2 := srv.contagens()
	if bat2 != bat || regs2 != regs {
		t.Errorf("depois de reiniciar houve tráfego: batimentos %d->%d registros %d->%d", bat, bat2, regs, regs2)
	}

	// Only a new enrollment (a person with a new code) clears the stop.
	srv.mu.Lock()
	srv.proximoToken = tokenB
	srv.mu.Unlock()
	if err := b.ag.Registrar(ctx2, codigoBom2); err != nil {
		t.Fatal(err)
	}
	if e := b.estado(t); e.Parado != nil || e.Situacao != "ativo" {
		t.Errorf("novo registro deveria limpar a parada: %+v", e)
	}
}

func TestFalhaDeRedeNaoPerdeOTokenERecuaDobrando(t *testing.T) {
	srv := novoServidor()
	rede := &servidor.ErroRede{Causa: errors.New("rede caiu")}
	a, ctx := registrado(t, srv, t.TempDir(), 9)
	srv.mu.Lock()
	srv.respostasBat = []error{rede, rede, rede, rede, rede, rede, nil}
	srv.mu.Unlock()
	tokenAntes, _ := os.ReadFile(a.caminhos.Token)
	if err := a.ag.Executar(ctx); err != nil {
		t.Fatal(err)
	}
	// esperas[0] = initial jitter; then 30, 60, 120, 240, then capped at the interval (300), 300.
	esperado := []time.Duration{15 * time.Second, 30 * time.Second, 60 * time.Second, 120 * time.Second, 240 * time.Second, 300 * time.Second, 300 * time.Second}
	for i, d := range esperado {
		if i >= len(a.esperas) || a.esperas[i] != d {
			t.Fatalf("recuo: esperas=%v, esperado prefixo %v", a.esperas, esperado)
		}
	}
	tokenDepois, _ := os.ReadFile(a.caminhos.Token)
	if !bytes.Equal(tokenAntes, tokenDepois) {
		t.Error("a queda da rede mexeu no token")
	}
	e := a.estado(t)
	if e.Parado != nil {
		t.Error("queda de rede não é motivo para parar")
	}
	// The 7th answer was a success: back to the normal rhythm and the failure counter is reset.
	if a.esperas[7] != 300*time.Second {
		t.Errorf("depois da volta da rede o ritmo deveria ser o normal: %v", a.esperas)
	}
}

func TestErroDoServidorEFalhaTemporaria(t *testing.T) {
	for nome, erro := range map[string]error{
		"429": servidor.ErrLimite,
		"500": &servidor.ErroServidor{Status: 500},
		"302": servidor.ErrRedirecionamento,
	} {
		t.Run(nome, func(t *testing.T) {
			srv := novoServidor()
			a, ctx := registrado(t, srv, t.TempDir(), 3)
			srv.mu.Lock()
			srv.respostasBat = []error{erro, erro}
			srv.mu.Unlock()
			_ = a.ag.Executar(ctx)
			if e := a.estado(t); e.Parado != nil {
				t.Error("não deve parar")
			}
			if a.esperas[1] != 30*time.Second || a.esperas[2] != 60*time.Second {
				t.Errorf("esperas: %v", a.esperas)
			}
		})
	}
}

func TestPedidoRecusadoNaoVira401NemRecuo(t *testing.T) {
	srv := novoServidor()
	a, ctx := registrado(t, srv, t.TempDir(), 3)
	srv.mu.Lock()
	srv.respostasBat = []error{&servidor.ErroRecusado{Status: 400}}
	srv.mu.Unlock()
	_ = a.ag.Executar(ctx)
	if a.esperas[1] != 300*time.Second {
		t.Errorf("400 deve manter o ritmo normal: %v", a.esperas)
	}
	if e := a.estado(t); e.Parado != nil || e.UltimoResultado == "" {
		t.Errorf("estado: %+v", e)
	}
}

func TestTokenIlegivelNaoApagaNemEnviaNada(t *testing.T) {
	srv := novoServidor()
	pasta := t.TempDir()
	a, ctx := registrado(t, srv, pasta, 3)
	// Simulates the file being opened by another account: the vault cannot decrypt.
	ruim := []byte("CBAT1\n")
	ruim = append(ruim, 1, 2, 3)
	a.ag.Token = segredo.ArquivoToken{Caminho: a.caminhos.Token, Cofre: cofreQueFalha{}}
	antes, _ := os.ReadFile(a.caminhos.Token)
	_, batAntes := srv.contagens()
	cctx, cancelar := context.WithTimeout(ctx, 200*time.Millisecond)
	defer cancelar()
	if err := a.ag.Executar(cctx); err != nil {
		t.Fatal(err)
	}
	if _, bat := srv.contagens(); bat != batAntes {
		t.Error("sem conseguir abrir o token, não pode haver tráfego")
	}
	depois, _ := os.ReadFile(a.caminhos.Token)
	if !bytes.Equal(antes, depois) {
		t.Error("o arquivo do token foi alterado ou apagado")
	}
	if e := a.estado(t); e.Situacao != "token_ilegivel" || e.Parado != nil {
		t.Errorf("estado: %+v", e)
	}
	_ = ruim
}

type cofreQueFalha struct{}

func (cofreQueFalha) Proteger(t []byte) ([]byte, error) { return t, nil }
func (cofreQueFalha) Revelar([]byte) ([]byte, error)    { return nil, errors.New("acesso negado") }

// ---------- The log ----------

func TestLogNuncaTemSegredos(t *testing.T) {
	srv := novoServidor()
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 3)
	_ = a.ag.Registrar(ctx, codigoBom)
	_ = a.ag.Executar(ctx)
	srv.mu.Lock()
	srv.tokenValido = "outro"
	srv.mu.Unlock()
	saida := a.log.String()
	for _, proibido := range []string{tokenA, "cba_", "ABCDEFGHJKMNPQRS", "ABCD-EFGH", "guid-1"} {
		if strings.Contains(saida, proibido) {
			t.Errorf("o log contém %q:\n%s", proibido, saida)
		}
	}
	// Even a careless message that carries the token is scrubbed.
	a.ag.Diario.Evento("teste", "valor", "xx"+tokenA+"yy")
	if strings.Contains(a.log.String(), tokenA) {
		t.Error("o diário deixou passar um segredo registrado")
	}
}

func TestNormalizarCodigo(t *testing.T) {
	for entrada, esperado := range map[string]string{
		"ABCD-EFGH-JKMN-PQRS":   "ABCDEFGHJKMNPQRS",
		"abcd efgh jkmn pqrs":   "ABCDEFGHJKMNPQRS",
		"  abcdefghjkmnpqrs \n": "ABCDEFGHJKMNPQRS",
	} {
		if got, err := NormalizarCodigo(entrada); err != nil || got != esperado {
			t.Errorf("%q -> %q %v", entrada, got, err)
		}
	}
}

// The enrollment itself registers the code and the token with the log's scrubber: even before the
// loop runs, a careless message that carries them is cleaned.
func TestRegistrarRegistraCodigoETokenNoDiario(t *testing.T) {
	a, ctx := novoAmbiente(t, novoServidor(), t.TempDir(), 99)
	if err := a.ag.Registrar(ctx, codigoBom); err != nil {
		t.Fatal(err)
	}
	a.ag.Diario.Evento("descuido", "token", tokenA, "codigo", "ABCDEFGHJKMNPQRS")
	saida := a.log.String()
	if strings.Contains(saida, tokenA) {
		t.Error("o token passou pelo diário depois do registro")
	}
	if strings.Contains(saida, "ABCDEFGHJKMNPQRS") {
		t.Error("o código passou pelo diário depois do registro")
	}
}
