// Package nucleo is the agent's behavior, with no operating-system details: enroll with a code,
// keep the token protected, send the heartbeat, and stop for good (until a person enrolls it again)
// when the server says the token is not recognized.
//
// The heartbeat never carries inventory. The inventory (step 3) goes out only when it changed
// (inventario.go).
package nucleo

import (
	"context"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"os"
	"strings"
	"sync"
	"time"

	"cybertec/agente/internal/config"
	"cybertec/agente/internal/diario"
	"cybertec/agente/internal/estado"
	"cybertec/agente/internal/eventos"
	"cybertec/agente/internal/fila"
	"cybertec/agente/internal/impressao"
	"cybertec/agente/internal/inventario"
	"cybertec/agente/internal/segredo"
	"cybertec/agente/internal/servidor"
)

// Servidor is what the core needs from the HTTP client.
type Servidor interface {
	Registrar(ctx context.Context, codigo, impressao string) (servidor.RespostaRegistro, error)
	Implantar(ctx context.Context, codigo, nome, impressao string) (servidor.RespostaRegistro, error)
	Batimento(ctx context.Context, token, impressao string) error
	Identidade(ctx context.Context, token, impressao string) (string, error)
	Inventario(ctx context.Context, token, impressao, chave string, coletadoEm time.Time, dados []byte) (bool, error)
}

// Tokens stores the token protected (segredo.ArquivoToken).
type Tokens interface {
	Gravar(token string) error
	Ler() (string, error)
}

const (
	// IntervaloPadrao is the heartbeat interval until the server says otherwise.
	IntervaloPadrao = 300 * time.Second
	intervaloMin    = 60 * time.Second
	intervaloMax    = 3600 * time.Second
	// BaseRecuo is the first wait after a failure; it doubles up to the heartbeat interval.
	BaseRecuo = 30 * time.Second
	// JitterInicial spreads the first heartbeats of many machines that start together.
	JitterInicial = 30 * time.Second
)

// Agente is the agent's core.
type Agente struct {
	Servidor Servidor
	Token    Tokens
	Fonte    impressao.Fonte
	Caminhos config.Caminhos
	Diario   *diario.Diario
	Versao   string
	// Coletor reads the machine. nil = no inventory (the heartbeat still works).
	Coletor inventario.Coletor
	// CofreFila protects the key of the offline queue (DPAPI in production). nil = a queue in memory only.
	CofreFila segredo.Cofre
	// Atualizacao is the self-update (stage 5, step 6). The zero value is off.
	Atualizacao ConfigAtualizacao
	// Acoes is the remote actions (stage 5, step 8). The zero value is off.
	Acoes ConfigAcoes
	// Saude is the privileged half of the machine health, read by the executor once a day. The zero value is off.
	Saude ConfigSaude
	// AtalhoPc keeps the desktop shortcut "Abrir chamado" with a fresh link to the portal of this computer (docs/acesso-pelo-pc.md).
	// The zero value is off.
	AtalhoPc ConfigAtalhoPc
	// Eventos keeps the codes of the problems of this machine until the server takes them (diagnosis, 2026-11-15). nil = off.
	Eventos *eventos.Fila
	// NomeDoComputador is the name sent when the machine is deployed by a customer code. nil = the host name of the system.
	NomeDoComputador func() (string, error)

	// Replaceable in tests.
	Agora     func() time.Time
	Esperar   func(ctx context.Context, d time.Duration) error
	Aleatorio func() float64
	NovaChave func() string

	mu sync.Mutex

	// State of the inventory cycle (in memory; what must survive a restart is in estado.json).
	fila              *fila.Fila
	ultimaColeta      time.Time
	ultimaVerificacao inventario.Verificacao
	temVerificacao    bool
	// ultimoPedidoDeSaude is when the executor was last asked for the health reading.
	ultimoPedidoDeSaude time.Time
}

func (a *Agente) agora() time.Time {
	if a.Agora != nil {
		return a.Agora()
	}
	return time.Now()
}

