// Package guiado is the guided installation (stage 5, step 5, part 2): the technician runs agente.exe, answers two or three
// questions in plain Portuguese and the machine is installed and registered. It has no Windows details: everything it does to
// the machine goes through Sistema, so the whole conversation is tested with a fake one.
//
// The same flow serves the automation: with --servidor and --codigo it asks nothing and never waits for the keyboard.
//
// What it promises: it never installs without being an administrator, it never overwrites an existing registration without
// an explicit "yes" typed in full, it validates the address (HTTPS only) and the code BEFORE touching the machine, and when
// the registration is refused the program stays installed and the technician is told, in words, what to do next.
package guiado

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"regexp"
	"strings"

	"cybertec/agente/internal/config"
	"cybertec/agente/internal/falha"
)

// Situacao is what is already on the machine.
type Situacao struct {
	Instalado  bool   // the service exists
	Servidor   string // the address in the config of the existing installation ("" if unknown)
	Registrado bool   // there is a token (the machine was registered)
}

// Registro results (the same words as estado.Registro.Resultado).
const (
	RegistroOK        = "ok"
	RegistroRecusado  = "recusado"
	RegistroBloqueado = "bloqueado"
	// RegistroPendente: the machine was deployed by a customer code and waits for the team to approve it.
	RegistroPendente = "pendente"
	// RegistroEsgotado: the customer code already registered every machine it could.
	RegistroEsgotado = "esgotado"
)

// Sistema is everything the guided installation does to the machine.
type Sistema interface {
	EhAdministrador() bool
	Situacao() (Situacao, error)
	// NormalizarCodigo accepts the code as a person types it and says what is wrong with it, in Portuguese.
	NormalizarCodigo(bruto string) (string, error)
	// Instalar is the fresh installation (program, service, folders, address). It undoes what it did if it fails.
	Instalar(servidor string) error
	// Atualizar replaces the program of an existing installation and keeps the registration, the queue and the state.
	Atualizar(servidor string) error
	// DoZero removes the existing installation completely (token, queue, data) and installs again.
	DoZero(servidor string) error
	// Registrar sends the code. It returns one of the Registro* words, or "erro" with the error.
	Registrar(codigo string) (string, error)
	// Anotar writes the technical detail of a failure in the installer's own log. The technician never reads it on the screen.
	Anotar(detalhe string)
}

// ES is the conversation: Ler asks and waits for a line, Dizer shows a line.
type ES interface {
	Ler(pergunta string) (string, error)
	Dizer(texto string)
}

// Opcoes are the answers that come from the command line.
type Opcoes struct {
	Servidor       string
	Codigo         string
	Atualizar      bool // --atualizar: keep the registration
	DoZero         bool // --do-zero: erase the registration (needs ConfirmoApagar)
	ConfirmoApagar bool // --confirmo-apagar
	Interativo     bool // a person is at the keyboard: ask what is missing
}

// Errors the caller shows as they are.
var (
	ErrPrecisaDeAdministrador = errors.New("o instalador precisa de administrador: abra o Prompt de Comando (ou o Terminal do Windows) com o botão direito, escolha \"Executar como administrador\" e rode de novo")
	// ErrCancelado is not a failure: the technician chose to stop and nothing was changed.
	ErrCancelado = errors.New("cancelado: nada foi alterado neste computador")
	// ErrRegistroPendente: the program is installed but the registration did not work.
	ErrRegistroPendente = errors.New("o programa ficou instalado, mas esta máquina ainda não foi registrada")
)

const tentativas = 3

