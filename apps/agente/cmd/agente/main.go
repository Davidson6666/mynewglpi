//go:build windows

// Command agente is the Cybertec collection agent (stage 5, step 2: Windows, heartbeat only).
//
//	agente                                        (double click) guided installation
//	agente instalar --servidor https://servidor   (administrator) installs and starts the service
//	agente registrar [--codigo XXXX-XXXX-XXXX-XXXX] (administrator) enrolls with an installation code
//	agente status                                  shows the service and the agent state
//	agente remover                                 (administrator) removes the service and its data
//	agente executar [--pasta DIR] ...              runs in the foreground (development)
//	agente versao
//
// The agent only sends data out. It opens no port and receives no command.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows/svc"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/atalho"
	"cybertec/agente/internal/atualizacao"
	"cybertec/agente/internal/coleta_windows"
	"cybertec/agente/internal/config"
	"cybertec/agente/internal/diario"
	"cybertec/agente/internal/estado"
	"cybertec/agente/internal/eventos"
	"cybertec/agente/internal/guiado"
	"cybertec/agente/internal/impressao"
	"cybertec/agente/internal/inventario"
	"cybertec/agente/internal/nucleo"
	"cybertec/agente/internal/papel"
	"cybertec/agente/internal/pessoas"
	"cybertec/agente/internal/segredo"
	"cybertec/agente/internal/servico"
	"cybertec/agente/internal/servidor"
	"cybertec/agente/internal/versao"
)

func main() {
	// Started by the service manager: no arguments to read, just run.
	if servico.EhServico() {
		// The second service (the privileged half of the self-update) is started with the argument "atualizador".
		if len(os.Args) > 1 && os.Args[1] == "atualizador" {
			if err := servico.ExecutarAtualizador(); err != nil {
				os.Exit(1)
			}
			os.Exit(0)
		}
		// The third service (the privileged half of the remote actions) is started with the argument "executor".
		if len(os.Args) > 1 && os.Args[1] == "executor" {
			if err := servico.ExecutarExecutor(); err != nil {
				os.Exit(1)
			}
			os.Exit(0)
		}
		os.Exit(rodarComoServico())
	}
	if len(os.Args) < 2 {
		// Started by a double click (or by hand with no arguments) on a console: the guided installation.
		if stdinEhConsole() {
			if err := rodarInstalacao(guiado.Opcoes{Interativo: true}, true); err != nil {
				fmt.Fprintln(os.Stderr, "Erro:", err)
				os.Exit(1)
			}
			os.Exit(0)
		}
		uso()
		os.Exit(2)
	}
	cmd, args := os.Args[1], os.Args[2:]
	var err error
	switch cmd {
	case "servico":
		// Only meaningful under the service manager (handled above); run by hand it is an error.
		err = errors.New("este comando é só para o gerenciador de serviços do Windows")
	case "instalar":
		err = cmdInstalar(args)
	case "registrar":
		err = cmdRegistrar(args)
	case "status":
		err = cmdStatus()
	case "remover":
		err = cmdRemover()
	case "acoes-remotas":
		err = cmdAcoesRemotas(args)
	case "atalho":
		err = cmdAtalho(args)
	case "pessoas":
		err = cmdPessoas(args)
	case "papel-de-parede":
		// Started by the executor INSIDE the session of the logged-in user (2026-11-06): `papel-de-parede aplicar <arquivo> <estilo>`. It
		// accepts only the file this system makes, in the folder of the wallpapers, and a style of the list (internal/papel).
		pasta, errPasta := servico.PastaDoPapel()
		if errPasta != nil {
			os.Exit(papel.SaiFalhou)
		}
		os.Exit(papel.Executar(args, pasta, papel.Aplicar))
	case "executar":
		err = cmdExecutar(args)
	case "versao", "--versao", "-v":
		if atualizacao.ComChavesDeTeste() {
			fmt.Println("agente", versao.Atual, "(compilação de teste: aceita uma chave de teste para atualizações)")
		} else {
			fmt.Println("agente", versao.Atual)
		}
	default:
		uso()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "Erro:", err)
		os.Exit(1)
	}
}

