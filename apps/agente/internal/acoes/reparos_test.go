package acoes

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// Repairs, service control, uninstall and temperature (David, 2026-11-05; docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md).

var novasAcoes = []string{CorrecaoRapida, CorrecaoProfunda, RedeRedefinir, WindowsUpdateBuscar, ServicoParar, ServicoIniciar,
	ServicoReiniciar, ProgramaDesinstalar, MedirTemperatura}

func TestAsAcoesNovasEstaoNoCatalogoComOMesmoNomeDoServidor(t *testing.T) {
	bruto, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "packages", "shared", "src", "acoes-remotas.ts"))
	if err != nil {
		t.Fatal(err)
	}
	ts := string(bruto)
	for _, a := range novasAcoes {
		if !NoCatalogo(a) {
			t.Errorf("%s não está no catálogo", a)
		}
		if !strings.Contains(ts, "'"+a+"',") {
			t.Errorf("%s não está em packages/shared/src/acoes-remotas.ts", a)
		}
	}
	// The same size of catalog on both sides.
	bloco := regexp.MustCompile(`(?s)export const ACOES_REMOTAS = \[(.*?)\] as const`).FindStringSubmatch(ts)
	if bloco == nil {
		t.Fatal("não achei a lista ACOES_REMOTAS")
	}
	if n := len(regexp.MustCompile(`'[a-z_0-9]+'`).FindAllString(bloco[1], -1)); n != len(Catalogo) {
		t.Errorf("o servidor tem %d ações e o agente %d", n, len(Catalogo))
	}
}

// The protected lists are written twice (TypeScript for the server, Go for the agent): this keeps them equal.
func TestAsListasProtegidasSaoAsMesmasDoServidor(t *testing.T) {
	bruto, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "packages", "shared", "src", "acoes-remotas.ts"))
	if err != nil {
		t.Fatal(err)
	}
	ts := string(bruto)
	pegar := func(nome string) string {
		m := regexp.MustCompile(`(?s)export const ` + nome + `[^=]*= \[(.*?)\];`).FindStringSubmatch(ts)
		if m == nil {
			t.Fatalf("não achei %s no servidor", nome)
		}
		return m[1]
	}
	// services
	var doServidor []string
	for _, m := range regexp.MustCompile(`'([A-Za-z0-9_.-]+)'`).FindAllStringSubmatch(pegar("SERVICOS_PROTEGIDOS"), -1) {
		doServidor = append(doServidor, m[1])
	}
	do := append([]string(nil), ServicosProtegidos...)
	sort.Strings(doServidor)
	sort.Strings(do)
	if strings.Join(do, ",") != strings.Join(doServidor, ",") {
		t.Errorf("serviços protegidos diferentes:\n agente:   %v\n servidor: %v", do, doServidor)
	}
	// only restart
	var soReiniciar []string
	for _, m := range regexp.MustCompile(`'([A-Za-z0-9_.-]+)'`).FindAllStringSubmatch(pegar("SERVICOS_SO_REINICIAR"), -1) {
		soReiniciar = append(soReiniciar, m[1])
	}
	if strings.Join(soReiniciar, ",") != strings.Join(ServicosSoReiniciar, ",") {
		t.Errorf("serviços que só reiniciam diferentes: %v e %v", ServicosSoReiniciar, soReiniciar)
	}
	// programs: the same regular expressions, as text
	var programas []string
	for _, m := range regexp.MustCompile(`/(.+?)/i`).FindAllStringSubmatch(pegar("PROGRAMAS_PROTEGIDOS"), -1) {
		programas = append(programas, m[1])
	}
	if strings.Join(programas, "\n") != strings.Join(ProgramasProtegidos, "\n") {
		t.Errorf("programas protegidos diferentes:\n agente:   %q\n servidor: %q", ProgramasProtegidos, programas)
	}
}

