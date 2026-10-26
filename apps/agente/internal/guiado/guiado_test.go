package guiado

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"syscall"
	"testing"

	"cybertec/agente/internal/falha"
)

// sistemaFalso records what the flow does to the machine, in order.
type sistemaFalso struct {
	admin     bool
	situacao  Situacao
	errSit    error
	errAcao   error // returned by Instalar, Atualizar and DoZero
	resultado string
	errReg    error
	chamadas  []string
	codigos   []string // the codes that arrived at Registrar
	respostas []string // scripted results of Registrar (the last one repeats)
	notas     []string // what went to the installer's log
	errosReg  []error  // scripted errors of Registrar, one per call (when empty, errReg is used)
}

func novoSistema() *sistemaFalso {
	return &sistemaFalso{admin: true, resultado: RegistroOK}
}

func (s *sistemaFalso) Anotar(d string)             { s.notas = append(s.notas, d) }
func (s *sistemaFalso) EhAdministrador() bool       { return s.admin }
func (s *sistemaFalso) Situacao() (Situacao, error) { return s.situacao, s.errSit }
func (s *sistemaFalso) NormalizarCodigo(b string) (string, error) {
	c := strings.ToUpper(strings.NewReplacer("-", "", " ", "").Replace(strings.TrimSpace(b)))
	if strings.HasPrefix(c, "IMPL") {
		if len(c) != 20 {
			return "", errors.New("o código de implantação não parece certo: confira os 16 caracteres depois de IMPL")
		}
		return c, nil
	}
	if len(c) != 16 {
		return "", errors.New("o código de instalação não parece certo: confira os 16 caracteres")
	}
	return c, nil
}
func (s *sistemaFalso) Instalar(srv string) error {
	s.chamadas = append(s.chamadas, "instalar "+srv)
	return s.errAcao
}
func (s *sistemaFalso) Atualizar(srv string) error {
	s.chamadas = append(s.chamadas, "atualizar "+srv)
	return s.errAcao
}
func (s *sistemaFalso) DoZero(srv string) error {
	s.chamadas = append(s.chamadas, "do-zero "+srv)
	return s.errAcao
}
func (s *sistemaFalso) Registrar(c string) (string, error) {
	s.chamadas = append(s.chamadas, "registrar")
	s.codigos = append(s.codigos, c)
	erro := s.errReg
	if len(s.errosReg) > 0 {
		erro, s.errosReg = s.errosReg[0], s.errosReg[1:]
	}
	if len(s.respostas) > 0 {
		r := s.respostas[0]
		if len(s.respostas) > 1 {
			s.respostas = s.respostas[1:]
		}
		return r, erro
	}
	return s.resultado, erro
}

// conversaFalsa answers the questions in order and keeps everything that was said and asked.
type conversaFalsa struct {
	respostas []string
	perguntas []string
	dito      []string
}

func (c *conversaFalsa) Ler(p string) (string, error) {
	c.perguntas = append(c.perguntas, p)
	if len(c.respostas) == 0 {
		return "", errors.New("fim da entrada")
	}
	r := c.respostas[0]
	c.respostas = c.respostas[1:]
	return r, nil
}
func (c *conversaFalsa) Dizer(t string) { c.dito = append(c.dito, t) }
func (c *conversaFalsa) tudo() string   { return strings.Join(c.dito, "\n") }

const (
	servidorBom = "https://chamados.exemplo.com.br"
	codigoBom   = "ABCD-EFGH-JKMN-PQRS"
	codigoNorm  = "ABCDEFGHJKMNPQRS"
)

func chamadas(s *sistemaFalso) string { return strings.Join(s.chamadas, " | ") }

// ---------- fresh installation ----------

func TestInstalacaoNovaGuiadaPerguntaEnderecoECodigoEInstalaERegistra(t *testing.T) {
	s := novoSistema()
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatalf("erro: %v", err)
	}
	if chamadas(s) != "instalar "+servidorBom+" | registrar" || s.codigos[0] != codigoNorm {
		t.Fatalf("chamadas: %s codigos: %v", chamadas(s), s.codigos)
	}
	if !strings.Contains(c.tudo(), "Pronto!") || !strings.Contains(c.tudo(), "Online") {
		t.Errorf("faltou dizer que deu certo:\n%s", c.tudo())
	}
}