func uso() {
	fmt.Fprint(os.Stderr, `Agente de coleta Cybertec

  agente                                         (clicar duas vezes) instalação guiada: pergunta o endereço e o código
  agente instalar --servidor https://endereço [--codigo XXXX-XXXX-XXXX-XXXX]
                                                 instala e inicia o serviço, sem perguntas (administrador)
  agente instalar --atualizar [--servidor ...]   atualiza o programa e mantém o registro (administrador)
  agente instalar --do-zero --confirmo-apagar --servidor ... [--codigo ...]
                                                 apaga a instalação e o registro e instala de novo (administrador)
  agente registrar [--codigo CÓDIGO]      registra com o código de instalação ou de implantação IMPL-... (administrador)
  agente atalho criar [--portal URL]|remover      cria ou tira o atalho "Abrir chamado" da área de trabalho (administrador)
  agente acoes-remotas ligar|desligar            liga ou desliga as ações remotas desta máquina (administrador)
  agente pessoas informar [--pessoa "Nome|Setor|e-mail"] ...
                                                 diz ao sistema quem usa este computador, até 5 (administrador)
  agente status                                  mostra o serviço e a situação do agente
  agente remover                                 remove o serviço e apaga os dados (administrador)
  agente versao
`)
}

// ---------- Wiring ----------

// montar builds the agent around a data folder.
func montar(pasta string, servidorURL string) (*nucleo.Agente, *diario.Diario, error) {
	caminhos := config.NovosCaminhos(pasta)
	var cfg config.Config
	migrou := false
	if servidorURL != "" {
		cfg = config.Config{Servidor: servidorURL}
	} else {
		// Server move (2026-11-18): an agent still pointing to the old Render address switches, once, to the store's address, but only
		// when the new one answers its health check. Both addresses are written in internal/config/migrar.go (locked by tests in
		// internal/regras/migracao_test.go). When the new address is down, the agent simply stays on the old one and tries again at the next start.
		c, mudou, err := config.MigrarServidor(caminhos.Config, novoServidorSaudavel)
		if err != nil {
			return nil, nil, fmt.Errorf("configuração: %w", err)
		}
		cfg, migrou = c, mudou
	}
	base, err := cfg.BaseURL()
	if err != nil {
		return nil, nil, err
	}
	if err := os.MkdirAll(pasta, 0o700); err != nil {
		return nil, nil, err
	}
	log, err := diario.AbrirArquivo(caminhos.Log)
	if err != nil {
		return nil, nil, err
	}
	if migrou {
		log.Evento("servidor_migrado", "para", base.Host)
	}
	cliente := servidor.Novo(base, versao.Atual)
	// The problems the agent writes in its own log also become fixed codes for the server (diagnosis, 2026-11-15).
	problemas := eventos.Abrir(caminhos.Eventos, nil)
	log.Gancho = problemas.DoDiario()
	return &nucleo.Agente{
		Eventos:   problemas,
		Servidor:  cliente,
		Token:     segredo.ArquivoToken{Caminho: caminhos.Token, Cofre: segredo.DPAPI{}},
		Fonte:     impressao.FonteWindows{},
		Coletor:   coleta_windows.Novo(versao.Atual, time.Now()),
		CofreFila: segredo.DPAPI{},
		Caminhos:  caminhos,
		Diario:    log,
		Versao:    versao.Atual,
		Atualizacao: nucleo.ConfigAtualizacao{
			Ativa:              cfg.AtualizacaoAutomatica,
			Servidor:           cliente,
			Chaves:             atualizacao.ChavesEmbutidas(),
			Plataforma:         atualizacao.PlataformaWindows,
			IniciarAtualizador: servico.IniciarAtualizador,
		},
		AtalhoPc: nucleo.ConfigAtalhoPc{
			Servidor:        cliente,
			HostsExtras:     hostsDoPortal(cfg.Portal),
			CaminhoDoAtalho: servico.CaminhoDoAtalho,
			CaminhoDoIcone:  caminhoDoIcone,
		},
		Saude: nucleo.ConfigSaude{
			Iniciar: servico.IniciarExecutor,
			Ler: func() (*inventario.SaudePrivilegiada, time.Time, bool) {
				return servico.LerSaudePrivilegiada(caminhos.Pasta)
			},
		},
		Acoes: nucleo.ConfigAcoes{
			Ativa:         cfg.AcoesRemotas,
			Servidor:      cliente,
			Iniciar:       servico.IniciarExecutor,
			CaminhoDoNfo:  func(id string) (string, error) { return acoes.CaminhoDoNfo(caminhos.Pasta, id) },
			PastaDePapeis: func() string { return acoes.PastaDeEntradaDosPapeis(caminhos.Pasta) },
			LerResultado:  func(id string) (acoes.Resultado, bool) { return servico.LerResultadoDaAcao(caminhos.Pasta, id) },
		},
	}, log, nil
}

