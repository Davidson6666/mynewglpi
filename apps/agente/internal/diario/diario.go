// Package diario is the agent's local log: one line per event, with a short event code and a few
// plain fields. It never receives the token, the installation code or any inventory content: events
// are fixed codes, and as a second line of defense every secret the program ever handled is
// registered here and scrubbed from whatever is written.
package diario

import (
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"time"
)

// TamanhoMaximo is the size at which the log file is rotated (one old file is kept).
const TamanhoMaximo = 1 << 20

// Diario writes lines to a writer, scrubbing registered secrets.
type Diario struct {
	mu       sync.Mutex
	saida    io.Writer
	fechar   io.Closer
	segredos []string
	agora    func() time.Time
	// Gancho, when set, is called after each line with the event code and its pairs (2026-11-15: the events of the diagnosis come from here).
	// It must not write to the diary.
	Gancho func(codigo string, pares []string)
}

// Novo writes to any writer (tests, console).
func Novo(w io.Writer) *Diario { return &Diario{saida: w, agora: time.Now} }

// AbrirArquivo opens (and rotates, if needed) the log file.
func AbrirArquivo(caminho string) (*Diario, error) {
	if info, err := os.Stat(caminho); err == nil && info.Size() >= TamanhoMaximo {
		_ = os.Remove(caminho + ".1")
		_ = os.Rename(caminho, caminho+".1")
	}
	f, err := os.OpenFile(caminho, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return nil, err
	}
	d := Novo(f)
	d.fechar = f
	return d, nil
}

// Fechar closes the file, if there is one.
func (d *Diario) Fechar() error {
	if d.fechar != nil {
		return d.fechar.Close()
	}
	return nil
}

// Segredo registers a value that must never appear in the log (a token, a code).
func (d *Diario) Segredo(valor string) {
	if len(valor) < 6 {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.segredos = append(d.segredos, valor)
}

// Evento writes one line: time, event code, and key=value pairs (pairs: chave, valor, chave, valor...).
func (d *Diario) Evento(codigo string, pares ...string) {
	var b strings.Builder
	b.WriteString(d.agora().UTC().Format(time.RFC3339))
	b.WriteByte(' ')
	b.WriteString(limpar(codigo))
	for i := 0; i+1 < len(pares); i += 2 {
		fmt.Fprintf(&b, " %s=%s", limpar(pares[i]), limpar(pares[i+1]))
	}
	b.WriteByte('\n')
	d.mu.Lock()
	defer d.mu.Unlock()
	linha := b.String()
	for _, s := range d.segredos {
		linha = strings.ReplaceAll(linha, s, "[segredo]")
	}
	_, _ = io.WriteString(d.saida, linha)
	if d.Gancho != nil {
		d.Gancho(codigo, pares)
	}
}

// limpar keeps one value on one line, short, and without control characters.
func limpar(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, s)
	if len(s) > 200 {
		s = s[:200]
	}
	return s
}