func TestSemAdministradorNaoFazNadaEDizComoAbrir(t *testing.T) {
	s := novoSistema()
	s.admin = false
	err := Executar(s, &conversaFalsa{}, Opcoes{Interativo: true})
	if !errors.Is(err, ErrPrecisaDeAdministrador) || len(s.chamadas) != 0 {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
	if !strings.Contains(err.Error(), "Executar como administrador") {
		t.Error("a mensagem tem que dizer como abrir como administrador")
	}
}

func TestEnderecoSoComHTTPSEValidadoAntesDeMexerNaMaquina(t *testing.T) {
	for _, ruim := range []string{"http://chamados.exemplo.com.br", "chamados.exemplo.com.br", "https://", "https://u:p@x.com", "ftp://x.com"} {
		s := novoSistema()
		c := &conversaFalsa{respostas: []string{ruim, ruim, ruim}}
		err := Executar(s, c, Opcoes{Interativo: true})
		if err == nil || len(s.chamadas) != 0 {
			t.Errorf("%q: devia recusar sem mexer em nada: err=%v chamadas=%s", ruim, err, chamadas(s))
		}
	}
	// And from the command line:
	s := novoSistema()
	if err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: "http://x.com", Codigo: codigoBom}); err == nil || len(s.chamadas) != 0 {
		t.Errorf("--servidor sem https devia falhar sem mexer em nada: %v %s", err, chamadas(s))
	}
}

func TestEnderecoErradoDeixaTentarDeNovo(t *testing.T) {
	s := novoSistema()
	c := &conversaFalsa{respostas: []string{"http://errado.com", servidorBom, codigoBom}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(chamadas(s), "instalar "+servidorBom) || !strings.Contains(c.tudo(), "https://") {
		t.Errorf("chamadas: %s\n%s", chamadas(s), c.tudo())
	}
}

func TestCodigoInvalidoEPedidoDeNovoAntesDeInstalar(t *testing.T) {
	s := novoSistema()
	c := &conversaFalsa{respostas: []string{servidorBom, "ABC", "XYZ", "123"}}
	err := Executar(s, c, Opcoes{Interativo: true})
	if err == nil || len(s.chamadas) != 0 {
		t.Fatalf("depois de 3 códigos ruins nada deve ser instalado: err=%v chamadas=%s", err, chamadas(s))
	}
}

// ---------- failure ----------

func TestFalhaNaInstalacaoEDitaComoDeixadaSemRegistrarNada(t *testing.T) {
	s := novoSistema()
	s.errAcao = errors.New("não consegui criar o serviço")
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom}}
	err := Executar(s, c, Opcoes{Interativo: true})
	if err == nil || !strings.Contains(err.Error(), "deixado como estava") || strings.Contains(chamadas(s), "registrar") {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
}

// ---------- registration ----------

func TestCodigoRecusadoDeixaProgramaInstaladoEPedeUmNovoSeHaPessoa(t *testing.T) {
	s := novoSistema()
	s.respostas = []string{RegistroRecusado, RegistroOK}
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom, "WXYZ-2345-6789-ABCD"}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatalf("depois do código novo devia dar certo: %v", err)
	}
	if len(s.codigos) != 2 || s.codigos[1] != "WXYZ23456789ABCD" {
		t.Errorf("codigos: %v", s.codigos)
	}
	if strings.Count(chamadas(s), "instalar") != 1 {
		t.Errorf("não pode instalar duas vezes: %s", chamadas(s))
	}
}

func TestCodigoRecusadoVariasVezesTerminaDizendoOQueFazer(t *testing.T) {
	s := novoSistema()
	s.resultado = RegistroRecusado
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom, "AAAA-AAAA-AAAA-AAAA", "BBBB-BBBB-BBBB-BBBB"}}
	err := Executar(s, c, Opcoes{Interativo: true})
	if !errors.Is(err, ErrRegistroPendente) || len(s.codigos) != 3 {
		t.Fatalf("err=%v tentativas=%d", err, len(s.codigos))
	}
	if !strings.Contains(c.tudo(), "agente registrar") {
		t.Error("tem que dizer como registrar depois")
	}
}

func TestBloqueadoNaoTentaDeNovo(t *testing.T) {
	s := novoSistema()
	s.resultado = RegistroBloqueado
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom}}
	err := Executar(s, c, Opcoes{Interativo: true})
	if !errors.Is(err, ErrRegistroPendente) || len(s.codigos) != 1 || !strings.Contains(c.tudo(), "15 minutos") {
		t.Fatalf("err=%v codigos=%v\n%s", err, s.codigos, c.tudo())
	}
}