// Executar runs the whole flow.
func Executar(sys Sistema, es ES, op Opcoes) error {
	// Whatever goes to the installer's log passes through here first: the installation code, the address of the server and the
	// name of this computer never reach the file.
	seguro := &sistemaSeguro{Sistema: sys}
	seguro.lembrar(op.Servidor, op.Codigo)
	if nome, err := os.Hostname(); err == nil {
		seguro.lembrar(nome)
	}
	sys = seguro
	if !sys.EhAdministrador() {
		return ErrPrecisaDeAdministrador
	}
	sit, err := sys.Situacao()
	if errors.Is(err, ErrPrecisaDeAdministrador) {
		return ErrPrecisaDeAdministrador
	}
	if err != nil {
		return falhaParaOTecnico(sys, "ver o que já existe neste computador", "situacao", desfechoNada, err)
	}

	// 1. What to do about an existing installation.
	modo := "novo"
	if sit.Instalado {
		modo, err = escolherModo(es, op, sit)
		if err != nil {
			return err
		}
	}

	// 2. The address and the code, validated BEFORE the machine is touched.
	servidor, err := obterServidor(es, op, sit, modo)
	if err != nil {
		return err
	}
	seguro.lembrar(servidor)
	precisaCodigo := modo != "atualizar" || !sit.Registrado
	codigo := ""
	if precisaCodigo {
		codigo, err = obterCodigo(sys, es, op)
		if err != nil {
			return err
		}
		seguro.lembrar(codigo)
	}

	// 3. Do it.
	switch modo {
	case "novo":
		es.Dizer("Instalando o programa...")
		err = sys.Instalar(servidor)
	case "atualizar":
		es.Dizer("Atualizando o programa (o registro desta máquina é mantido)...")
		err = sys.Atualizar(servidor)
	case "do-zero":
		es.Dizer("Apagando a instalação antiga e instalando de novo...")
		err = sys.DoZero(servidor)
	}
	if err != nil {
		desfecho := desfechoDesfeito
		if modo == "do-zero" {
			desfecho = desfechoDoZero // the old installation is removed ON PURPOSE before the new one is made: nothing goes back
		}
		return falhaParaOTecnico(sys, "concluir a instalação", "instalar", desfecho, err)
	}
	es.Dizer("Programa instalado e funcionando.")

	// 4. Register.
	if !precisaCodigo {
		es.Dizer("Esta máquina já estava registrada e continua assim. Nada mais a fazer.")
		return nil
	}
	return registrar(sys, es, op, codigo)
}

func escolherModo(es ES, op Opcoes, sit Situacao) (string, error) {
	registro := "ainda não foi registrada"
	if sit.Registrado {
		registro = "está registrada"
	}
	switch {
	case op.DoZero && op.Atualizar:
		return "", errors.New("use só uma das opções: --atualizar ou --do-zero")
	case op.DoZero:
		if !op.ConfirmoApagar {
			return "", errors.New("--do-zero apaga o registro desta máquina e exige a confirmação explícita: acrescente --confirmo-apagar")
		}
		return "do-zero", nil
	case op.Atualizar:
		return "atualizar", nil
	}
	if !op.Interativo {
		return "", errors.New("já existe uma instalação do agente neste computador. Para atualizar o programa mantendo o registro, use --atualizar. Para começar do zero (apaga o registro), use --do-zero --confirmo-apagar")
	}
	es.Dizer("Já existe uma instalação do agente Cybertec neste computador (esta máquina " + registro + ").")
	es.Dizer("")
	es.Dizer("  1) Atualizar o programa e manter o registro (recomendado)")
	es.Dizer("  2) Começar do zero (apaga o registro desta máquina: será preciso um código novo)")
	es.Dizer("  3) Cancelar, sem mudar nada")
	for i := 0; i < tentativas; i++ {
		r, err := es.Ler("Escolha 1, 2 ou 3: ")
		if err != nil {
			return "", ErrCancelado
		}
		switch strings.TrimSpace(r) {
		case "1":
			return "atualizar", nil
		case "2":
			conf, err := es.Ler("Isto apaga o registro desta máquina. Para continuar, digite SIM (em maiúsculas) e Enter: ")
			if err != nil || strings.TrimSpace(conf) != "SIM" {
				es.Dizer("Não foi digitado SIM: nada foi alterado.")
				return "", ErrCancelado
			}
			return "do-zero", nil
		case "3":
			return "", ErrCancelado
		}
		es.Dizer("Não entendi. Digite apenas 1, 2 ou 3.")
	}
	return "", ErrCancelado
}