func TestValidarAlvoDeServicoEPrograma(t *testing.T) {
	ok := func(acao, alvo string) bool {
		_, err := Validar(Pedido{ID: idBom, Acao: acao, Alvo: alvo})
		return err == nil
	}
	for _, a := range []string{ServicoParar, ServicoIniciar, ServicoReiniciar} {
		if !ok(a, "Spooler") || !ok(a, "Fax_1.x-2") {
			t.Errorf("%s: um serviço comum devia valer", a)
		}
		for _, ruim := range []string{"", "a b", "x;calc", "../x", "$(id)", strings.Repeat("a", 81), "x\ny", `"x"`} {
			if ok(a, ruim) {
				t.Errorf("%s: %q devia ser recusado", a, ruim)
			}
		}
	}
	if !ok(ProgramaDesinstalar, "Google Chrome") || !ok(ProgramaDesinstalar, "Zoom (64-bit) 5.17") || !ok(ProgramaDesinstalar, "Ação & Cia ©") {
		t.Error("um programa comum devia valer")
	}
	for _, ruim := range []string{"", "   ", strings.Repeat("x", 201), "a\x00b", "a\nb", "a\x07b", "\xff\xfe"} {
		if ok(ProgramaDesinstalar, ruim) {
			t.Errorf("programa %q devia ser recusado", ruim)
		}
	}
	// The target belongs only to those four actions.
	for _, a := range []string{CorrecaoRapida, Reiniciar, GerarNfo, MedirTemperatura, RenomearComputador} {
		if _, err := Validar(Pedido{ID: idBom, Acao: a, Alvo: "Spooler", NomeNovo: map[bool]string{true: "PC-1"}[a == RenomearComputador]}); err == nil {
			t.Errorf("%s não leva alvo", a)
		}
	}
}

func TestNaoMexeNoEssencialNemNoAgenteNemNoAcessoRemoto(t *testing.T) {
	for _, s := range []string{"RpcSs", "rpcss", "DcomLaunch", "EventLog", "WinDefend", "mpssvc", "Dnscache", "CybertecAgente", "CybertecExecutor", "AnyDesk", "AnyDeskMSI"} {
		for _, a := range []string{ServicoParar, ServicoIniciar, ServicoReiniciar} {
			if _, err := Validar(Pedido{ID: idBom, Acao: a, Alvo: s}); !errors.Is(err, ErrAlvoProtegido) {
				t.Errorf("%s %s devia ser protegido, deu %v", a, s, err)
			}
		}
	}
	if _, err := Validar(Pedido{ID: idBom, Acao: ServicoReiniciar, Alvo: "wuauserv"}); err != nil {
		t.Errorf("wuauserv pode reiniciar: %v", err)
	}
	if _, err := Validar(Pedido{ID: idBom, Acao: ServicoParar, Alvo: "wuauserv"}); !errors.Is(err, ErrAlvoProtegido) {
		t.Errorf("wuauserv não pode parar: %v", err)
	}
	// The agent, the remote access, the protection of Windows itself and the corporate endpoint protection.
	for _, p := range []string{"Cybertec Agente", "AnyDesk", "AnyDesk 8.0", "Microsoft Defender Antivirus", "Windows Security", "Segurança do Windows", "CrowdStrike Falcon Sensor", "SentinelOne Agent", "Cortex XDR"} {
		if _, err := Validar(Pedido{ID: idBom, Acao: ProgramaDesinstalar, Alvo: p}); !errors.Is(err, ErrAlvoProtegido) {
			t.Errorf("%q devia ser protegido, deu %v", p, err)
		}
	}
	if _, err := Validar(Pedido{ID: idBom, Acao: ProgramaDesinstalar, Alvo: "Adobe Reader"}); err != nil {
		t.Errorf("um programa comum vale: %v", err)
	}
}

// Third-party antivirus may be uninstalled (David, 2026-11-06): an Avast that does nothing only takes space. "Bitdefender" must not be
// mistaken for the "Defender" of Windows.
func TestAntivirusDeTerceirosPodemSerDesinstalados(t *testing.T) {
	for _, p := range []string{"Avast Free Antivirus", "AVG AntiVirus Free", "Kaspersky Endpoint Security", "ESET Security", "Bitdefender Total Security", "McAfee LiveSafe", "Norton 360", "Avira Free Security", "Sophos Home", "Malwarebytes", "Trend Micro Maximum Security", "Panda Dome", "F-Secure SAFE", "Symantec Endpoint Protection"} {
		if _, err := Validar(Pedido{ID: idBom, Acao: ProgramaDesinstalar, Alvo: p}); err != nil {
			t.Errorf("%q devia poder ser desinstalado: %v", p, err)
		}
	}
}