func TestFalhaDeRedeNoRegistroNaoDizQueOCodigoEstaErrado(t *testing.T) {
	s := novoSistema()
	s.errReg = errors.New("o serviço não respondeu a tempo")
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom}}
	err := Executar(s, c, Opcoes{Interativo: true})
	if !errors.Is(err, ErrRegistroPendente) || strings.Contains(c.tudo(), "foi recusado") || len(s.codigos) != 1 {
		t.Fatalf("err=%v\n%s", err, c.tudo())
	}
}

// ---------- existing installation ----------

func existente(registrado bool) Situacao {
	return Situacao{Instalado: true, Servidor: servidorBom, Registrado: registrado}
}

func TestReinstalarPorCimaMantemORegistroENaoPedeCodigo(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	c := &conversaFalsa{respostas: []string{"1", ""}} // 1 = update, Enter keeps the address
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatalf("erro: %v", err)
	}
	if chamadas(s) != "atualizar "+servidorBom {
		t.Fatalf("chamadas: %s", chamadas(s))
	}
	for _, p := range c.perguntas {
		if strings.Contains(p, "Código") {
			t.Errorf("uma máquina já registrada não pede código: %q", p)
		}
	}
}

func TestComecarDoZeroExigeDigitarSIMEPedeCodigoNovo(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	c := &conversaFalsa{respostas: []string{"2", "SIM", "", codigoBom}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatal(err)
	}
	if chamadas(s) != "do-zero "+servidorBom+" | registrar" {
		t.Fatalf("chamadas: %s", chamadas(s))
	}
}

func TestDoZeroSemDigitarSIMNaoApagaNada(t *testing.T) {
	for _, resp := range []string{"sim", "s", "", "Sim", "SIM!"} {
		s := novoSistema()
		s.situacao = existente(true)
		c := &conversaFalsa{respostas: []string{"2", resp}}
		err := Executar(s, c, Opcoes{Interativo: true})
		if !errors.Is(err, ErrCancelado) || len(s.chamadas) != 0 {
			t.Errorf("resposta %q: err=%v chamadas=%s", resp, err, chamadas(s))
		}
	}
}

func TestCancelarNaoMudaNada(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	err := Executar(s, &conversaFalsa{respostas: []string{"3"}}, Opcoes{Interativo: true})
	if !errors.Is(err, ErrCancelado) || len(s.chamadas) != 0 {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
}

func TestOpcaoInvalidaNoMenuTerminaCancelando(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	err := Executar(s, &conversaFalsa{respostas: []string{"x", "9", "!"}}, Opcoes{Interativo: true})
	if !errors.Is(err, ErrCancelado) || len(s.chamadas) != 0 {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
}

func TestAtualizarUmaInstalacaoSemRegistroPedeOCodigo(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(false)
	c := &conversaFalsa{respostas: []string{"1", "", codigoBom}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatal(err)
	}
	if chamadas(s) != "atualizar "+servidorBom+" | registrar" {
		t.Fatalf("chamadas: %s", chamadas(s))
	}
}

// ---------- the command line (no questions) ----------

func TestComFlagsNaoPerguntaNada(t *testing.T) {
	s := novoSistema()
	c := &conversaFalsa{}
	if err := Executar(s, c, Opcoes{Servidor: servidorBom, Codigo: codigoBom}); err != nil {
		t.Fatal(err)
	}
	if len(c.perguntas) != 0 || chamadas(s) != "instalar "+servidorBom+" | registrar" {
		t.Fatalf("perguntou %v; chamadas %s", c.perguntas, chamadas(s))
	}
}

func TestSemCodigoNasFlagsInstalaEDeixaORegistroParaDepoisSemErro(t *testing.T) {
	s := novoSistema()
	c := &conversaFalsa{}
	err := Executar(s, c, Opcoes{Servidor: servidorBom})
	if err != nil || chamadas(s) != "instalar "+servidorBom || !strings.Contains(c.tudo(), "agente registrar") {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
}

func TestComFlagsEInstalacaoExistenteExigeAEscolhaExplicita(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom})
	if err == nil || len(s.chamadas) != 0 || !strings.Contains(err.Error(), "--atualizar") || !strings.Contains(err.Error(), "--confirmo-apagar") {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
}

func TestDoZeroPorFlagExigeConfirmoApagar(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom, DoZero: true})
	if err == nil || len(s.chamadas) != 0 {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
	if err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom, DoZero: true, ConfirmoApagar: true}); err != nil {
		t.Fatal(err)
	}
	if chamadas(s) != "do-zero "+servidorBom+" | registrar" {
		t.Fatalf("chamadas: %s", chamadas(s))
	}
}