func obterServidor(es ES, op Opcoes, sit Situacao, modo string) (string, error) {
	servidor := strings.TrimSpace(op.Servidor)
	if servidor == "" && modo != "novo" && sit.Servidor != "" && !op.Interativo {
		servidor = sit.Servidor // updating or starting over without asking: keep the address that is already there
	}
	if servidor != "" {
		if _, err := config.ValidarServidor(servidor); err != nil {
			return "", fmt.Errorf("endereço do servidor não aceito: %w", err)
		}
		return servidor, nil
	}
	if !op.Interativo {
		return "", errors.New("informe o endereço do servidor com --servidor https://endereço")
	}
	padrao := ""
	if modo != "novo" && sit.Servidor != "" {
		padrao = sit.Servidor
		es.Dizer("O endereço atual do servidor é " + padrao + ". Aperte só Enter para manter.")
	}
	for i := 0; i < tentativas; i++ {
		r, err := es.Ler("Endereço do servidor (começa com https://): ")
		if err != nil {
			return "", ErrCancelado
		}
		r = strings.TrimSpace(r)
		if r == "" && padrao != "" {
			return padrao, nil
		}
		if _, err := config.ValidarServidor(r); err != nil {
			es.Dizer("Esse endereço não serve: " + limpaMensagem(err) + ". Exemplo: https://chamados.suaempresa.com.br")
			continue
		}
		return r, nil
	}
	return "", errors.New("o endereço do servidor não foi aceito depois de 3 tentativas: confira com o responsável e rode de novo")
}

func obterCodigo(sys Sistema, es ES, op Opcoes) (string, error) {
	if strings.TrimSpace(op.Codigo) != "" {
		c, err := sys.NormalizarCodigo(op.Codigo)
		if err != nil {
			return "", fmt.Errorf("código não aceito: %w", err)
		}
		return c, nil
	}
	if !op.Interativo {
		return "", nil // without a code the program is installed and the registration is left for later
	}
	es.Dizer("")
	es.Dizer("Agora o código. Há dois tipos:")
	es.Dizer("  - Código de implantação do cliente (começa com IMPL): cadastra a máquina sozinha no cliente certo; a equipe aprova depois.")
	es.Dizer("  - Código de instalação da máquina (16 letras e números): fica na ficha de uma máquina já cadastrada e vale 24 horas e uma só vez.")
	for i := 0; i < tentativas; i++ {
		r, err := es.Ler("Código: ")
		if err != nil {
			return "", ErrCancelado
		}
		c, err := sys.NormalizarCodigo(r)
		if err != nil {
			es.Dizer(limpaMensagem(err))
			continue
		}
		return c, nil
	}
	return "", errors.New("o código não foi aceito depois de 3 tentativas: gere um código novo na ficha da máquina e rode de novo")
}

