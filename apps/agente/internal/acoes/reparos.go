package acoes

import (
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// Repairs, service control, uninstall and temperature (David, 2026-11-05; docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md).
// Everything in this file is pure: it decides what is allowed and turns what the registry says into a plan. The system work is done by
// the executor service (internal/servico), which never runs a text that came from the server.

// The codes of the new actions. The same words are in packages/shared/src/acoes-remotas.ts (a test keeps them equal).
const (
	CorrecaoRapida      = "correcao_rapida"
	CorrecaoProfunda    = "correcao_profunda"
	RedeRedefinir       = "rede_redefinir"
	WindowsUpdateBuscar = "windows_update_buscar"
	ServicoParar        = "servico_parar"
	ServicoIniciar      = "servico_iniciar"
	ServicoReiniciar    = "servico_reiniciar"
	ProgramaDesinstalar = "programa_desinstalar"
	MedirTemperatura    = "medir_temperatura"
)

// ComAlvo says whether the action carries a target (the name of a service or of a program).
func ComAlvo(acao string) bool {
	switch acao {
	case ServicoParar, ServicoIniciar, ServicoReiniciar, ProgramaDesinstalar, AjusteAplicar, AjusteDesfazer:
		return true
	}
	return false
}

var (
	// ErrAlvoProtegido is a service or a program that is never touched.
	ErrAlvoProtegido = errors.New("alvo protegido")

	ErrServicoNaoExiste      = errors.New("serviço não existe")
	ErrJaEstavaNoEstado      = errors.New("já estava no estado pedido")
	ErrServicoComDependentes = errors.New("serviço com dependentes rodando")

	ErrProgramaNaoEncontrado      = errors.New("programa não encontrado")
	ErrProgramaAmbiguo            = errors.New("mais de um programa com esse nome")
	ErrSemDesinstalacaoSilenciosa = errors.New("sem desinstalação silenciosa")
	ErrDesinstalacaoSemResposta   = errors.New("o desinstalador não terminou no prazo")
	// ErrReinicioPendente is a successful uninstall that asks for a restart (msiexec 3010).
	ErrReinicioPendente = errors.New("reinício pendente")

	// ErrSemTemperatura: the computer does not report the processor temperature.
	ErrSemTemperatura = errors.New("o computador não informa a temperatura")
)

// ErroComCodigo is a failure of the system that carries the code Windows gave (an HRESULT). The code goes back to the server as a NUMBER
// (never as a text), so the technician can tell why something failed.
type ErroComCodigo struct{ Codigo uint32 }

func (e *ErroComCodigo) Error() string { return "falha do sistema" }

// ServicosProtegidos are never started, stopped or restarted: the essentials of Windows and the remote access. The agent's own services
// (name starting with "cybertec") and the AnyDesk ones (starting with "anydesk") are protected by prefix. Compared without case. The same
// list is in packages/shared/src/acoes-remotas.ts.
var ServicosProtegidos = []string{
	"RpcSs", "RpcEptMapper", "DcomLaunch", "LSM", "Winlogon", "EventLog", "Schedule", "Dhcp", "Dnscache", "WinDefend", "WdNisSvc",
	"WdFilter", "Sense", "SecurityHealthService", "wscsvc", "mpssvc", "BFE", "CryptSvc", "SamSs", "lsass", "ProfSvc", "PlugPlay", "Power",
	"gpsvc", "nsi", "TrustedInstaller", "AnyDesk",
}

// ServicosSoReiniciar may be restarted but not stopped (David, 2026-11-05).
var ServicosSoReiniciar = []string{"wuauserv"}

// ProgramasProtegidos are patterns (case-insensitive) of programs that are never uninstalled: the agent, the remote access (the team's
// way in), the protection that is part of Windows and the corporate endpoint protection of the customer. Third-party consumer
// antivirus are NOT here since 2026-11-06 (David: an Avast that does nothing only takes space; the Windows Defender takes over). The
// same patterns are in packages/shared/src/acoes-remotas.ts (a test keeps them equal).
var ProgramasProtegidos = []string{
	"cybertec", "anydesk", `\bdefender\b`, "windows security", "seguran[cç]a do windows", "crowdstrike", "sentinelone", "cortex xdr",
}

var programasProtegidos = func() []*regexp.Regexp {
	var r []*regexp.Regexp
	for _, p := range ProgramasProtegidos {
		r = append(r, regexp.MustCompile("(?i)"+p))
	}
	return r
}()

var formatoServico = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,80}$`)

// maxNomeDoPrograma is how long a program name may be, in characters.
const maxNomeDoPrograma = 200

// ServicoProtegido says whether this service must not be touched by this action.
func ServicoProtegido(acao, nome string) bool {
	baixo := strings.ToLower(nome)
	for _, s := range ServicosProtegidos {
		if strings.ToLower(s) == baixo {
			return true
		}
	}
	if strings.HasPrefix(baixo, "cybertec") || strings.HasPrefix(baixo, "anydesk") {
		return true
	}
	if acao == ServicoParar {
		for _, s := range ServicosSoReiniciar {
			if strings.ToLower(s) == baixo {
				return true
			}
		}
	}
	return false
}

// ProgramaProtegido says whether this program is the agent, the remote access or the antivirus.
func ProgramaProtegido(nome string) bool {
	for _, r := range programasProtegidos {
		if r.MatchString(nome) {
			return true
		}
	}
	return false
}

// validarAlvo checks the target of an action that takes one and returns it trimmed.
func validarAlvo(acao, alvo string) (string, error) {
	if acao == AjusteAplicar || acao == AjusteDesfazer {
		return validarAjuste(alvo)
	}
	alvo = strings.TrimSpace(alvo)
	if alvo == "" {
		return "", ErrPedidoInvalido
	}
	if acao == ProgramaDesinstalar {
		if !utf8.ValidString(alvo) || utf8.RuneCountInString(alvo) > maxNomeDoPrograma {
			return "", ErrPedidoInvalido
		}
		for _, r := range alvo {
			if unicode.IsControl(r) {
				return "", ErrPedidoInvalido
			}
		}
		if ProgramaProtegido(alvo) {
			return "", ErrAlvoProtegido
		}
		return alvo, nil
	}
	if !formatoServico.MatchString(alvo) {
		return "", ErrPedidoInvalido
	}
	if ServicoProtegido(acao, alvo) {
		return "", ErrAlvoProtegido
	}
	return alvo, nil
}

// ---------- waits ----------

const (
	prazoPadraoDoExecutor        = 15 * time.Minute
	prazoDaCorrecaoProfunda      = 65 * time.Minute
	prazoDaEsperaDaProfunda      = 70 * time.Minute
	prazoDaEsperaDoNfo           = 13 * time.Minute
	prazoDaEsperaPadrao          = 3 * time.Minute
	prazoDaEsperaDaDesinstalacao = 12 * time.Minute
	// A search of Windows Update can take a few minutes against a slow update source.
	prazoDaEsperaDaBusca = 10 * time.Minute
	// PrazoDoLimiteDaDesinstalacao is how long the executor lets an uninstaller work before it ends it.
	PrazoDoLimiteDaDesinstalacao = 10 * time.Minute
	// The Windows tweaks (2026-11-21): removing packages and turning optional features on can take many minutes (the .NET Framework 3.5
	// may download from Windows Update). The reading goes through PowerShell for the packages and features, so it waits a bit longer.
	prazoDoExecutorDosAjustes = 28 * time.Minute
	prazoDaEsperaDosAjustes   = 30 * time.Minute
	prazoDaEsperaDaLeitura    = 5 * time.Minute
)

// PrazoDoExecutor is the hard limit of the executor service for this action (it stops itself when it passes).
func PrazoDoExecutor(acao string) time.Duration {
	if acao == CorrecaoProfunda {
		return prazoDaCorrecaoProfunda
	}
	if acao == AjusteAplicar || acao == AjusteDesfazer {
		return prazoDoExecutorDosAjustes
	}
	return prazoPadraoDoExecutor
}

// PrazoDaEsperaDoAgente is how long the agent waits for the executor's result: always longer than the executor's own limit, and
// shorter than what the server waits before calling the action lost (75 minutes for the deep repair, 15 for the others).
func PrazoDaEsperaDoAgente(acao string) time.Duration {
	switch acao {
	case CorrecaoProfunda:
		return prazoDaEsperaDaProfunda
	case GerarNfo:
		return prazoDaEsperaDoNfo
	case ProgramaDesinstalar:
		return prazoDaEsperaDaDesinstalacao
	case WindowsUpdateBuscar:
		return prazoDaEsperaDaBusca
	case AjusteAplicar, AjusteDesfazer:
		return prazoDaEsperaDosAjustes
	case AjusteLer:
		return prazoDaEsperaDaLeitura
	}
	return prazoDaEsperaPadrao
}

// ---------- the uninstall plan ----------

// Desinstalador is what the registry says about one installed program (only the fields the plan needs).
type Desinstalador struct {
	// Chave is the name of the key under Uninstall: the product code (a GUID in braces) for an MSI program.
	Chave                string
	UninstallString      string
	QuietUninstallString string
	// MSI is the WindowsInstaller marker of the key.
	MSI bool
}

// The kinds of plan.
const (
	PlanoNenhum     = 0
	PlanoMSI        = 1
	PlanoSilencioso = 2
)

// Plano is what the executor may run to uninstall a program. For PlanoMSI: msiexec.exe /x <Produto> /qn /norestart, built by the
// executor from the product code ONLY. For PlanoSilencioso: the program the program itself declared, with the arguments it declared.
type Plano struct {
	Tipo       int
	Produto    string
	Programa   string
	Argumentos []string
}

var (
	formatoProduto   = regexp.MustCompile(`^\{[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}\}$`)
	pastaDeProgramas = regexp.MustCompile(`(?i)^[A-Za-z]:\\(Program Files|Program Files \(x86\)|Program Files \(Arm\))\\`)
)

// Programs that are never run as an uninstaller, whatever the path says: shells, interpreters and the loaders that run anything.
var naoSaoDesinstaladores = map[string]bool{
	"cmd.exe": true, "powershell.exe": true, "pwsh.exe": true, "wscript.exe": true, "cscript.exe": true, "mshta.exe": true,
	"rundll32.exe": true, "regsvr32.exe": true, "msiexec.exe": true, "sh.exe": true, "bash.exe": true, "wmic.exe": true,
}

func ehMsiexec(comando string) bool {
	partes := SepararLinhaDeComando(comando)
	if len(partes) == 0 {
		return false
	}
	return strings.EqualFold(nomeDoArquivo(partes[0]), "msiexec.exe")
}

func nomeDoArquivo(caminho string) string {
	if i := strings.LastIndexAny(caminho, `\/`); i >= 0 {
		return caminho[i+1:]
	}
	return caminho
}

// PlanoDeDesinstalacao decides how a program may be uninstalled without a window: an MSI program through msiexec with its product code,
// or the silent uninstall the program declares (QuietUninstallString) when it is in Program Files (where only administrators write;
// ProgramData is NOT accepted, because ordinary users can create and change folders in it) and is a plain .exe. Anything else
// (no silent form, a shell, a script, a relative path, a pipe or a redirect) gives PlanoNenhum: the action is refused.
func PlanoDeDesinstalacao(d Desinstalador) Plano {
	if d.MSI || ehMsiexec(d.UninstallString) || ehMsiexec(d.QuietUninstallString) {
		if formatoProduto.MatchString(d.Chave) {
			return Plano{Tipo: PlanoMSI, Produto: strings.ToUpper(d.Chave)}
		}
		return Plano{}
	}
	quieto := strings.TrimSpace(d.QuietUninstallString)
	if quieto == "" || strings.ContainsAny(quieto, "&|<>^%`;") {
		return Plano{}
	}
	partes := SepararLinhaDeComando(quieto)
	if len(partes) == 0 {
		return Plano{}
	}
	programa := partes[0]
	if !pastaDeProgramas.MatchString(programa) || !strings.HasSuffix(strings.ToLower(programa), ".exe") ||
		naoSaoDesinstaladores[strings.ToLower(nomeDoArquivo(programa))] {
		return Plano{}
	}
	for _, seg := range strings.Split(programa, `\`) {
		if seg == ".." || seg == "." {
			return Plano{}
		}
	}
	return Plano{Tipo: PlanoSilencioso, Programa: programa, Argumentos: partes[1:]}
}

// SepararLinhaDeComando splits a command line the way Windows does for ordinary cases: blanks separate, double quotes group and are
// removed. A line with an unbalanced quote gives nil.
func SepararLinhaDeComando(linha string) []string {
	var partes []string
	var atual strings.Builder
	dentro, temAtual := false, false
	for _, r := range linha {
		switch {
		case r == '"':
			dentro = !dentro
			temAtual = true
		case (r == ' ' || r == '\t') && !dentro:
			if temAtual {
				partes = append(partes, atual.String())
				atual.Reset()
				temAtual = false
			}
		default:
			atual.WriteRune(r)
			temAtual = true
		}
	}
	if dentro {
		return nil
	}
	if temAtual {
		partes = append(partes, atual.String())
	}
	return partes
}

// executarReparo runs the repair, service, uninstall and temperature actions and turns each outcome into a result code. A text of the
// system never goes into the result.
func executarReparo(p Pedido, s Sistema) Resultado {
	ok := func(codigo string, numeros map[string]int64) Resultado {
		return Resultado{Resultado: ResultadoOK, Codigo: codigo, Numeros: numeros}
	}
	falhou := func(codigo string) Resultado { return Resultado{Resultado: ResultadoFalhou, Codigo: codigo} }
	recusada := func(codigo string) Resultado { return Resultado{Resultado: ResultadoRecusada, Codigo: codigo} }
	switch p.Acao {
	case CorrecaoRapida:
		arquivos, bytes, err := s.CorrecaoRapida()
		if err != nil && arquivos == 0 {
			return falhou("limpeza")
		}
		return ok("ok", map[string]int64{"arquivos": arquivos, "bytes": bytes})
	case CorrecaoProfunda:
		numeros, err := s.CorrecaoProfunda()
		if err != nil {
			return falhou("reparo")
		}
		for _, k := range []string{"dism", "sfc", "chkdsk"} {
			if numeros[k] != 0 {
				return ok("com_avisos", numeros)
			}
		}
		return ok("ok", numeros)
	case RedeRedefinir:
		if err := s.RedefinirRede(); err != nil {
			return falhou("rede")
		}
		return ok("reinicio_pendente", nil)
	case WindowsUpdateBuscar:
		a, err := s.BuscarAtualizacoes()
		if err != nil {
			var comCodigo *ErroComCodigo
			if errors.As(err, &comCodigo) {
				return Resultado{Resultado: ResultadoFalhou, Codigo: "busca", Numeros: map[string]int64{"hresult": int64(comCodigo.Codigo)}}
			}
			return falhou("busca")
		}
		reinicio := int64(0)
		if a.ReinicioPendente {
			reinicio = 1
		}
		r := ok("em_dia", map[string]int64{
			"pendentes": a.Pendentes, "criticas": a.Criticas, "importantes": a.Importantes, "drivers": a.Drivers,
			"baixadas": a.Baixadas, "reinicioPendente": reinicio,
		})
		if a.Pendentes > 0 {
			r.Codigo = "com_pendentes"
		}
		r.Detalhes = textosDeDetalhe(a.Titulos)
		return r
	case ServicoParar, ServicoIniciar, ServicoReiniciar:
		switch err := s.ControlarServico(p.Acao, p.Alvo); {
		case err == nil:
			return ok("ok", nil)
		case errors.Is(err, ErrJaEstavaNoEstado):
			return ok("ja_estava", nil)
		case errors.Is(err, ErrServicoNaoExiste):
			return falhou("servico_nao_existe")
		case errors.Is(err, ErrServicoComDependentes):
			return falhou("tem_dependentes")
		case errors.Is(err, ErrAlvoProtegido):
			return recusada("protegido")
		default:
			return falhou("servico")
		}
	case ProgramaDesinstalar:
		switch err := s.DesinstalarPrograma(p.Alvo); {
		case err == nil:
			return ok("desinstalado", nil)
		case errors.Is(err, ErrReinicioPendente):
			return ok("reinicio_pendente", nil)
		case errors.Is(err, ErrProgramaNaoEncontrado):
			return falhou("nao_encontrado")
		case errors.Is(err, ErrProgramaAmbiguo):
			return recusada("ambiguo")
		case errors.Is(err, ErrSemDesinstalacaoSilenciosa):
			return recusada("sem_silenciosa")
		case errors.Is(err, ErrAlvoProtegido):
			return recusada("protegido")
		case errors.Is(err, ErrDesinstalacaoSemResposta):
			return falhou("desinstalacao_sem_resposta")
		default:
			return falhou("desinstalacao")
		}
	case MedirTemperatura:
		c, err := s.MedirTemperatura()
		if errors.Is(err, ErrSemTemperatura) {
			return ok("sem_informacao", nil)
		}
		if err != nil {
			var comCodigo *ErroComCodigo
			if errors.As(err, &comCodigo) {
				return Resultado{Resultado: ResultadoFalhou, Codigo: "temperatura", Numeros: map[string]int64{"hresult": int64(comCodigo.Codigo)}}
			}
			return falhou("temperatura")
		}
		return ok("ok", map[string]int64{"temperaturaC": c})
	}
	return recusada("fora_do_catalogo")
}

// ValidarAlvo checks the target of an action that takes one (format and protected lists) and returns it trimmed. The executor calls it
// again before touching anything, whatever came before.
func ValidarAlvo(acao, alvo string) (string, error) {
	if !ComAlvo(acao) {
		return "", ErrPedidoInvalido
	}
	return validarAlvo(acao, alvo)
}