func TestAtualizarPorFlagMantemOEnderecoAtualSeNaoForInformado(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	if err := Executar(s, &conversaFalsa{}, Opcoes{Atualizar: true}); err != nil {
		t.Fatal(err)
	}
	if chamadas(s) != "atualizar "+servidorBom {
		t.Fatalf("chamadas: %s", chamadas(s))
	}
}

func TestAtualizarEDoZeroJuntosSaoRecusados(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	err := Executar(s, &conversaFalsa{}, Opcoes{Atualizar: true, DoZero: true, ConfirmoApagar: true, Servidor: servidorBom})
	if err == nil || len(s.chamadas) != 0 {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
}

func TestCodigoRuimNasFlagsFalhaAntesDeInstalar(t *testing.T) {
	s := novoSistema()
	err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: "curto"})
	if err == nil || len(s.chamadas) != 0 {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
}

func TestNaoVerSituacaoImpedeTudo(t *testing.T) {
	s := novoSistema()
	s.errSit = errors.New("sem acesso ao gerenciador de serviços")
	err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom})
	if err == nil || len(s.chamadas) != 0 {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
}

// The words the technician reads never carry the jargon of the code.
func TestAConversaNaoTemJargaoNemSegredo(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	c := &conversaFalsa{respostas: []string{"x", "2", "nao"}}
	_ = Executar(s, c, Opcoes{Interativo: true})
	s2 := novoSistema()
	c2 := &conversaFalsa{respostas: []string{servidorBom, codigoBom}}
	_ = Executar(s2, c2, Opcoes{Interativo: true})
	for _, texto := range []string{c.tudo(), c2.tudo(), strings.Join(c.perguntas, "\n"), strings.Join(c2.perguntas, "\n")} {
		for _, proibido := range []string{"DPAPI", "token", "SID", "MoveFileEx", "exit status", "panic", codigoNorm} {
			if strings.Contains(texto, proibido) {
				t.Errorf("a conversa tem %q:\n%s", proibido, texto)
			}
		}
	}
}

// ---------- the explicit confirmation, the limit of tries and the address of an old installation ----------

const perguntaDeConfirmacao = "digite SIM"

func fezAPergunta(c *conversaFalsa, trecho string) bool {
	for _, p := range c.perguntas {
		if strings.Contains(p, trecho) {
			return true
		}
	}
	return false
}

func TestOMenuSoApagaDepoisDePerguntarEOUsuarioDigitarSIM(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	c := &conversaFalsa{respostas: []string{"2", "SIM", "", codigoBom}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatal(err)
	}
	if !fezAPergunta(c, perguntaDeConfirmacao) {
		t.Fatalf("a confirmação explícita tem que ser PERGUNTADA antes de apagar: %v", c.perguntas)
	}
	// Any other answer to that question stops everything, and the question was really asked.
	for _, resp := range []string{"sim", "s", "", "SIM!", "talvez"} {
		s2 := novoSistema()
		s2.situacao = existente(true)
		c2 := &conversaFalsa{respostas: []string{"2", resp, "", codigoBom}}
		err := Executar(s2, c2, Opcoes{Interativo: true})
		if !errors.Is(err, ErrCancelado) || len(s2.chamadas) != 0 || !fezAPergunta(c2, perguntaDeConfirmacao) {
			t.Errorf("resposta %q: err=%v chamadas=%s perguntou=%v", resp, err, chamadas(s2), fezAPergunta(c2, perguntaDeConfirmacao))
		}
	}
}

