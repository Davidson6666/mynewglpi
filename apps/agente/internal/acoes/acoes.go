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

	"cybertec/agente/internal/ajustes"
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
	// RenomearComputador changes the Windows name of the computer (2026-10-30). The ONE action that carries a text from the server;
	// the text is checked by NomeValido here, by the API and by the database.
	RenomearComputador = "renomear_computador"
)

// Catalogo is the whole list.
var Catalogo = []string{ImpressoraReiniciar, ImpressoraLimpar, RedeDNS, RedeRenovarIP, LimparTemporarios, Reiniciar, GerarNfo, RenomearComputador,
	CorrecaoRapida, CorrecaoProfunda, RedeRedefinir, WindowsUpdateBuscar, ServicoParar, ServicoIniciar, ServicoReiniciar, ProgramaDesinstalar,
	MedirTemperatura, PapelDeParedeAplicar, PapelDeParedeLer, AjusteAplicar, AjusteDesfazer, AjusteLer}

// PalavraAgora is the third start word of the executor when the restart is "now, without warning".
const PalavraAgora = "agora"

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

// Pedido is one action to run. ID is the server's id (a UUID); Prazo only matters for a restart. NomeNovo and ReiniciarDepois only
// exist for RenomearComputador.
type Pedido struct {
	ID              string `json:"id"`
	Acao            string `json:"acao"`
	Prazo           int    `json:"prazoSegundos,omitempty"`
	NomeNovo        string `json:"nomeNovo,omitempty"`
	ReiniciarDepois bool   `json:"reiniciarDepois,omitempty"`
	// Agora asks to restart at once, with no countdown (David, 2026-11-06). Only the restart and the rename with restart take it. A Prazo
	// of 0 alone still means "the usual warning".
	Agora bool `json:"agora,omitempty"`
	// Alvo is the service or the program of the four actions that take one (2026-11-05). It is only a lookup key for the executor: it is
	// never run, and it is checked here, by the API and by the database.
	Alvo string `json:"alvo,omitempty"`
	// The wallpaper (2026-11-06, only PapelDeParedeAplicar): how the picture fills the screen, and the SHA-256 and size of the picture the agent
	// downloads for this action. The picture itself is never in the request.
	Estilo        string `json:"estilo,omitempty"`
	ImagemSHA256  string `json:"imagemSha256,omitempty"`
	ImagemTamanho int64  `json:"imagemTamanho,omitempty"`
}

// Resultado is what goes back to the server: the outcome, a short code of what happened (never a path or a message of the
// system) and, for the cleanups, the numbers.
type Resultado struct {
	Resultado string           `json:"resultado"`
	Codigo    string           `json:"codigo"`
	Numeros   map[string]int64 `json:"numeros,omitempty"`
	// Detalhes is a short list of texts, only for the update search (the titles Windows Update gave). Cleaned and limited by
	// textosDeDetalhe; no other action fills it.
	Detalhes []string `json:"detalhes,omitempty"`
}

var formatoID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// ErrForaDoCatalogo is an action the agent does not know: it is refused, never guessed.
var ErrForaDoCatalogo = errors.New("ação fora do catálogo")

// ErrComputadorEmDominio is what the system work of a rename answers for a computer that belongs to a domain (it would need the
// credentials of the domain, which the agent never has): the action fails with its own code.
var ErrComputadorEmDominio = errors.New("computador em domínio")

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

// NomeValido says whether the text is a computer name this system accepts: 1 to 15 letters, digits or hyphen, never a hyphen at the
// start or at the end, and not only digits. Stricter than Windows on purpose: nothing but a plain name can reach the system.
func NomeValido(n string) bool {
	if len(n) < 1 || len(n) > 15 {
		return false
	}
	soDigitos := true
	for i := 0; i < len(n); i++ {
		c := n[i]
		letra := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
		digito := c >= '0' && c <= '9'
		hifen := c == '-'
		if !letra && !digito && !hifen {
			return false
		}
		if hifen && (i == 0 || i == len(n)-1) {
			return false
		}
		if !digito {
			soDigitos = false
		}
	}
	return !soDigitos
}