func TestArgumentosComAlvoIdaEVolta(t *testing.T) {
	p := Pedido{ID: idBom, Acao: ProgramaDesinstalar, Alvo: "Zoom (64-bit) 5.17"}
	args := Argumentos(p)
	if len(args) != 4 || args[3] != p.Alvo {
		t.Fatalf("argumentos: %q", args)
	}
	volta, err := DeArgumentos(args)
	if err != nil || volta.Alvo != p.Alvo || volta.Acao != p.Acao {
		t.Fatalf("volta: %+v %v", volta, err)
	}
	// A request with a target missing, or a target on an action that takes none, never gets through.
	if _, err := DeArgumentos([]string{idBom, ServicoParar, "0"}); err == nil {
		t.Error("serviço sem alvo devia ser recusado")
	}
	if _, err := DeArgumentos([]string{idBom, CorrecaoRapida, "0", "x"}); err == nil {
		t.Error("alvo em ação sem alvo devia ser recusado")
	}
	if _, err := DeArgumentos([]string{idBom, ServicoParar, "0", "Spooler", "extra"}); err == nil {
		t.Error("argumento a mais devia ser recusado")
	}
	// The simple ones still travel with three words.
	if a := Argumentos(Pedido{ID: idBom, Acao: CorrecaoRapida}); len(a) != 3 {
		t.Errorf("correção rápida: %q", a)
	}
}

// reparosFalso records what the executor was asked to do and answers what the test wants.
type reparosFalso struct {
	*sistemaFalso
	rapidaN, rapidaB int64
	profundaNumeros  map[string]int64
	erro             error
	servico, nome    string
	programa         string
	temperatura      int64
	atualizacoes     Atualizacoes
}

func (r *reparosFalso) CorrecaoRapida() (int64, int64, error) {
	r.chamadas = append(r.chamadas, "rapida")
	return r.rapidaN, r.rapidaB, r.erro
}
func (r *reparosFalso) CorrecaoProfunda() (map[string]int64, error) {
	r.chamadas = append(r.chamadas, "profunda")
	return r.profundaNumeros, r.erro
}
func (r *reparosFalso) RedefinirRede() error { r.chamadas = append(r.chamadas, "rede"); return r.erro }
func (r *reparosFalso) BuscarAtualizacoes() (Atualizacoes, error) {
	r.chamadas = append(r.chamadas, "busca")
	return r.atualizacoes, r.erro
}
func (r *reparosFalso) ControlarServico(acao, nome string) error {
	r.chamadas = append(r.chamadas, "servico")
	r.servico, r.nome = acao, nome
	return r.erro
}
func (r *reparosFalso) DesinstalarPrograma(nome string) error {
	r.chamadas = append(r.chamadas, "desinstalar")
	r.programa = nome
	return r.erro
}
func (r *reparosFalso) MedirTemperatura() (int64, error) {
	r.chamadas = append(r.chamadas, "temperatura")
	return r.temperatura, r.erro
}

func novoReparos() *reparosFalso { return &reparosFalso{sistemaFalso: &sistemaFalso{}} }

func TestExecutarChamaSoOQueOReparoPede(t *testing.T) {
	casos := map[string]string{CorrecaoRapida: "rapida", CorrecaoProfunda: "profunda", RedeRedefinir: "rede", WindowsUpdateBuscar: "busca", MedirTemperatura: "temperatura"}
	for acao, quer := range casos {
		s := novoReparos()
		s.rapidaN, s.rapidaB, s.temperatura = 7, 4096, 52
		s.profundaNumeros = map[string]int64{"dism": 0, "sfc": 0, "chkdsk": 0}
		r := Executar(Pedido{ID: idBom, Acao: acao}, s)
		if r.Resultado != ResultadoOK || len(s.chamadas) != 1 || s.chamadas[0] != quer {
			t.Errorf("%s: %+v %v", acao, r, s.chamadas)
		}
	}
	s := novoReparos()
	s.rapidaN, s.rapidaB = 7, 4096
	if r := Executar(Pedido{ID: idBom, Acao: CorrecaoRapida}, s); r.Numeros["arquivos"] != 7 || r.Numeros["bytes"] != 4096 {
		t.Errorf("rápida: %+v", r)
	}
	s = novoReparos()
	s.profundaNumeros = map[string]int64{"dism": 0, "sfc": 1, "chkdsk": 0}
	if r := Executar(Pedido{ID: idBom, Acao: CorrecaoProfunda}, s); r.Codigo != "com_avisos" || r.Numeros["sfc"] != 1 {
		t.Errorf("profunda com aviso: %+v", r)
	}
	s = novoReparos()
	s.temperatura = 52
	if r := Executar(Pedido{ID: idBom, Acao: MedirTemperatura}, s); r.Numeros["temperaturaC"] != 52 {
		t.Errorf("temperatura: %+v", r)
	}
	s = novoReparos()
	s.erro = ErrSemTemperatura
	if r := Executar(Pedido{ID: idBom, Acao: MedirTemperatura}, s); r.Resultado != ResultadoOK || r.Codigo != "sem_informacao" {
		t.Errorf("sem temperatura: %+v", r)
	}
	if r := Executar(Pedido{ID: idBom, Acao: RedeRedefinir}, novoReparos()); r.Codigo != "reinicio_pendente" {
		t.Errorf("rede: %+v", r)
	}
}

