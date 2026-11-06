// Package falha is how the installer tells a failure to the technician: a plain sentence about the step that failed and a short
// code, never the path of a file or the sentence of the system. The technical detail goes to the installer's own log.
package falha

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Passo is a step of the installation that failed. Texto is the sentence the technician reads, in the infinitive ("gravar o
// endereço do servidor"), ID is a short stable word for the step, Err is the detail for the log.
type Passo struct {
	ID    string
	Texto string
	Err   error
}

func (p *Passo) Error() string {
	if p.Err == nil {
		return p.Texto
	}
	return p.Texto + ": " + p.Err.Error()
}

func (p *Passo) Unwrap() error { return p.Err }

// De wraps err as the failure of a step. A nil err stays nil.
func De(id, texto string, err error) error {
	if err == nil {
		return nil
	}
	return &Passo{ID: id, Texto: texto, Err: err}
}

// Aviso is a message that is already plain Portuguese and is shown as it is (nothing technical in it).
type Aviso struct{ Texto string }

func (a *Aviso) Error() string { return a.Texto }

// Codigo is what the technician reads out: the step and, when the system gave a number, the number ("gravar_endereco-5").
// Failures that are not a step have the code "geral".
func Codigo(err error) string {
	var p *Passo
	if !errors.As(err, &p) {
		return "geral"
	}
	var n syscall.Errno
	if errors.As(p.Err, &n) {
		return p.ID + "-" + strconv.Itoa(int(n))
	}
	return p.ID
}

// Texto is the plain sentence of the failed step ("" when the failure is not a step).
func Texto(err error) string {
	var p *Passo
	if errors.As(err, &p) {
		return p.Texto
	}
	return ""
}

// NomeDoRegistro is the installer's own log, in the temporary folder of whoever runs the installer (the data folder of the agent
// may not exist, or may have just been undone by the rollback). It only receives the technical detail of a failure.
const NomeDoRegistro = "cybertec-instalador.log"

// Anotar adds a line with the time to the log at `caminho`. A failure to write is ignored: the log must never be the reason the
// installer stops.
func Anotar(caminho, linha string, agora time.Time) {
	f, err := os.OpenFile(caminho, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = f.WriteString(agora.Format(time.RFC3339) + " " + strings.ReplaceAll(linha, "\n", " ") + "\n")
}