// novoServidorSaudavel is the check made before the move to the new address: the same restricted client of every other call, asked
// "are you up?" (internal/servidor Saude), within ten seconds.
func novoServidorSaudavel(base *url.URL) bool {
	ctx, cancelar := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelar()
	return servidor.Novo(base, versao.Atual).Saude(ctx)
}

// hostsDoPortal is the host of the portal address an administrator set (empty when none): the link of the shortcut may point to it.
func hostsDoPortal(portal string) []string {
	if portal == "" {
		return nil
	}
	u, err := url.Parse(portal)
	if err != nil || u.Host == "" {
		return nil
	}
	return []string{u.Host}
}

// caminhoDoIcone is where the icon of the shortcut lives (next to agente.exe), or "" when that folder is unknown.
func caminhoDoIcone() string {
	programa, err := servico.PastaPrograma()
	if err != nil {
		return ""
	}
	return filepath.Join(programa, atalho.NomeDoIcone)
}

func rodarComoServico() int {
	pasta, err := servico.PastaDados()
	if err != nil {
		return 1
	}
	ag, log, err := montar(pasta, "")
	if err != nil {
		// Without a log there is nowhere to say why. Try the console of the service manager.
		fmt.Fprintln(os.Stderr, "erro ao iniciar:", err)
		return 1
	}
	defer log.Fechar()
	h := &servico.Manipulador{Executar: func(ctx context.Context, codigo string) error {
		if codigo != "" {
			// A failed enrollment is already recorded in estado.json and in the log; the agent keeps
			// whatever token it had.
			_ = ag.Registrar(ctx, codigo)
		}
		return ag.Executar(ctx)
	}}
	if err := servico.Rodar(h); err != nil {
		log.Evento("servico_falhou")
		return 1
	}
	return 0
}

// ---------- Commands ----------

func cmdInstalar(args []string) error {
	fs := flag.NewFlagSet("instalar", flag.ContinueOnError)
	srv := fs.String("servidor", "", "endereço do servidor, https://...")
	cod := fs.String("codigo", "", "código de instalação (registra a máquina na mesma hora)")
	atualizar := fs.Bool("atualizar", false, "atualiza o programa de uma instalação existente e mantém o registro")
	doZero := fs.Bool("do-zero", false, "apaga a instalação existente (e o registro) e instala de novo")
	confirmo := fs.Bool("confirmo-apagar", false, "confirma que --do-zero pode apagar o registro desta máquina")
	perguntar := fs.Bool("perguntar", false, "faz a conversa guiada mesmo sem console (as respostas vêm da entrada padrão): para testes")
	if err := fs.Parse(args); err != nil {
		return err
	}
	// With no option at all and a person at the keyboard, the program asks; with options it asks nothing.
	op := guiado.Opcoes{Servidor: *srv, Codigo: *cod, Atualizar: *atualizar, DoZero: *doZero, ConfirmoApagar: *confirmo}
	op.Interativo = *perguntar || (len(args) == 0 && stdinEhConsole())
	return rodarInstalacao(op, false)
}