func (a *Agente) esperar(ctx context.Context, d time.Duration) error {
	if a.Esperar != nil {
		return a.Esperar(ctx, d)
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

func (a *Agente) aleatorio() float64 {
	if a.Aleatorio != nil {
		return a.Aleatorio()
	}
	return rand.Float64()
}

// atualizarEstado loads, changes and saves the state file under a lock.
func (a *Agente) atualizarEstado(f func(*estado.Estado)) {
	a.mu.Lock()
	defer a.mu.Unlock()
	e, _ := estado.Carregar(a.Caminhos.Estado)
	f(&e)
	if err := estado.Salvar(a.Caminhos.Estado, e); err != nil {
		a.Diario.Evento("estado_nao_gravado")
	}
}

// ---------- Enrollment ----------

// alfabeto is the installation code alphabet (no 0/O, 1/I/L), the same as the server's.
const alfabeto = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

// PrefixoImplantacao starts a deployment code (IMPL-XXXX-XXXX-XXXX-XXXX). The installation alphabet has no "I", so the two kinds of
// code can never be mistaken for one another.
const PrefixoImplantacao = "IMPL"

// ErrCodigoInvalido is a code that cannot be right: it is not even sent.
var ErrCodigoInvalido = errors.New("o código de instalação não parece certo: confira os 16 caracteres")

// ErrCodigoImplantacaoInvalido is the same for a deployment code.
var ErrCodigoImplantacaoInvalido = errors.New("o código de implantação não parece certo: confira os 16 caracteres depois de IMPL")

// NormalizarCodigo accepts the code as a person types it (dashes, spaces, lower case). An installation code comes back as its 16
// characters; a deployment code comes back as "IMPL" followed by its 16 characters (EhCodigoImplantacao tells them apart).
func NormalizarCodigo(bruto string) (string, error) {
	s := strings.ToUpper(strings.NewReplacer("-", "", " ", "").Replace(strings.TrimSpace(bruto)))
	erro, tamanho := ErrCodigoInvalido, 16
	if strings.HasPrefix(s, PrefixoImplantacao) {
		erro, tamanho = ErrCodigoImplantacaoInvalido, 16+len(PrefixoImplantacao)
	}
	if len(s) != tamanho {
		return "", erro
	}
	for _, r := range strings.TrimPrefix(s, PrefixoImplantacao) {
		if !strings.ContainsRune(alfabeto, r) {
			return "", erro
		}
	}
	return s, nil
}

// EhCodigoImplantacao says whether a normalized code is a deployment code.
func EhCodigoImplantacao(normalizado string) bool {
	return strings.HasPrefix(normalizado, PrefixoImplantacao)
}

// tamanhoMaximoNome is how much of the computer name is sent (the server keeps 120 characters).
const tamanhoMaximoNome = 120

func (a *Agente) nomeDoComputador() string {
	var nome string
	var err error
	if a.NomeDoComputador != nil {
		nome, err = a.NomeDoComputador()
	} else {
		nome, err = os.Hostname()
	}
	if err != nil {
		return ""
	}
	nome = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, nome)
	letras := []rune(strings.TrimSpace(nome))
	if len(letras) > tamanhoMaximoNome {
		letras = letras[:tamanhoMaximoNome]
	}
	return string(letras)
}

// Registrar enrolls the agent with a single-use installation code, or deploys it with a customer's deployment code (IMPL...; the
// machine is created by the server and waits for the team). It makes ONE request: there is no retry (the code is used up by the
// first try) and no automatic new try later. On any failure the token that already exists, if any, is left untouched.
func (a *Agente) Registrar(ctx context.Context, bruto string) error {
	codigo, err := NormalizarCodigo(bruto)
	if err != nil {
		a.registrouResultado("recusado")
		a.Diario.Evento("registro_codigo_fora_do_formato")
		return err
	}
	a.Diario.Segredo(codigo)

	imp, err := impressao.Calcular(a.Fonte)
	if err != nil {
		a.registrouResultado("erro")
		a.Diario.Evento("registro_sem_impressao")
		return err
	}
	var resp servidor.RespostaRegistro
	if EhCodigoImplantacao(codigo) {
		resp, err = a.Servidor.Implantar(ctx, strings.TrimPrefix(codigo, PrefixoImplantacao), a.nomeDoComputador(), imp)
	} else {
		resp, err = a.Servidor.Registrar(ctx, codigo, imp)
	}
	if err != nil {
		var recusado *servidor.ErroRecusado
		switch {
		case errors.Is(err, servidor.ErrCodigoEsgotado):
			a.registrouResultado("esgotado")
			a.Diario.Evento("registro_codigo_esgotado")
		case errors.As(err, &recusado):
			a.registrouResultado("recusado")
			a.Diario.Evento("registro_recusado", "status", fmt.Sprint(recusado.Status))
		case errors.Is(err, servidor.ErrLimite):
			a.registrouResultado("bloqueado")
			a.Diario.Evento("registro_bloqueado")
		default:
			a.registrouResultado("erro")
			a.Diario.Evento("registro_falhou", "tipo", tipoDoErro(err))
		}
		return err
	}
	a.Diario.Segredo(resp.Token)
	if err := a.Token.Gravar(resp.Token); err != nil {
		// The server has already used the code and made the agent, but the token could not be kept:
		// a new code is needed. Said clearly, never silently.
		a.registrouResultado("erro")
		a.Diario.Evento("registro_token_nao_gravado")
		return fmt.Errorf("o servidor aceitou o código, mas o token não pôde ser guardado: %w", err)
	}
	intervalo := limitarIntervalo(time.Duration(resp.IntervaloBatimentoSegundos) * time.Second)
	// What waited in the queue belongs to the old agent: it is not sent under the new one.
	a.limparFila()
	a.atualizarEstado(func(e *estado.Estado) {
		e.Registrado = true
		e.IntervaloBatimentoSegundos = int(intervalo / time.Second)
		e.Parado = nil
		e.Situacao = "ativo"
		e.UltimoResultado = ""
		// A new enrollment is a new agent: it sends its first full inventory.
		e.Inventario = nil
		e.Registro = &estado.Registro{Resultado: "ok", Em: a.agora().UTC(), Pendente: resp.Pendente}
	})
	if resp.Pendente {
		a.Diario.Evento("registro_ok_pendente")
	} else {
		a.Diario.Evento("registro_ok")
	}
	return nil
}

func (a *Agente) registrouResultado(resultado string) {
	a.atualizarEstado(func(e *estado.Estado) {
		e.Registro = &estado.Registro{Resultado: resultado, Em: a.agora().UTC()}
	})
}

func limitarIntervalo(d time.Duration) time.Duration {
	if d <= 0 {
		return IntervaloPadrao
	}
	return min(max(d, intervaloMin), intervaloMax)
}

func tipoDoErro(err error) string {
	var rede *servidor.ErroRede
	var srv *servidor.ErroServidor
	var resp *servidor.ErroResposta
	switch {
	case errors.As(err, &rede) && servidor.ErroDeCertificado(err):
		return "certificado"
	case errors.As(err, &rede):
		return "rede"
	case errors.As(err, &srv):
		return "servidor"
	case errors.As(err, &resp):
		return "resposta"
	case errors.Is(err, servidor.ErrRedirecionamento):
		return "redirecionamento"
	default:
		return "outro"
	}
}

// ---------- The heartbeat loop ----------

// Executar runs until ctx ends. Without a token, or after a 401, it sends NOTHING and waits.
func (a *Agente) Executar(ctx context.Context) error {
	e, _ := estado.Carregar(a.Caminhos.Estado)
	if e.Parado != nil {
		// A 401 in a previous run: stay idle across restarts. Only a new enrollment clears this.
		a.atualizarEstado(func(e *estado.Estado) { e.Situacao = "parado" })
		a.Diario.Evento("agente_parado", "motivo", e.Parado.Motivo)
		return a.ocioso(ctx)
	}
	token, err := a.Token.Ler()
	if err != nil {
		situacao, evento := "token_ilegivel", "token_ilegivel"
		if errors.Is(err, segredo.ErrSemToken) {
			situacao, evento = "aguardando_registro", "aguardando_registro"
		}
		a.atualizarEstado(func(e *estado.Estado) { e.Situacao = situacao })
		a.Diario.Evento(evento)
		return a.ocioso(ctx)
	}
	a.Diario.Segredo(token)
	intervalo := IntervaloPadrao
	if e.IntervaloBatimentoSegundos > 0 {
		intervalo = limitarIntervalo(time.Duration(e.IntervaloBatimentoSegundos) * time.Second)
	}
	a.atualizarEstado(func(e *estado.Estado) { e.Situacao = "ativo" })
	a.Diario.Evento("agente_iniciado", "versao", a.Versao)

	if err := a.esperar(ctx, time.Duration(a.aleatorio()*float64(JitterInicial))); err != nil {
		return nil
	}
	// The remote actions wait for work on their own connection, next to the heartbeat (only when the switch is on).
	go a.cicloAcoes(ctx, token)
	// The shortcut "Abrir chamado" always holds a fresh link: the person opens the portal of THIS machine, with nothing typed.
	go a.cicloAtalhoPc(ctx, token)
	falhas := 0
	for {
		imp, err := impressao.Calcular(a.Fonte)
		if err == nil {
			err = a.Servidor.Batimento(ctx, token, imp)
		}
		if ctx.Err() != nil {
			return nil
		}
		var espera time.Duration
		switch {
		case err == nil:
			falhas = 0
			agora := a.agora().UTC()
			a.atualizarEstado(func(e *estado.Estado) {
				e.UltimoBatimentoEm = &agora
				e.UltimoResultado = "ok"
				e.Situacao = "ativo"
			})
			a.Diario.Evento("batimento_ok")
			// The inventory only goes after a heartbeat that worked, and only when it changed.
			if a.cicloInventario(ctx, token, imp) {
				return a.ocioso(ctx)
			}
			// The id of this machine, once (for the desktop shortcut).
			a.cicloIdentidade(ctx, token, imp)
			// Who uses this computer, once (typed at the installation).
			a.cicloPessoas(ctx, token, imp)
			// Then the self-update: report what the updater left and, if the switch is on and it is time, ask for a version.
			a.cicloAtualizacao(ctx, token, imp)
			// The problems of this cycle (and the ones that happened while the server could not be reached) go last, so they carry the cycle.
			a.cicloEventos(ctx, token, imp)
			if ctx.Err() != nil {
				return nil
			}
			espera = comJitter(intervalo, 0.1, a.aleatorio())
		case errors.Is(err, servidor.ErrNaoAutorizado):
			// Stop for good: no more requests, no enrollment by itself.
			a.marcarParado("401")
			a.Diario.Evento("batimento_401_parado")
			return a.ocioso(ctx)
		default:
			var recusado *servidor.ErroRecusado
			if errors.As(err, &recusado) {
				// The same body would be refused again: it is a defect of the agent, not a moment of the
				// network. Log it and keep the normal rhythm.
				a.atualizarEstado(func(e *estado.Estado) { e.UltimoResultado = "recusado" })
				a.Diario.Evento("batimento_recusado", "status", fmt.Sprint(recusado.Status))
				espera = comJitter(intervalo, 0.1, a.aleatorio())
				break
			}
			falhas++
			espera = comJitter(recuo(falhas, intervalo), 0.2, a.aleatorio())
			a.atualizarEstado(func(e *estado.Estado) { e.UltimoResultado = "falha" })
			a.Diario.Evento("batimento_falhou", "tipo", tipoDoErro(err), "tentativa", fmt.Sprint(falhas))
			// The machine is still read while the server cannot be reached (nothing is sent): see cicloSemRede.
			a.cicloSemRede()
		}
		if err := a.esperar(ctx, espera); err != nil {
			return nil
		}
	}
}

// ocioso waits for the end without any network activity.
func (a *Agente) ocioso(ctx context.Context) error {
	<-ctx.Done()
	return nil
}

// recuo is the exponential wait after the nth failure: BaseRecuo, 2x, 4x... up to the interval.
func recuo(falhas int, intervalo time.Duration) time.Duration {
	d := time.Duration(float64(BaseRecuo) * math.Pow(2, float64(falhas-1)))
	if d <= 0 || d > intervalo {
		return intervalo
	}
	return d
}

// comJitter spreads a wait by +/- fraction.
func comJitter(d time.Duration, fracao, r float64) time.Duration {
	return time.Duration(float64(d) * (1 - fracao + 2*fracao*r))
}