func TestOServicoVaiParaOExecutorComOAcaoEONome(t *testing.T) {
	for _, acao := range []string{ServicoParar, ServicoIniciar, ServicoReiniciar} {
		s := novoReparos()
		r := Executar(Pedido{ID: idBom, Acao: acao, Alvo: "Spooler"}, s)
		if r.Resultado != ResultadoOK || r.Codigo != "ok" || s.servico != acao || s.nome != "Spooler" {
			t.Errorf("%s: %+v %q %q", acao, r, s.servico, s.nome)
		}
	}
	casos := []struct {
		erro      error
		resultado string
		codigo    string
	}{
		{ErrServicoNaoExiste, ResultadoFalhou, "servico_nao_existe"},
		{ErrJaEstavaNoEstado, ResultadoOK, "ja_estava"},
		{ErrServicoComDependentes, ResultadoFalhou, "tem_dependentes"},
		{errors.New(`C:\Windows\x: acesso negado`), ResultadoFalhou, "servico"},
	}
	for _, c := range casos {
		s := novoReparos()
		s.erro = c.erro
		r := Executar(Pedido{ID: idBom, Acao: ServicoParar, Alvo: "Spooler"}, s)
		if r.Resultado != c.resultado || r.Codigo != c.codigo {
			t.Errorf("%v: %+v", c.erro, r)
		}
		if strings.Contains(r.Codigo, "Windows") {
			t.Error("o código nunca leva texto do sistema")
		}
	}
	// A protected target is refused WITHOUT calling the system.
	s := novoReparos()
	r := Executar(Pedido{ID: idBom, Acao: ServicoParar, Alvo: "RpcSs"}, s)
	if r.Resultado != ResultadoRecusada || r.Codigo != "protegido" || len(s.chamadas) != 0 {
		t.Errorf("protegido: %+v %v", r, s.chamadas)
	}
}

func TestADesinstalacaoVaiComONomeEOsErrosViramCodigos(t *testing.T) {
	s := novoReparos()
	if r := Executar(Pedido{ID: idBom, Acao: ProgramaDesinstalar, Alvo: "Adobe Reader"}, s); r.Codigo != "desinstalado" || s.programa != "Adobe Reader" {
		t.Errorf("%+v %q", r, s.programa)
	}
	casos := []struct {
		erro      error
		resultado string
		codigo    string
	}{
		{ErrProgramaNaoEncontrado, ResultadoFalhou, "nao_encontrado"},
		{ErrProgramaAmbiguo, ResultadoRecusada, "ambiguo"},
		{ErrSemDesinstalacaoSilenciosa, ResultadoRecusada, "sem_silenciosa"},
		{ErrDesinstalacaoSemResposta, ResultadoFalhou, "desinstalacao_sem_resposta"},
		{ErrReinicioPendente, ResultadoOK, "reinicio_pendente"},
		{errors.New("exit status 1603"), ResultadoFalhou, "desinstalacao"},
	}
	for _, c := range casos {
		s := novoReparos()
		s.erro = c.erro
		r := Executar(Pedido{ID: idBom, Acao: ProgramaDesinstalar, Alvo: "Adobe Reader"}, s)
		if r.Resultado != c.resultado || r.Codigo != c.codigo {
			t.Errorf("%v: %+v", c.erro, r)
		}
	}
	s = novoReparos()
	if r := Executar(Pedido{ID: idBom, Acao: ProgramaDesinstalar, Alvo: "AnyDesk"}, s); r.Resultado != ResultadoRecusada || len(s.chamadas) != 0 {
		t.Errorf("AnyDesk: %+v %v", r, s.chamadas)
	}
}