func cmdRegistrar(args []string) error {
	fs := flag.NewFlagSet("registrar", flag.ContinueOnError)
	cod := fs.String("codigo", "", "código de instalação da máquina ou código de implantação do cliente (IMPL-...)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	codigo := *cod
	if codigo == "" {
		fmt.Fprint(os.Stderr, "Código: ")
		linha, err := bufio.NewReader(os.Stdin).ReadString('\n')
		if err != nil && linha == "" {
			return errors.New("nenhum código informado")
		}
		codigo = strings.TrimSpace(linha)
	}
	if _, err := nucleo.NormalizarCodigo(codigo); err != nil {
		return err
	}
	r, err := servico.Registrar(codigo, 90*time.Second)
	if err != nil {
		return err
	}
	switch r.Resultado {
	case "ok":
		if r.Pendente {
			fmt.Println("Registrado. A máquina foi cadastrada no cliente e aguarda a aprovação da equipe Cybertec.")
			return nil
		}
		fmt.Println("Registrado. A máquina deve aparecer como Online na ficha em alguns instantes.")
		return nil
	case "esgotado":
		return errors.New("esse código já cadastrou todas as máquinas que podia: peça um código novo à equipe")
	case "recusado":
		return errors.New("código inválido, vencido, cancelado ou já usado: peça um código novo")
	case "bloqueado":
		return errors.New("muitas tentativas com código errado: aguarde 15 minutos")
	default:
		return errors.New("o registro falhou: veja o arquivo agente.log na pasta de dados")
	}
}

// cmdAtalho makes or removes the desktop shortcut "Abrir chamado" (administrator).
func cmdAtalho(args []string) error {
	if len(args) < 1 || (args[0] != "criar" && args[0] != "remover") {
		return errors.New("use: agente atalho criar [--conta [--portal https://endereço]]   ou   agente atalho remover")
	}
	if args[0] == "remover" {
		if err := servico.RemoverAtalho(); err != nil {
			return err
		}
		fmt.Println("Atalho removido (se existia).")
		return nil
	}
	fs := flag.NewFlagSet("atalho criar", flag.ContinueOnError)
	portal := fs.String("portal", "", "endereço do portal do cliente, se for diferente do endereço do servidor (só com --conta)")
	conta := fs.Bool("conta", false, "atalho antigo: abre o portal com entrada por e-mail e senha, em vez do portal deste computador")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	var caminho string
	var err error
	if *conta || *portal != "" {
		caminho, err = servico.CriarAtalho(*portal, 90*time.Second)
	} else {
		caminho, err = servico.CriarAtalhoDoComputador()
	}
	if err != nil {
		return err
	}
	fmt.Println("Atalho criado em", caminho)
	return nil
}

// listaDePessoas collects every --pessoa of the command line.
type listaDePessoas []string

func (l *listaDePessoas) String() string     { return strings.Join(*l, "; ") }
func (l *listaDePessoas) Set(v string) error { *l = append(*l, v); return nil }

// cmdPessoas tells the system who uses this computer (administrator): up to five names, each with an optional sector and e-mail, typed at the
// installation. The service sends them at its next heartbeat, and only while the machine waits for the team's approval.
func cmdPessoas(args []string) error {
	if len(args) < 1 || args[0] != "informar" {
		return errors.New(`use: agente pessoas informar --pessoa "Nome completo|Setor|e-mail" [--pessoa ...]  (até 5; sem nenhuma, fica uma lista vazia)`)
	}
	fs := flag.NewFlagSet("pessoas informar", flag.ContinueOnError)
	var brutas listaDePessoas
	fs.Var(&brutas, "pessoa", `nome completo e, se quiser, o setor e o e-mail depois de barras: "Maria da Silva|Financeiro|maria@empresa.com.br" (repita para mais de uma)`)
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	lista, err := pessoas.LerTodas(brutas)
	if err != nil {
		return err
	}
	if _, err := servico.InformarPessoas(lista); err != nil {
		return err
	}
	if len(lista) == 0 {
		fmt.Println("Nenhuma pessoa informada. O sistema não recebe nada.")
		return nil
	}
	palavra := "pessoas"
	if len(lista) == 1 {
		palavra = "pessoa"
	}
	fmt.Printf("Anotei %d %s. O agente envia ao sistema em alguns minutos, e a equipe vê na ficha da máquina.\n", len(lista), palavra)
	return nil
}

// cmdAcoesRemotas turns the remote actions of this machine on or off (administrator). The customer must also have them on in the server.
func cmdAcoesRemotas(args []string) error {
	if len(args) != 1 || (args[0] != "ligar" && args[0] != "desligar") {
		return errors.New("use: agente acoes-remotas ligar   ou   agente acoes-remotas desligar")
	}
	ligar := args[0] == "ligar"
	if err := servico.DefinirAcoesRemotas(ligar); err != nil {
		return err
	}
	if ligar {
		fmt.Println("Ações remotas LIGADAS nesta máquina. Elas só funcionam se o cliente também estiver com o recurso ligado no sistema.")
	} else {
		fmt.Println("Ações remotas DESLIGADAS nesta máquina.")
	}
	return nil
}

func cmdStatus() error {
	st, instalado, err := servico.SituacaoDoServico()
	if err != nil {
		return err
	}
	if !instalado {
		fmt.Println("Serviço: não instalado")
		return nil
	}
	fmt.Println("Serviço:", nomeDoEstado(st))
	pasta, err := servico.PastaDados()
	if err != nil {
		return err
	}
	e, err := estado.Carregar(config.NovosCaminhos(pasta).Estado)
	if err != nil {
		fmt.Println("Situação do agente: sem permissão para ler os dados (execute como administrador)")
		return nil
	}
	for _, linha := range estado.Descrever(e) {
		fmt.Println(linha)
	}
	return nil
}

func cmdRemover() error {
	r, err := servico.Remover()
	if err != nil {
		return err
	}
	fmt.Println("Serviço removido:", simNao(r.ServicoRemovido))
	fmt.Println("Token e segredo local apagados:", simNao(r.SegredosApagados))
	fmt.Println("Dados apagados:", simNao(r.DadosRemovidos))
	fmt.Println("Programa apagado:", simNao(r.ProgramaRemovido))
	for _, a := range r.Avisos {
		fmt.Println("Aviso:", a)
	}
	if r.ProgramaAgendado {
		fmt.Println()
		fmt.Println("ATENÇÃO: a pasta do programa só vai sumir depois que o Windows for reiniciado.")
		fmt.Println("Isso é normal: o programa que está rodando agora não consegue se apagar sozinho, então o")
		fmt.Println("Windows termina o serviço no próximo reinício. Não sobrou nada funcionando: o agente já")
		fmt.Println("foi desligado e não envia mais nada. Reinicie o computador quando for conveniente.")
	}
	return nil
}

// cmdExecutar runs in the foreground with the CURRENT user's DPAPI: for development only.
func cmdExecutar(args []string) error {
	fs := flag.NewFlagSet("executar", flag.ContinueOnError)
	pasta := fs.String("pasta", "", "pasta de dados (obrigatória)")
	srv := fs.String("servidor", "", "endereço do servidor (https://...)")
	cod := fs.String("codigo", "", "código de instalação, para registrar antes de rodar")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *pasta == "" {
		return errors.New("informe --pasta (executar é só para desenvolvimento)")
	}
	caminhos := config.NovosCaminhos(*pasta)
	if *srv != "" {
		if err := os.MkdirAll(*pasta, 0o700); err != nil {
			return err
		}
		if err := config.Salvar(caminhos.Config, config.Config{Servidor: *srv}); err != nil {
			return err
		}
	}
	ag, log, err := montar(*pasta, "")
	if err != nil {
		return err
	}
	defer log.Fechar()
	ctx, parar := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer parar()
	if *cod != "" {
		if err := ag.Registrar(ctx, *cod); err != nil {
			return err
		}
		fmt.Println("Registrado.")
	}
	fmt.Println("Rodando. Ctrl+C para parar.")
	return ag.Executar(ctx)
}

func nomeDoEstado(s svc.State) string {
	switch s {
	case svc.Running:
		return "em execução"
	case svc.Stopped:
		return "parado"
	case svc.StartPending:
		return "iniciando"
	case svc.StopPending:
		return "parando"
	default:
		return fmt.Sprintf("estado %d", s)
	}
}

func simNao(b bool) string {
	if b {
		return "sim"
	}
	return "não"
}
