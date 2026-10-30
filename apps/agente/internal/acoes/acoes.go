// Package acoes is the catalog of remote actions (stage 5, step 8; docs/etapa-5.md "Passo 8") and the pure rules around it. The
// server never sends a command: it sends the CODE of one of these actions and, for some, a number (the warning time before a
// restart). Anything that is not exactly on this list is refused before anything runs. The system work is done by the executor
// service (internal/servico), which accepts the same list and nothing else.
package acoes

import (
	"errors"
	"path/filepath"
	"regexp"
	"strconv"
)

// The codes of the actions. The same words are in packages/shared/src/acoes-remotas.ts.
const (
	ImpressoraReiniciar = "impressora_reiniciar"
	ImpressoraLimpar    = "impressora_limpar_fila"
	RedeDNS             = "rede_limpar_dns"
	RedeRenovarIP       = "rede_renovar_ip"
	LimparTemporarios   = "limpar_temporarios"
	Reiniciar           = "reiniciar"
	// GerarNfo is the msinfo32 report (.nfo) of the machine (2026-10-30). The executor runs msinfo32.exe with fixed arguments; see
	// internal/servico/msinfo_windows.go, the one place allowed to start a program.
	GerarNfo = "gerar_nfo"
)

// Catalogo is the whole list.
var Catalogo = []string{ImpressoraReiniciar, ImpressoraLimpar, RedeDNS, RedeRenovarIP, LimparTemporarios, Reiniciar, GerarNfo}

// The warning before a restart: 1 to 30 minutes, 5 when not said.
const (
	PrazoReiniciarPadrao = 300
	PrazoReiniciarMin    = 60
	PrazoReiniciarMax    = 1800
)

// The results the agent reports.
const (
	ResultadoOK       = "concluida"
	ResultadoFalhou   = "falhou"
	ResultadoRecusada = "recusada"
)

// Pedido is one action to run. ID is the server's id (a UUID); Prazo only matters for a restart.
type Pedido struct {
	ID    string `json:"id"`
	Acao  string `json:"acao"`
	Prazo int    `json:"prazoSegundos,omitempty"`
}

// Resultado is what goes back to the server: the outcome, a short code of what happened (never a path or a message of the
// system) and, for the cleanups, the numbers.
type Resultado struct {
	Resultado string           `json:"resultado"`
	Codigo    string           `json:"codigo"`
	Numeros   map[string]int64 `json:"numeros,omitempty"`
}

var formatoID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// ErrForaDoCatalogo is an action the agent does not know: it is refused, never guessed.
var ErrForaDoCatalogo = errors.New("ação fora do catálogo")

// ErrPedidoInvalido is an id or a warning time out of shape.
var ErrPedidoInvalido = errors.New("pedido fora do formato")

// IDValido says whether the id has the shape of a UUID (it goes into a URL and a file name, so nothing else is accepted).
func IDValido(id string) bool { return formatoID.MatchString(id) }

// NoCatalogo says whether the code is one of the actions.
func NoCatalogo(acao string) bool {
	for _, a := range Catalogo {
		if a == acao {
			return true
		}
	}
	return false
}

// Validar checks a request before anything runs and fills the default warning time of a restart.
func Validar(p Pedido) (Pedido, error) {
	if !formatoID.MatchString(p.ID) {
		return p, ErrPedidoInvalido
	}
	if !NoCatalogo(p.Acao) {
		return p, ErrForaDoCatalogo
	}
	if p.Acao == Reiniciar {
		if p.Prazo == 0 {
			p.Prazo = PrazoReiniciarPadrao
		}
		if p.Prazo < PrazoReiniciarMin || p.Prazo > PrazoReiniciarMax {
			return p, ErrPedidoInvalido
		}
	} else {
		p.Prazo = 0
	}
	return p, nil
}

// Argumentos is how the agent hands a request to the executor service: three fixed words, as start arguments of the service
// (kept by the service manager, never in a file). DeArgumentos is the other side.
func Argumentos(p Pedido) []string {
	return []string{p.ID, p.Acao, strconv.Itoa(p.Prazo)}
}

// DeArgumentos rebuilds and validates the request in the executor. Anything else than exactly three words is refused.
func DeArgumentos(args []string) (Pedido, error) {
	if len(args) != 3 {
		return Pedido{}, ErrPedidoInvalido
	}
	prazo, err := strconv.Atoi(args[2])
	if err != nil {
		return Pedido{}, ErrPedidoInvalido
	}
	return Validar(Pedido{ID: args[0], Acao: args[1], Prazo: prazo})
}