func TestOPrazoDoExecutor(t *testing.T) {
	if PrazoDoExecutor(CorrecaoProfunda) != 65*60e9 {
		t.Errorf("a correção profunda leva até 65 minutos no executor: %v", PrazoDoExecutor(CorrecaoProfunda))
	}
	if PrazoDoExecutor(CorrecaoRapida) != 15*60e9 {
		t.Errorf("as outras ficam em 15 minutos: %v", PrazoDoExecutor(CorrecaoRapida))
	}
	if PrazoDaEsperaDoAgente(CorrecaoProfunda) != 70*60e9 {
		t.Errorf("o agente espera a profunda 70 minutos: %v", PrazoDaEsperaDoAgente(CorrecaoProfunda))
	}
	if PrazoDaEsperaDoAgente(ProgramaDesinstalar) <= PrazoDoLimiteDaDesinstalacao {
		t.Error("o agente espera mais que o limite do desinstalador")
	}
}

// ---------- the uninstall plan: pure rules over what the registry says ----------

func TestPlanoDeDesinstalacao(t *testing.T) {
	const guid = "{AC76BA86-7AD7-1033-7B44-AC0F074E4100}"
	// An MSI program: msiexec with the product code only, whatever the strings say.
	p := PlanoDeDesinstalacao(Desinstalador{Chave: guid, UninstallString: "MsiExec.exe /I" + guid, MSI: true})
	if p.Tipo != PlanoMSI || p.Produto != guid {
		t.Fatalf("msi: %+v", p)
	}
	// A GUID key without the MSI marker but with a MsiExec command is MSI too.
	p = PlanoDeDesinstalacao(Desinstalador{Chave: guid, UninstallString: "MsiExec.exe /X" + guid})
	if p.Tipo != PlanoMSI {
		t.Fatalf("msi pelo comando: %+v", p)
	}
	// A key that is not a clean product code is never passed to msiexec.
	for _, ruim := range []string{"{not-a-guid}", "{AC76BA86-7AD7-1033-7B44-AC0F074E4100} /qn & calc", "AC76BA86-7AD7-1033-7B44-AC0F074E4100", "{AC76BA86-7AD7-1033-7B44-AC0F074E410}"} {
		if q := PlanoDeDesinstalacao(Desinstalador{Chave: ruim, MSI: true}); q.Tipo != PlanoNenhum {
			t.Errorf("chave %q não devia virar msiexec: %+v", ruim, q)
		}
	}
	// A declared silent uninstall in a program folder runs with the arguments it declares.
	q := PlanoDeDesinstalacao(Desinstalador{Chave: "Zoom", QuietUninstallString: `"C:\Program Files\Zoom\uninstall\Installer.exe" /uninstall /quiet`})
	if q.Tipo != PlanoSilencioso || q.Programa != `C:\Program Files\Zoom\uninstall\Installer.exe` || strings.Join(q.Argumentos, " ") != "/uninstall /quiet" {
		t.Fatalf("silencioso: %+v", q)
	}
	q = PlanoDeDesinstalacao(Desinstalador{Chave: "X", QuietUninstallString: `"C:\Program Files (x86)\X\unins000.exe" /VERYSILENT /NORESTART`})
	if q.Tipo != PlanoSilencioso || len(q.Argumentos) != 2 {
		t.Fatalf("silencioso em Program Files (x86): %+v", q)
	}
	// An unquoted path with spaces is ambiguous ("C:\Program" would be the program): it is refused, never guessed.
	if q := PlanoDeDesinstalacao(Desinstalador{Chave: "X", QuietUninstallString: `C:\Program Files\X\unins000.exe /S`}); q.Tipo != PlanoNenhum {
		t.Errorf("caminho com espaço sem aspas: %+v", q)
	}
	// ProgramData is writable by ordinary users: an uninstaller there could be swapped and would run as SYSTEM.
	if q := PlanoDeDesinstalacao(Desinstalador{Chave: "X", QuietUninstallString: `C:\ProgramData\X\unins000.exe /VERYSILENT`}); q.Tipo != PlanoNenhum {
		t.Errorf("ProgramData não é pasta de programas confiável: %+v", q)
	}
	// Without the silent form, the screen form is NEVER used.
	if q := PlanoDeDesinstalacao(Desinstalador{Chave: "Y", UninstallString: `"C:\Program Files\Y\unins000.exe"`}); q.Tipo != PlanoNenhum {
		t.Errorf("sem QuietUninstallString devia recusar: %+v", q)
	}
	// What is refused even with a silent string: a shell, a script, a program outside the program folders, a relative path, a pipe.
	for _, ruim := range []string{
		`cmd.exe /c del C:\x`,
		`powershell -Command "x"`,
		`"C:\Windows\System32\cmd.exe" /c x`,
		`C:\Users\Public\evil.exe /S`,
		`"D:\tmp\x.exe" /S`,
		`unins000.exe /S`,
		`..\x.exe /S`,
		`"C:\Program Files\X\a.exe" /S & calc`,
		`"C:\Program Files\X\a.exe" /S | calc`,
		`"C:\Program Files\X\a.exe" /S > C:\x`,
		`"C:\Program Files\X\a.bat" /S`,
		`"C:\Program Files\X\a.cmd" /S`,
		`"C:\Program Files\X\a.ps1" /S`,
		`"C:\Program Files\..\Users\x.exe" /S`,
		``,
		`"C:\Program Files\X\a.exe`,
	} {
		if q := PlanoDeDesinstalacao(Desinstalador{Chave: "Z", QuietUninstallString: ruim}); q.Tipo != PlanoNenhum {
			t.Errorf("%q devia ser recusado: %+v", ruim, q)
		}
	}
	// A silent string that calls msiexec is rebuilt from the product code, never run as written.
	q = PlanoDeDesinstalacao(Desinstalador{Chave: "Z", QuietUninstallString: `MsiExec.exe /X` + guid + ` /qn /norestart & calc`})
	if q.Tipo != PlanoNenhum && (q.Tipo != PlanoMSI || q.Produto != guid) {
		t.Errorf("msiexec dentro da string silenciosa: %+v", q)
	}
}