func registrar(sys Sistema, es ES, op Opcoes, codigo string) error {
	if codigo == "" {
		es.Dizer("")
		// Automation without a code: installing and registering are two steps by design; this is not a failure.
		es.Dizer("O programa está instalado, mas falta registrar esta máquina. Gere o código na ficha da máquina e rode: agente registrar")
		return nil
	}
	for tentativa := 1; ; tentativa++ {
		es.Dizer("Registrando esta máquina...")
		r, err := sys.Registrar(codigo)
		switch {
		case err == nil && r == RegistroOK:
			es.Dizer("")
			es.Dizer("Pronto! A máquina deve aparecer como Online na ficha em alguns instantes.")
			es.Dizer("Para conferir aqui, rode: agente status")
			criarAtalho(sys, es)
			return nil
		case err == nil && r == RegistroPendente:
			es.Dizer("")
			es.Dizer("Pronto! A máquina foi cadastrada no cliente e está aguardando a aprovação da equipe Cybertec.")
			es.Dizer("Você não precisa fazer mais nada aqui. Assim que a equipe aprovar, ela aparece como Online no sistema.")
			criarAtalho(sys, es)
			return nil
		case err == nil && r == RegistroEsgotado:
			es.Dizer("Esse código já cadastrou todas as máquinas que podia. Peça um código novo à equipe Cybertec e rode: agente registrar")
			return ErrRegistroPendente
		case err == nil && r == RegistroBloqueado:
			es.Dizer("Houve muitas tentativas com código errado. Aguarde 15 minutos e rode: agente registrar")
			return ErrRegistroPendente
		case err == nil && r == RegistroRecusado:
			es.Dizer("O código foi recusado: está errado, venceu, foi cancelado ou já foi usado. Confira se digitou tudo certo ou peça um código novo.")
		default:
			es.Dizer("O registro não funcionou. Confira a internet e o endereço do servidor.")
			if err != nil {
				sys.Anotar("registro: " + err.Error())
				es.Dizer("Se o problema continuar, informe este código à Cybertec: registro (o detalhe ficou no registro do instalador).")
			}
			return ErrRegistroPendente
		}
		// Refused: with a person at the keyboard, one more try with a new code.
		if !op.Interativo || tentativa >= tentativas {
			es.Dizer("Peça ou gere um código novo e rode: agente registrar")
			return ErrRegistroPendente
		}
		novo, err := obterCodigoNovo(sys, es)
		if err != nil {
			es.Dizer("Quando tiver um código novo, rode: agente registrar")
			return ErrRegistroPendente
		}
		codigo = novo
		if s, ok := sys.(*sistemaSeguro); ok {
			s.lembrar(novo)
		}
	}
}

// AtalhoDoSistema is what a system that can make the desktop shortcut "Abrir chamado" offers (the real one does; the fakes of the
// tests do not, and then nothing is attempted).
type AtalhoDoSistema interface {
	CriarAtalho() error
}

// criarAtalho makes the shortcut after a registration that worked. A failure is never an error of the installation: it says how to do
// it later and keeps the detail in the installer log.
func criarAtalho(sys Sistema, es ES) {
	base := sys
	if w, ok := sys.(*sistemaSeguro); ok {
		base = w.Sistema // the layer that cleans the log is not what knows how to make the shortcut
	}
	s, ok := base.(AtalhoDoSistema)
	if !ok {
		return
	}
	es.Dizer("Criando o atalho \"Abrir chamado\" na área de trabalho (pode levar até 1 minuto)...")
	if err := s.CriarAtalho(); err != nil {
		sys.Anotar("atalho: " + err.Error())
		es.Dizer("Não consegui criar o atalho agora. Depois, em alguns minutos, rode: agente atalho criar")
		return
	}
	es.Dizer("Atalho criado: quem usa este computador abre o chamado já com esta máquina escolhida.")
}

func obterCodigoNovo(sys Sistema, es ES) (string, error) {
	for i := 0; i < tentativas; i++ {
		r, err := es.Ler("Digite um código novo (ou só Enter para deixar para depois): ")
		if err != nil || strings.TrimSpace(r) == "" {
			return "", ErrCancelado
		}
		c, err := sys.NormalizarCodigo(r)
		if err != nil {
			es.Dizer(limpaMensagem(err))
			continue
		}
		return c, nil
	}
	return "", ErrCancelado
}

// limpaMensagem takes the technical prefix of the address error out of what the technician reads.
func limpaMensagem(err error) string {
	return strings.TrimPrefix(err.Error(), config.ErrServidorInvalido.Error()+": ")
}

// desfecho says what the technician can count on after a failure.
type desfecho int