func TestDepoisDeTresRespostasRuinsNaoAceitaAQuartaBoa(t *testing.T) {
	// address
	s := novoSistema()
	c := &conversaFalsa{respostas: []string{"x", "y", "z", servidorBom, codigoBom}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err == nil || len(s.chamadas) != 0 {
		t.Errorf("endereço: depois de 3 erros devia parar: err=%v chamadas=%s", err, chamadas(s))
	}
	// code
	s = novoSistema()
	c = &conversaFalsa{respostas: []string{servidorBom, "a", "b", "c", codigoBom}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err == nil || len(s.chamadas) != 0 {
		t.Errorf("código: depois de 3 erros devia parar: err=%v chamadas=%s", err, chamadas(s))
	}
	// menu
	s = novoSistema()
	s.situacao = existente(true)
	c = &conversaFalsa{respostas: []string{"x", "y", "z", "1", ""}}
	if err := Executar(s, c, Opcoes{Interativo: true}); !errors.Is(err, ErrCancelado) || len(s.chamadas) != 0 {
		t.Errorf("menu: depois de 3 erros devia cancelar: err=%v chamadas=%s", err, chamadas(s))
	}
}

func TestDoZeroPorFlagSemEnderecoReaproveitaOEnderecoDaInstalacaoAntiga(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	if err := Executar(s, &conversaFalsa{}, Opcoes{DoZero: true, ConfirmoApagar: true, Codigo: codigoBom}); err != nil {
		t.Fatal(err)
	}
	if chamadas(s) != "do-zero "+servidorBom+" | registrar" {
		t.Fatalf("chamadas: %s", chamadas(s))
	}
}

func TestComFlagsEInstalacaoExistenteNaoSegueNemComEnderecoECodigo(t *testing.T) {
	s := novoSistema()
	s.situacao = existente(true)
	_ = Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom})
	if len(s.chamadas) != 0 {
		t.Fatalf("sem --atualizar nem --do-zero nada pode ser feito: %s", chamadas(s))
	}
}

func TestFalhaNoRegistroNaoMostraODetalheTecnicoMasGuardaNoRegistro(t *testing.T) {
	s := novoSistema()
	s.errReg = errors.New("Post https://x/api: o serviço não respondeu a tempo")
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom}}
	_ = Executar(s, c, Opcoes{Interativo: true})
	if strings.Contains(c.tudo(), "o serviço não respondeu a tempo") || strings.Contains(c.tudo(), "Detalhe:") ||
		!strings.Contains(c.tudo(), "informe este código à Cybertec: registro") {
		t.Fatalf("a tela não pode ter o detalhe técnico, só o código:\n%s", c.tudo())
	}
	if len(s.notas) != 1 || !strings.Contains(s.notas[0], "o serviço não respondeu a tempo") {
		t.Fatalf("o detalhe tem que ir para o registro do instalador: %v", s.notas)
	}
}

// A token that looks elevated can still be refused by Windows; the adapter turns that into ErrPrecisaDeAdministrador and the
// flow must show exactly that message (not "não consegui ver o que já existe...").
func TestAcessoNegadoDoWindowsViraAMensagemDeAdministrador(t *testing.T) {
	s := novoSistema()
	s.errSit = fmt.Errorf("falou com o gerenciador: %w", ErrPrecisaDeAdministrador)
	err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom})
	if !errors.Is(err, ErrPrecisaDeAdministrador) || err.Error() != ErrPrecisaDeAdministrador.Error() || len(s.chamadas) != 0 {
		t.Fatalf("err=%v chamadas=%s", err, chamadas(s))
	}
}

// An "access denied" AFTER the service manager was opened is a failure of that step, not a missing administrator: the message
// says the computer was left as it was and carries the detail (found in the VM: a failed update showed the administrator text).
func TestFalhaDaAcaoNaoViraMensagemDeAdministrador(t *testing.T) {
	for nome, falhaDoPasso := range map[string]error{
		"erro comum":      errors.New("gravar a configuração: Access is denied."),
		"já classificado": fmt.Errorf("gravar a configuração: %w", ErrPrecisaDeAdministrador),
	} {
		s := novoSistema()
		s.errAcao = falhaDoPasso
		err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom})
		if err == nil || err.Error() == ErrPrecisaDeAdministrador.Error() || !strings.Contains(err.Error(), "o computador foi deixado como estava") {
			t.Fatalf("%s: err=%v", nome, err)
		}
	}
}

// What the technician reads when a step fails: the step in plain Portuguese, "o computador foi deixado como estava" and a code,
// and nothing of the file path or of the sentence of the system; all of that goes to the log of the installer.
func TestFalhaDoPassoFalaSimplesComCodigoEGuardaODetalheNoRegistro(t *testing.T) {
	detalhe := "open C:\\ProgramData\\Cybertec\\Agente\\config.json.tmp: Acesso negado."
	s := novoSistema()
	s.errAcao = falha.De("gravar_endereco", "gravar o endereço do servidor", fmt.Errorf("%s: %w", detalhe, syscall.Errno(5)))
	err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom})
	if err == nil {
		t.Fatal("esperava erro")
	}
	msg := err.Error()
	for _, quer := range []string{"não foi possível gravar o endereço do servidor", "o computador foi deixado como estava", "gravar_endereco-5", "registro do instalador"} {
		if !strings.Contains(msg, quer) {
			t.Errorf("falta %q na mensagem: %s", quer, msg)
		}
	}
	for _, proibido := range []string{"ProgramData", "C:", "config.json", "Acesso negado", "open "} {
		if strings.Contains(msg, proibido) {
			t.Errorf("a mensagem do técnico não pode ter %q: %s", proibido, msg)
		}
	}
	if len(s.notas) != 1 || !strings.Contains(s.notas[0], "config.json.tmp") || !strings.Contains(s.notas[0], "Acesso negado") {
		t.Fatalf("o detalhe técnico tem que ir inteiro para o registro: %v", s.notas)
	}
}

