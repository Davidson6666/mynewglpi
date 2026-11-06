//go:build windows

package main

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"

	"cybertec/agente-legado/internal/falha"
	"cybertec/agente-legado/internal/guiado"
	"cybertec/agente-legado/internal/nucleo"
	"cybertec/agente-legado/internal/servico"
	"cybertec/agente-legado/internal/versao"
)

// sistemaWindows is what the guided installation does to this machine.
type sistemaWindows struct{ exe string }

func (sistemaWindows) EhAdministrador() bool { return servico.EhAdministrador() }

// administrador turns Windows' "access denied" into the clear "run as administrator" message: a reduced token of an
// administrator can look elevated and still be refused by the service manager. It is applied ONLY where the service manager is
// first opened (Situacao): once that works, an "access denied" in a later step (writing the configuration, replacing the
// file...) is a real failure of that step and must be reported as such, with the computer left as it was.
func administrador(err error) error {
	if err != nil && servico.EhAcessoNegado(err) {
		return guiado.ErrPrecisaDeAdministrador
	}
	return err
}

func (sistemaWindows) Situacao() (guiado.Situacao, error) {
	instalado, servidor, registrado, err := servico.Situacao()
	return guiado.Situacao{Instalado: instalado, Servidor: servidor, Registrado: registrado}, administrador(err)
}

func (sistemaWindows) NormalizarCodigo(bruto string) (string, error) {
	return nucleo.NormalizarCodigo(bruto)
}

func (s sistemaWindows) Instalar(servidor string) error {
	return servico.Instalar(s.exe, servidor)
}
func (s sistemaWindows) Atualizar(servidor string) error {
	return servico.Atualizar(s.exe, servidor)
}
func (s sistemaWindows) DoZero(servidor string) error {
	return servico.DoZero(s.exe, servidor)
}

// Anotar keeps the technical detail of a failure in the installer's own log (never on the screen).
func (sistemaWindows) Anotar(detalhe string) {
	falha.Anotar(filepath.Join(os.TempDir(), falha.NomeDoRegistro), detalhe, time.Now())
}

func (sistemaWindows) Registrar(codigo string) (string, error) {
	r, err := servico.Registrar(codigo, 90*time.Second)
	if err != nil {
		return "erro", err
	}
	if r.Resultado == guiado.RegistroOK && r.Pendente {
		return guiado.RegistroPendente, nil
	}
	return r.Resultado, nil
}

// console is the conversation with the technician: questions on the screen, answers from the keyboard.
type console struct {
	entrada *bufio.Reader
	saida   io.Writer
}

func (c console) Ler(pergunta string) (string, error) {
	fmt.Fprint(c.saida, pergunta)
	linha, err := c.entrada.ReadString('\n')
	if err != nil && linha == "" {
		return "", err
	}
	return strings.TrimRight(linha, "\r\n"), nil
}

func (c console) Dizer(texto string) { fmt.Fprintln(c.saida, texto) }

// stdinEhConsole says whether a person is at the keyboard (a console), as opposed to a pipe or a scheduled task.
func stdinEhConsole() bool {
	var modo uint32
	return windows.GetConsoleMode(windows.Handle(os.Stdin.Fd()), &modo) == nil
}

// rodarInstalacao runs the guided installation. `pausa` keeps the window open at the end (the program was started by a double
// click and the window would close before the technician reads the result).
func rodarInstalacao(op guiado.Opcoes, pausa bool) error {
	// The 32-bit program on a 64-bit Windows would go to "Program Files (x86)": the kit chooses the 64-bit one there, and so must whoever runs it by hand.
	if servico.ProgramaDe32EmWindowsDe64() {
		return errors.New("este é o programa de 32 bits e o Windows deste computador é de 64 bits: use o agente-legado-amd64.exe")
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	c := console{entrada: bufio.NewReader(os.Stdin), saida: os.Stdout}
	if op.Interativo {
		c.Dizer("Instalação do agente Cybertec (versão " + versao.Atual + ")")
		c.Dizer("O agente avisa a Cybertec que esta máquina está ligada e, de tempos em tempos, envia a lista do que há nela (programas, serviços, disco, rede). Ele não abre portas, não lê arquivos pessoais e não executa nenhuma ação na máquina: é só o inventário.")
		c.Dizer("")
	}
	err = guiado.Executar(sistemaWindows{exe: exe}, c, op)
	if errors.Is(err, guiado.ErrCancelado) {
		c.Dizer(err.Error())
		err = nil
	}
	if pausa {
		fmt.Fprint(os.Stdout, "\nAperte Enter para fechar esta janela.")
		_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
	}
	return err
}