const (
	desfechoNada     desfecho = iota // nothing was changed (the failure came before any change)
	desfechoDesfeito                 // the step changed the machine and was undone: the computer is as it was
	desfechoDoZero                   // "começar do zero": the old installation is gone on purpose, nothing is put back
)

// falhaParaOTecnico is what the technician reads when a step fails: plain Portuguese, the step in words and a short code to read
// out, with no file path and no sentence of the system. The detail goes to the installer's log. `desfeito` says the machine was
// put back as it was (true only for the steps that change the machine).
func falhaParaOTecnico(sys Sistema, oQue, id string, desfecho desfecho, err error) error {
	sys.Anotar(id + ": " + err.Error())
	var aviso *falha.Aviso
	if errors.As(err, &aviso) {
		return aviso // already plain Portuguese, shown as it is
	}
	texto, codigo := falha.Texto(err), falha.Codigo(err)
	if texto == "" {
		texto = oQue
		codigo = id
	}
	fim := "."
	switch desfecho {
	case desfechoDesfeito:
		fim = "; o computador foi deixado como estava."
	case desfechoDoZero:
		fim = ". Como você escolheu começar do zero, a instalação antiga pode já ter sido apagada: este computador pode estar sem o agente (e sem o registro antigo). Gere um código novo na ficha da máquina e rode o instalador de novo."
	}
	return fmt.Errorf("não foi possível %s%s Se precisar de ajuda, informe este código à Cybertec: %s (o detalhe ficou no registro do instalador)", texto, fim, codigo)
}

// sistemaSeguro is the Sistema whose log never receives a secret: the installation code (as typed or normalized), the address of
// the server, the name of this computer and the user folder in a path are taken out of every line before it is written.
type sistemaSeguro struct {
	Sistema
	segredos []string
}

func (s *sistemaSeguro) lembrar(valores ...string) {
	for _, v := range valores {
		if v = strings.TrimSpace(v); len(v) >= 3 {
			s.segredos = append(s.segredos, v)
		}
	}
}

func (s *sistemaSeguro) Anotar(detalhe string) { s.Sistema.Anotar(Limpar(detalhe, s.segredos)) }

var pastaDeUsuario = regexp.MustCompile(`(?i)([a-z]:\\users\\)[^\\/\s"']+`)

// Limpar takes the secrets out of a log line: each one is replaced by a mark. For an installation code (or a deployment code) both
// the typed form and the form without dashes and spaces are covered; for an address, the whole address, the host and the host:port.
func Limpar(texto string, segredos []string) string {
	var alvos []string
	for _, s := range segredos {
		alvos = append(alvos, s)
		compacto := strings.NewReplacer("-", "", " ", "").Replace(s)
		if len(compacto) == 16 {
			alvos = append(alvos, compacto, compacto[0:4]+"-"+compacto[4:8]+"-"+compacto[8:12]+"-"+compacto[12:16])
		}
		// A deployment code (IMPL + 16 characters) is covered with and without the prefix, with and without dashes.
		if len(compacto) == 20 && strings.EqualFold(compacto[:4], "IMPL") {
			sem := compacto[4:]
			grupos := sem[0:4] + "-" + sem[4:8] + "-" + sem[8:12] + "-" + sem[12:16]
			alvos = append(alvos, compacto, "IMPL-"+grupos, sem, grupos, "IMPL "+strings.ReplaceAll(grupos, "-", " "), strings.ReplaceAll(grupos, "-", " "))
		}
		if u, err := url.Parse(s); err == nil && u.Host != "" {
			alvos = append(alvos, u.Host, u.Hostname())
		}
	}
	for _, a := range alvos {
		if len(a) < 3 {
			continue
		}
		texto = regexp.MustCompile(`(?i)`+regexp.QuoteMeta(a)).ReplaceAllString(texto, "[removido]")
	}
	return pastaDeUsuario.ReplaceAllString(texto, "${1}[usuário]")
}