func TestFalhaSemPassoTemCodigoGeralEUmAvisoVaiComoEsta(t *testing.T) {
	s := novoSistema()
	s.errAcao = errors.New("algo estranho do sistema")
	err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom})
	if err == nil || strings.Contains(err.Error(), "estranho") ||
		!strings.Contains(err.Error(), "não foi possível concluir a instalação; o computador foi deixado como estava") ||
		!strings.Contains(err.Error(), "instalar") {
		t.Fatalf("err=%v", err)
	}
	s = novoSistema()
	s.errAcao = &falha.Aviso{Texto: "reinicie o computador e rode de novo"}
	err = Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom})
	if err == nil || err.Error() != "reinicie o computador e rode de novo" {
		t.Fatalf("um aviso já em português vai como está: %v", err)
	}
	s = novoSistema()
	s.errAcao = fmt.Errorf("camada de dentro do sistema: %w", &falha.Aviso{Texto: "reinicie o computador e rode de novo"})
	err = Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom})
	if err == nil || err.Error() != "reinicie o computador e rode de novo" {
		t.Fatalf("um aviso embrulhado também sai só com o texto dele: %v", err)
	}
}

func TestFalhaAoVerOQueJaExisteNaoMostraOSistemaNemDizQueDesfez(t *testing.T) {
	s := novoSistema()
	s.errSit = errors.New("OpenSCManager: Acesso negado.")
	err := Executar(s, &conversaFalsa{}, Opcoes{Servidor: servidorBom, Codigo: codigoBom})
	if err == nil || strings.Contains(err.Error(), "OpenSCManager") || strings.Contains(err.Error(), "deixado como estava") ||
		!strings.Contains(err.Error(), "ver o que já existe") {
		t.Fatalf("err=%v", err)
	}
}

// ---------- the installer's log is clean of secrets ----------

func TestLimparTiraCodigoEnderecoEPastaDeUsuario(t *testing.T) {
	segredos := []string{"abcd-efgh-jkmn-pqrs", "https://servidor.cybertec.exemplo:8443"}
	linha := `registro: Post "https://servidor.cybertec.exemplo:8443/api/x": dial servidor.cybertec.exemplo:8443; codigo ABCDEFGHJKMNPQRS; de novo ABCD-EFGH-JKMN-PQRS; copiar C:\Users\Maria Souza\Desktop\agente.exe`
	// "Maria Souza" has a space: the folder name stops at the space, the rest of the path is not a name of a person we can know
	out := Limpar(linha, segredos)
	for _, proibido := range []string{"servidor.cybertec.exemplo", "8443", "ABCDEFGH", "ABCD-EFGH", "Maria"} {
		if strings.Contains(out, proibido) {
			t.Errorf("sobrou %q: %s", proibido, out)
		}
	}
	if !strings.Contains(out, `C:\Users\[usuário]`) {
		t.Errorf("a pasta do usuário tem que ser trocada: %s", out)
	}
}

func TestLimparNaoMexeNoQueNaoESegredo(t *testing.T) {
	linha := "gravar_endereco: open arquivo.tmp: Acesso negado."
	if got := Limpar(linha, []string{"ab", "https://x.exemplo"}); got != linha {
		t.Fatalf("%q", got)
	}
}