func TestSepararLinhaDeComando(t *testing.T) {
	casos := map[string][]string{
		`"C:\Program Files\A B\x.exe" /S /D="C:\y z"`: {`C:\Program Files\A B\x.exe`, `/S`, `/D=C:\y z`},
		`C:\A\x.exe /S`:            {`C:\A\x.exe`, `/S`},
		`  "C:\A\x.exe"   a   b  `: {`C:\A\x.exe`, `a`, `b`},
		``:                         nil,
	}
	for entrada, quer := range casos {
		got := SepararLinhaDeComando(entrada)
		if strings.Join(got, "|") != strings.Join(quer, "|") {
			t.Errorf("%q: %q, esperava %q", entrada, got, quer)
		}
	}
}

// A failure to read the temperature carries the code Windows gave (a number, never a text), so the screen can say why.
func TestFalhaDaTemperaturaLevaOCodigoDoWindows(t *testing.T) {
	s := novoReparos()
	s.erro = &ErroComCodigo{Codigo: 0x80041003}
	r := Executar(Pedido{ID: idBom, Acao: MedirTemperatura}, s)
	if r.Resultado != ResultadoFalhou || r.Codigo != "temperatura" || r.Numeros["hresult"] != 0x80041003 {
		t.Errorf("%+v", r)
	}
	// An error without a code still fails, without numbers.
	s.erro = errors.New("x")
	if r := Executar(Pedido{ID: idBom, Acao: MedirTemperatura}, s); r.Codigo != "temperatura" || len(r.Numeros) != 0 {
		t.Errorf("%+v", r)
	}
	// The sensor not existing is NOT a failure.
	s.erro = ErrSemTemperatura
	if r := Executar(Pedido{ID: idBom, Acao: MedirTemperatura}, s); r.Resultado != ResultadoOK || r.Codigo != "sem_informacao" {
		t.Errorf("%+v", r)
	}
}
