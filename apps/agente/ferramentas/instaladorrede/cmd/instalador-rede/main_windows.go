//go:build windows

// instalador-rede: installs the Cybertec agent on the Windows machines of a customer's LAN, from a computer of the team
// (docs/instalador-de-rede.md). It is a tool for technicians: it asks, shows what it will do, and only acts after a typed confirmation.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"os/user"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"

	"cybertec/agente/ferramentas/instaladorrede"
)

var entrada = bufio.NewReader(os.Stdin)

func ler(rotulo string) string {
	fmt.Print(rotulo)
	l, _ := entrada.ReadString('\n')
	return strings.TrimSpace(l)
}

// lerSecreto reads a line without showing what is typed.
func lerSecreto(rotulo string) (string, error) {
	fmt.Print(rotulo)
	h := windows.Handle(os.Stdin.Fd())
	var modo uint32
	if err := windows.GetConsoleMode(h, &modo); err != nil {
		return "", errors.New("este terminal não permite digitar em segredo: abra o PowerShell comum, não um editor")
	}
	if err := windows.SetConsoleMode(h, modo&^windows.ENABLE_ECHO_INPUT); err != nil {
		return "", err
	}
	defer func() { _ = windows.SetConsoleMode(h, modo); fmt.Println() }()
	l, _ := entrada.ReadString('\n')
	return strings.TrimRight(l, "\r\n"), nil
}

func sair(codigo int, formato string, a ...any) {
	fmt.Printf(formato+"\n", a...)
	os.Exit(codigo)
}

func pastaDoKit(flagKit string) string {
	if flagKit != "" {
		return flagKit
	}
	exe, err := os.Executable()
	if err == nil {
		for _, c := range []string{filepath.Join(filepath.Dir(exe), "agente-producao"), filepath.Join(filepath.Dir(exe), "..", "agente-producao"), filepath.Dir(exe)} {
			if _, err := os.Stat(filepath.Join(c, "instalar.ps1")); err == nil {
				return c
			}
		}
	}
	return ler("Pasta do kit do agente (a que tem agente.exe e instalar.ps1): ")
}

func logLocal(tecnico string, quando time.Time, r []instaladorrede.Resultado, p instaladorrede.Pedido) {
	base, err := os.UserCacheDir()
	if err != nil {
		fmt.Println("Aviso: não consegui achar a pasta do registro local:", err)
		return
	}
	dir := filepath.Join(base, "Cybertec", "InstaladorRede")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		fmt.Println("Aviso: não consegui criar a pasta do registro local:", err)
		return
	}
	f, err := os.OpenFile(filepath.Join(dir, "lotes.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		fmt.Println("Aviso: não consegui abrir o registro local:", err)
		return
	}
	defer f.Close()
	if err := instaladorrede.EscreverLog(f, tecnico, quando, r, p); err != nil {
		fmt.Println("Aviso: o registro local não foi gravado:", err)
		return
	}
	fmt.Println("Registro local:", filepath.Join(dir, "lotes.log"))
}

func main() {
	kitFlag := flag.String("kit", "", "pasta do kit do agente (agente.exe e instalar.ps1)")
	flag.Parse()

	fmt.Println("== Instalador de rede Cybertec ==")
	fmt.Println("Instala o agente nas máquinas Windows de uma rede local do cliente, a partir deste computador da equipe.")
	fmt.Println()
	if !strings.EqualFold(ler("Você tem a autorização do cliente para instalar nesta rede? Digite SIM para continuar: "), "SIM") {
		sair(1, "Parei: sem a autorização do cliente a ferramenta não continua.")
	}

	kit, err := instaladorrede.ConferirKit(pastaDoKit(*kitFlag))
	if err != nil {
		sair(1, "Parei: %v", err)
	}
	fmt.Println("Kit conferido:", kit.Pasta)

	ips, err := instaladorrede.ExpandirFaixa(ler("Faixa de endereços da rede do cliente (ex.: 192.168.10.0/24 ou 192.168.10.20-192.168.10.80): "))
	if err != nil {
		sair(1, "Parei: %v", err)
	}
	ctx, parar := signal.NotifyContext(context.Background(), os.Interrupt)
	defer parar()

	fmt.Printf("Procurando máquinas com o WinRM aberto em %d endereços...\n", len(ips))
	achadas := instaladorrede.Descobrir(ctx, ips, instaladorrede.PortaWinRM, 700*time.Millisecond, 64)
	var lista []instaladorrede.Maquina
	for _, m := range achadas {
		if m.PortaAberta {
			lista = append(lista, m)
		}
	}
	if len(lista) == 0 {
		sair(1, "Nenhuma máquina respondeu na porta %d. O WinRM precisa estar ligado nas máquinas (docs/instalador-de-rede.md).", instaladorrede.PortaWinRM)
	}
	for i, m := range lista {
		nome := m.Nome
		if nome == "" {
			nome = "(sem nome)"
		}
		fmt.Printf("  %3d  %-15s  %s\n", i+1, m.IP, nome)
	}
	posicoes, err := instaladorrede.ParseSelecao(ler("Quais instalar? (ex.: todas, 1,3,5-8): "), len(lista))
	if err != nil {
		sair(1, "Parei: %v", err)
	}
	var escolhidos []string
	for _, p := range posicoes {
		escolhidos = append(escolhidos, lista[p].IP)
	}

	usuario := ler("Usuário administrador das máquinas (ex.: .\\Administrador ou DOMINIO\\suporte): ")
	senha, err := lerSecreto("Senha desse administrador (não aparece na tela): ")
	if err != nil {
		sair(1, "Parei: %v", err)
	}
	codigo, err := lerSecreto("Código de implantação do cliente (IMPL-XXXX-XXXX-XXXX-XXXX, não aparece na tela): ")
	if err != nil {
		sair(1, "Parei: %v", err)
	}
	if !instaladorrede.CodigoParece(codigo) {
		sair(1, "Parei: isso não parece um código de implantação (IMPL- e 16 letras e números).")
	}

	fmt.Printf("\nVou instalar o agente em %d máquina(s). Elas aparecem como pendentes no sistema até a equipe aprovar.\n", len(escolhidos))
	if ler("Digite INSTALAR para começar: ") != "INSTALAR" {
		sair(1, "Cancelado. Nada foi feito.")
	}

	pedido := instaladorrede.Pedido{Credencial: instaladorrede.Credencial{Usuario: usuario, Senha: senha}, Codigo: codigo}
	quando := time.Now()
	resultados := instaladorrede.Rodar(ctx, escolhidos,
		instaladorrede.WinRM{Proc: instaladorrede.ProcessoLocal{}, Kit: kit}, pedido, instaladorrede.Opcoes{})

	falhas := 0
	fmt.Println("\n== Relatório ==")
	for _, r := range resultados {
		marca := "OK   "
		if r.Estado != instaladorrede.EstadoInstalada {
			marca = "FALHA"
			falhas++
		}
		fmt.Printf("  %s %-15s %s\n", marca, r.IP, r.Detalhe)
	}
	nome := "desconhecido"
	if u, err := user.Current(); err == nil {
		nome = u.Username
	}
	logLocal(nome, quando, resultados, pedido)
	pedido = instaladorrede.Pedido{}
	senha, codigo = "", ""
	fmt.Printf("\n%d instalada(s), %d com falha. Aprove as máquinas no sistema (página do cliente, \"Máquinas aguardando aprovação\").\n", len(resultados)-falhas, falhas)
	if falhas > 0 {
		os.Exit(1)
	}
}