// What really reaches the log of a failed installation: the address typed, the code typed and the name of the computer are gone.
func TestRegistroDoInstaladorNuncaRecebeCodigoEnderecoNemNomeDoComputador(t *testing.T) {
	nome, _ := os.Hostname()
	s := novoSistema()
	s.errAcao = fmt.Errorf("copiar para %s do servidor %s com o código %s: %w", nome, servidorBom, codigoBom, errors.New("disco cheio"))
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom}}
	_ = Executar(s, c, Opcoes{Interativo: true})
	if len(s.notas) != 1 {
		t.Fatalf("notas: %v", s.notas)
	}
	quase := strings.NewReplacer("-", "", " ", "").Replace(codigoBom)
	for _, proibido := range []string{servidorBom, "cybertec", strings.ToUpper(codigoBom), strings.ToUpper(quase), nome} {
		if len(proibido) >= 3 && strings.Contains(strings.ToLower(s.notas[0]), strings.ToLower(proibido)) {
			t.Errorf("o registro tem %q: %s", proibido, s.notas[0])
		}
	}
	if !strings.Contains(s.notas[0], "disco cheio") {
		t.Errorf("o resto do detalhe tem que ficar: %s", s.notas[0])
	}
}

func TestRegistroDoInstaladorTiraOCodigoNovoDigitadoDepoisDeUmRecusado(t *testing.T) {
	s := novoSistema()
	s.respostas = []string{RegistroRecusado, "erro"}
	s.errosReg = []error{nil, errors.New("falha com o código NOVA-NOVA-NOVA-NOVA")}
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom, "NOVANOVANOVANOVA"}}
	_ = Executar(s, c, Opcoes{Interativo: true})
	if len(s.notas) == 0 {
		t.Fatal("o teste precisa de ao menos uma nota para valer")
	}
	for _, n := range s.notas {
		if strings.Contains(strings.ReplaceAll(strings.ToUpper(n), "-", ""), "NOVANOVA") {
			t.Errorf("o código novo digitado foi para o registro: %s", n)
		}
	}
}

// "Começar do zero" removes the old installation on purpose, so a failure cannot promise that the computer is as it was.
func TestFalhaNoComecarDoZeroNaoPrometeDeixarComoEstava(t *testing.T) {
	for nome, falhaDoPasso := range map[string]error{
		"apagar":   falha.De("apagar_antigo", "apagar a instalação antiga", errors.New("o token local não pôde ser apagado")),
		"instalar": falha.De("copiar", "copiar o programa", errors.New("disco cheio")),
	} {
		s := novoSistema()
		s.situacao = Situacao{Instalado: true, Servidor: servidorBom, Registrado: true}
		s.errAcao = falhaDoPasso
		err := Executar(s, &conversaFalsa{}, Opcoes{DoZero: true, ConfirmoApagar: true, Servidor: servidorBom, Codigo: codigoBom})
		if err == nil {
			t.Fatalf("%s: esperava erro", nome)
		}
		msg := err.Error()
		if strings.Contains(msg, "deixado como estava") || !strings.Contains(msg, "começar do zero") ||
			!strings.Contains(msg, "pode já ter sido apagada") || !strings.Contains(msg, "Gere um código novo") {
			t.Errorf("%s: %s", nome, msg)
		}
	}
	// The other modes keep the promise.
	for _, op := range []Opcoes{{Atualizar: true, Servidor: servidorBom, Codigo: codigoBom}} {
		s := novoSistema()
		s.situacao = Situacao{Instalado: true, Servidor: servidorBom, Registrado: true}
		s.errAcao = falha.De("copiar", "copiar o programa novo", errors.New("x"))
		err := Executar(s, &conversaFalsa{}, op)
		if err == nil || !strings.Contains(err.Error(), "o computador foi deixado como estava") || strings.Contains(err.Error(), "começar do zero") {
			t.Errorf("atualizar: %v", err)
		}
	}
}

// ---------- deployment by customer code (stage 5, step 7) ----------

const codigoImpl = "IMPL-ABCD-EFGH-JKMN-PQRS"

func TestCodigoDeImplantacaoPendenteDizQueAEquipeVaiAprovarENaoMandaGerarCodigo(t *testing.T) {
	s := novoSistema()
	s.resultado = RegistroPendente
	c := &conversaFalsa{respostas: []string{servidorBom, codigoImpl}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatalf("erro: %v", err)
	}
	if len(s.codigos) != 1 || s.codigos[0] != "IMPL"+codigoNorm {
		t.Fatalf("codigos: %v", s.codigos)
	}
	tudo := c.tudo()
	if !strings.Contains(tudo, "aguardando a aprovação da equipe") || strings.Contains(tudo, "Gerar código") {
		t.Errorf("a conversa:\n%s", tudo)
	}
}