// Validar checks a request before anything runs and fills the default warning time of a restart.
func Validar(p Pedido) (Pedido, error) {
	if !formatoID.MatchString(p.ID) {
		return p, ErrPedidoInvalido
	}
	if !NoCatalogo(p.Acao) {
		return p, ErrForaDoCatalogo
	}
	if p.Acao != RenomearComputador && (p.NomeNovo != "" || p.ReiniciarDepois) {
		return p, ErrPedidoInvalido
	}
	if err := validarPapel(p); err != nil {
		return p, err
	}
	if ComAlvo(p.Acao) {
		alvo, err := validarAlvo(p.Acao, p.Alvo)
		if err != nil {
			return p, err
		}
		p.Alvo = alvo
	} else if p.Alvo != "" {
		return p, ErrPedidoInvalido
	}
	if p.Acao == RenomearComputador && !NomeValido(p.NomeNovo) {
		return p, ErrPedidoInvalido
	}
	reinicia := p.Acao == Reiniciar || (p.Acao == RenomearComputador && p.ReiniciarDepois)
	if p.Agora && (!reinicia || p.Prazo != 0) {
		return p, ErrPedidoInvalido
	}
	if reinicia {
		if p.Agora {
			p.Prazo = 0
		} else {
			if p.Prazo == 0 {
				p.Prazo = PrazoReiniciarPadrao
			}
			if p.Prazo < PrazoReiniciarMin || p.Prazo > PrazoReiniciarMax {
				return p, ErrPedidoInvalido
			}
		}
	} else {
		p.Prazo = 0
	}
	return p, nil
}

// Argumentos is how the agent hands a request to the executor service: three fixed words, as start arguments of the service
// (kept by the service manager, never in a file). The rename adds two more: the new name and 0 or 1 for the restart afterwards.
// DeArgumentos is the other side.
func Argumentos(p Pedido) []string {
	if p.Acao == PapelDeParedeAplicar {
		return argumentosDoPapel(p)
	}
	prazo := strconv.Itoa(p.Prazo)
	if p.Agora {
		prazo = PalavraAgora
	}
	args := []string{p.ID, p.Acao, prazo}
	if ComAlvo(p.Acao) {
		args = append(args, p.Alvo)
	}
	if p.Acao == RenomearComputador {
		reiniciar := "0"
		if p.ReiniciarDepois {
			reiniciar = "1"
		}
		args = append(args, p.NomeNovo, reiniciar)
	}
	return args
}

// DeArgumentos rebuilds and validates the request in the executor. Exactly three words, or five for the rename: anything else is refused.
func DeArgumentos(args []string) (Pedido, error) {
	if len(args) >= 2 && args[1] == PapelDeParedeAplicar {
		return deArgumentosDoPapel(args)
	}
	if len(args) != 3 && len(args) != 4 && len(args) != 5 {
		return Pedido{}, ErrPedidoInvalido
	}
	// Three words, or four for the actions that take a target (the fourth is the target), or five for the rename.
	if len(args) == 4 && !ComAlvo(args[1]) {
		return Pedido{}, ErrPedidoInvalido
	}
	p := Pedido{ID: args[0], Acao: args[1]}
	if args[2] == PalavraAgora {
		p.Agora = true
	} else {
		prazo, err := strconv.Atoi(args[2])
		if err != nil {
			return Pedido{}, ErrPedidoInvalido
		}
		p.Prazo = prazo
	}
	if len(args) == 4 {
		p.Alvo = args[3]
	}
	if len(args) == 5 {
		if args[1] != RenomearComputador || (args[4] != "0" && args[4] != "1") {
			return Pedido{}, ErrPedidoInvalido
		}
		p.NomeNovo = args[3]
		p.ReiniciarDepois = args[4] == "1"
	}
	return Validar(p)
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
	// RenomearComputador sets the Windows name of the computer; it only takes effect after a restart. A computer that belongs to a domain
	// answers ErrComputadorEmDominio.
	RenomearComputador(nome string) error
	// CorrecaoRapida cleans the temporary files (older than 24 h), the DNS cache, the recycle bins of all profiles and the download cache
	// of Windows Update. It returns how many files and bytes it removed.
	CorrecaoRapida() (arquivos, bytes int64, err error)
	// CorrecaoProfunda is CorrecaoRapida plus DISM, SFC and CHKDSK (read only); the numbers are the exit codes of the three programs.
	CorrecaoProfunda() (numeros map[string]int64, err error)
	// RedefinirRede resets Winsock and the IP stack (a restart is needed for it to take full effect).
	RedefinirRede() error
	// BuscarAtualizacoes asks Windows Update what is waiting for this machine (it installs and downloads nothing) and returns it.
	BuscarAtualizacoes() (Atualizacoes, error)
	// ControlarServico starts, stops or restarts the service of this name, through the service manager (never an external program).
	ControlarServico(acao, nome string) error
	// DesinstalarPrograma uninstalls the program of this display name without a window, using what the machine itself declares for it.
	DesinstalarPrograma(nome string) error
	// MedirTemperatura reads the processor temperature in degrees Celsius; ErrSemTemperatura when the computer does not report it.
	MedirTemperatura() (celsius int64, err error)
	// TrocarPapel puts the picture of the action `id` (already downloaded by the agent, checked against this SHA-256) as the wallpaper of the
	// user who is logged in, in the style given. It answers CodigoTrocado, CodigoNinguemLogado or CodigoImagemInvalida; any other failure is
	// the error.
	TrocarPapel(id, estilo, sha256 string) (codigo string, err error)
	// LerPapel reads the wallpaper of the user who is logged in (the type, the name of the file and the style; never the picture).
	LerPapel() (PapelAtual, error)
	// AplicarAjuste and DesfazerAjuste apply or undo the tweak of this id (an id of the fixed catalog of internal/ajustes); LerAjustes reads
	// the state of every tweak. Nothing else is ever done for a tweak.
	AplicarAjuste(id string) (ajustes.Estado, error)
	DesfazerAjuste(id string) (ajustes.Estado, error)
	LerAjustes() (map[string]ajustes.Estado, error)
}