// Sistema is the system work of each action, implemented by the executor on Windows and by a fake in the tests.
type Sistema interface {
	ReiniciarSpooler(limparFila bool) (arquivosRemovidos int64, err error)
	LimparDNS() error
	RenovarIP() (adaptadores int64, err error)
	LimparTemporarios(idadeMinimaHoras int) (arquivos, bytes int64, err error)
	AgendarReinicio(prazoSegundos int, mensagem string) error
	// GerarNfo makes the msinfo32 file of the action `id` in the folder of the agent and returns its size. The path is built by the
	// implementation (CaminhoDoNfo), never received from the server.
	GerarNfo(id string) (bytes int64, err error)
}

// CaminhoDoNfo is where the .nfo of an action is written: the "nfo" folder inside the data folder of the agent, named by the id of
// the action. An id that is not a UUID is refused (it goes into a file name, so nothing else is accepted).
func CaminhoDoNfo(pastaDados, id string) (string, error) {
	if !formatoID.MatchString(id) {
		return "", ErrPedidoInvalido
	}
	return filepath.Join(pastaDados, "nfo", id+".nfo"), nil
}

// MensagemReinicio is what the person at the machine reads in the warning of Windows.
const MensagemReinicio = "A equipe de suporte da Cybertec vai reiniciar este computador. Salve o que estiver aberto."

// IdadeMinimaTemporarios: only files older than this are removed (a program may be using a newer one).
const IdadeMinimaTemporarios = 24

// Executar runs one validated request on the system and says how it went. It never panics on a system failure: the failure is
// the result.
func Executar(p Pedido, s Sistema) Resultado {
	p, err := Validar(p)
	if err != nil {
		return Resultado{Resultado: ResultadoRecusada, Codigo: "fora_do_catalogo"}
	}
	switch p.Acao {
	case ImpressoraReiniciar, ImpressoraLimpar:
		n, err := s.ReiniciarSpooler(p.Acao == ImpressoraLimpar)
		if err != nil {
			return Resultado{Resultado: ResultadoFalhou, Codigo: "spooler"}
		}
		if p.Acao == ImpressoraLimpar {
			return Resultado{Resultado: ResultadoOK, Codigo: "ok", Numeros: map[string]int64{"arquivos": n}}
		}
		return Resultado{Resultado: ResultadoOK, Codigo: "ok"}
	case RedeDNS:
		if err := s.LimparDNS(); err != nil {
			return Resultado{Resultado: ResultadoFalhou, Codigo: "dns"}
		}
		return Resultado{Resultado: ResultadoOK, Codigo: "ok"}
	case RedeRenovarIP:
		n, err := s.RenovarIP()
		if err != nil {
			return Resultado{Resultado: ResultadoFalhou, Codigo: "ip"}
		}
		return Resultado{Resultado: ResultadoOK, Codigo: "ok", Numeros: map[string]int64{"adaptadores": n}}
	case LimparTemporarios:
		arquivos, bytes, err := s.LimparTemporarios(IdadeMinimaTemporarios)
		if err != nil && arquivos == 0 {
			return Resultado{Resultado: ResultadoFalhou, Codigo: "temporarios"}
		}
		return Resultado{Resultado: ResultadoOK, Codigo: "ok", Numeros: map[string]int64{"arquivos": arquivos, "bytes": bytes}}
	case Reiniciar:
		if err := s.AgendarReinicio(p.Prazo, MensagemReinicio); err != nil {
			return Resultado{Resultado: ResultadoFalhou, Codigo: "reinicio"}
		}
		return Resultado{Resultado: ResultadoOK, Codigo: "agendado", Numeros: map[string]int64{"prazoSegundos": int64(p.Prazo)}}
	case GerarNfo:
		n, err := s.GerarNfo(p.ID)
		if err != nil {
			return Resultado{Resultado: ResultadoFalhou, Codigo: "msinfo"}
		}
		if n <= 0 {
			return Resultado{Resultado: ResultadoFalhou, Codigo: "msinfo_vazio"}
		}
		return Resultado{Resultado: ResultadoOK, Codigo: "gerado", Numeros: map[string]int64{"bytes": n}}
	}
	return Resultado{Resultado: ResultadoRecusada, Codigo: "fora_do_catalogo"}
}