func TestCodigoDeImplantacaoEsgotadoNaoTentaDeNovoEDizOQueFazer(t *testing.T) {
	s := novoSistema()
	s.resultado = RegistroEsgotado
	c := &conversaFalsa{respostas: []string{servidorBom, codigoImpl}}
	err := Executar(s, c, Opcoes{Interativo: true})
	if !errors.Is(err, ErrRegistroPendente) || len(s.codigos) != 1 {
		t.Fatalf("err=%v codigos=%v", err, s.codigos)
	}
	if !strings.Contains(c.tudo(), "já cadastrou todas as máquinas") || !strings.Contains(c.tudo(), "agente registrar") {
		t.Errorf("a conversa:\n%s", c.tudo())
	}
}

func TestCodigoDeImplantacaoPorFlagPendenteNaoPerguntaNada(t *testing.T) {
	s := novoSistema()
	s.resultado = RegistroPendente
	c := &conversaFalsa{}
	if err := Executar(s, c, Opcoes{Servidor: servidorBom, Codigo: codigoImpl}); err != nil {
		t.Fatalf("erro: %v", err)
	}
	if len(c.perguntas) != 0 || len(s.codigos) != 1 {
		t.Errorf("perguntas=%v codigos=%v", c.perguntas, s.codigos)
	}
}

func TestCodigoDeImplantacaoMalDigitadoEPedidoDeNovoAntesDeInstalar(t *testing.T) {
	s := novoSistema()
	c := &conversaFalsa{respostas: []string{servidorBom, "IMPL-ABCD", codigoImpl}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatalf("erro: %v", err)
	}
	if !strings.Contains(c.tudo(), "depois de IMPL") {
		t.Errorf("a mensagem de código errado deveria falar de IMPL:\n%s", c.tudo())
	}
}

func TestLimparTiraOCodigoDeImplantacaoComESemPrefixoEComESemTracos(t *testing.T) {
	for _, forma := range []string{"IMPL-ABCD-EFGH-JKMN-PQRS", "IMPLABCDEFGHJKMNPQRS", "impl abcd efgh jkmn pqrs", "ABCD-EFGH-JKMN-PQRS", "ABCDEFGHJKMNPQRS"} {
		got := Limpar("falhou com "+forma+" no registro", []string{codigoImpl})
		if strings.Contains(strings.ToUpper(got), "ABCD") {
			t.Errorf("%q: sobrou parte do código em %q", forma, got)
		}
	}
}

// ---------- the desktop shortcut after a registration that worked (stage 5, step 9) ----------

type sistemaComAtalho struct {
	*sistemaFalso
	chamou int
	falha  error
}

func (s *sistemaComAtalho) CriarAtalho() error { s.chamou++; return s.falha }

func TestDepoisDoRegistroCriaOAtalhoEDizOQueFez(t *testing.T) {
	s := &sistemaComAtalho{sistemaFalso: novoSistema()}
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatalf("erro: %v", err)
	}
	if s.chamou != 1 || !strings.Contains(c.tudo(), "Atalho criado") {
		t.Errorf("chamou %d\n%s", s.chamou, c.tudo())
	}
}

func TestComCodigoDeImplantacaoTambemCriaOAtalho(t *testing.T) {
	s := &sistemaComAtalho{sistemaFalso: novoSistema()}
	s.resultado = RegistroPendente
	c := &conversaFalsa{respostas: []string{servidorBom, codigoImpl}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatalf("erro: %v", err)
	}
	if s.chamou != 1 {
		t.Errorf("chamou %d", s.chamou)
	}
}

func TestFalhaNoAtalhoNaoEhFalhaDaInstalacaoEDizComoFazerDepois(t *testing.T) {
	s := &sistemaComAtalho{sistemaFalso: novoSistema(), falha: errors.New(`C:\Users\Public\Desktop: acesso negado`)}
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatalf("a instalação não pode falhar por causa do atalho: %v", err)
	}
	tudo := c.tudo()
	if !strings.Contains(tudo, "agente atalho criar") || strings.Contains(tudo, "acesso negado") || strings.Contains(tudo, `C:\`) {
		t.Errorf("a conversa:\n%s", tudo)
	}
	if len(s.notas) == 0 || !strings.Contains(s.notas[len(s.notas)-1], "atalho:") {
		t.Errorf("o detalhe devia ir para o registro do instalador: %v", s.notas)
	}
}

func TestSistemaSemAtalhoNaoTentaNada(t *testing.T) {
	s := novoSistema()
	c := &conversaFalsa{respostas: []string{servidorBom, codigoBom}}
	if err := Executar(s, c, Opcoes{Interativo: true}); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(c.tudo(), "atalho") {
		t.Errorf("a conversa falou de atalho:\n%s", c.tudo())
	}
}