// CaminhoDoNfo is where the .nfo of an action is written: the "nfo" folder inside the data folder of the agent, named by the id of
// the action. An id that is not a UUID is refused (it goes into a file name, so nothing else is accepted).
func CaminhoDoNfo(pastaDados, id string) (string, error) {
	if !formatoID.MatchString(id) {
		return "", ErrPedidoInvalido
	}
	return filepath.Join(pastaDados, "nfo", id+".nfo"), nil
}

// MensagemReinicioRenomear is the warning of Windows when the restart comes after a rename.
const MensagemReinicioRenomear = "A equipe de suporte da Cybertec trocou o nome deste computador e vai reiniciá-lo. Salve o que estiver aberto."

// MensagemReinicio is what the person at the machine reads in the warning of Windows.
const MensagemReinicio = "A equipe de suporte da Cybertec vai reiniciar este computador. Salve o que estiver aberto."

// IdadeMinimaTemporarios: only files older than this are removed (a program may be using a newer one).
const IdadeMinimaTemporarios = 24

// Executar runs one validated request on the system and says how it went. It never panics on a system failure: the failure is
// the result.
func Executar(p Pedido, s Sistema) Resultado {
	p, err := Validar(p)
	if errors.Is(err, ErrAlvoProtegido) {
		return Resultado{Resultado: ResultadoRecusada, Codigo: "protegido"}
	}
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
		if p.Agora {
			return Resultado{Resultado: ResultadoOK, Codigo: "reiniciando", Numeros: map[string]int64{"prazoSegundos": 0}}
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
	case CorrecaoRapida, CorrecaoProfunda, RedeRedefinir, WindowsUpdateBuscar, ServicoParar, ServicoIniciar, ServicoReiniciar,
		ProgramaDesinstalar, MedirTemperatura:
		return executarReparo(p, s)
	case PapelDeParedeAplicar:
		return resultadoDoPapel(s.TrocarPapel(p.ID, p.Estilo, p.ImagemSHA256))
	case PapelDeParedeLer:
		return resultadoDaLeituraDoPapel(s.LerPapel())
	case AjusteAplicar, AjusteDesfazer, AjusteLer:
		return executarAjuste(p, s)
	case RenomearComputador:
		if err := s.RenomearComputador(p.NomeNovo); err != nil {
			if errors.Is(err, ErrComputadorEmDominio) {
				return Resultado{Resultado: ResultadoFalhou, Codigo: "dominio"}
			}
			return Resultado{Resultado: ResultadoFalhou, Codigo: "renomear"}
		}
		if !p.ReiniciarDepois {
			return Resultado{Resultado: ResultadoOK, Codigo: "renomeado"}
		}
		// The name is set; only the restart may fail now, and that is still a success with its own code.
		if err := s.AgendarReinicio(p.Prazo, MensagemReinicioRenomear); err != nil {
			return Resultado{Resultado: ResultadoOK, Codigo: "renomeado_sem_reinicio"}
		}
		return Resultado{Resultado: ResultadoOK, Codigo: "renomeado", Numeros: map[string]int64{"prazoSegundos": int64(p.Prazo)}}
	}
	return Resultado{Resultado: ResultadoRecusada, Codigo: "fora_do_catalogo"}
}
