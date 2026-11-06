package servico

import (
	"errors"
	"fmt"
	"os"

	"cybertec/agente-legado/internal/config"
)

// Relatorio says what Remover did.
type Relatorio struct {
	ServicoRemovido  bool
	SegredosApagados bool
	DadosRemovidos   bool
	ProgramaRemovido bool
	// ProgramaAgendado: part of the program folder is in use (the running program cannot delete itself) and was marked
	// for deletion at the next restart of Windows.
	ProgramaAgendado bool
	Avisos           []string
}

// RegistrarPrograma turns what happened to the program folder into the report: gone now, marked for the restart, or a
// warning that tells the technician to delete it by hand.
func (r *Relatorio) RegistrarPrograma(pasta string, res ResultadoArvore, err error) {
	switch {
	case err != nil:
		r.Avisos = append(r.Avisos, "não consegui apagar a pasta do programa ("+pasta+"): "+err.Error())
	case res.Apagada:
		r.ProgramaRemovido = true
	case len(res.Falhas) == 0:
		r.ProgramaAgendado = true
	default:
		r.Avisos = append(r.Avisos, fmt.Sprintf("%d item(ns) da pasta do programa (%s) não puderam ser apagados nem marcados para o reinício; apague a pasta à mão", len(res.Falhas), pasta))
	}
}

// ApagarSegredosLocais erases the token (and what could hold a copy of it) and the offline queue with its key from the data folder,
// BEFORE the rest of the folder and the program are touched. Removing the program can fail (the
// running program is the one doing it), and then what must never stay behind is the secret. It
// returns an error if the token file is still there afterwards, so the removal does not report
// success with a token left on the disk.
func ApagarSegredosLocais(pasta string) error {
	c := config.NovosCaminhos(pasta)
	// The token, the temporary file of an interrupted atomic write, and the state (which holds the
	// registration result and the stop mark, and is useless without the token), and the queue of inventories that
	// were not delivered yet, with the key that opens it (uninstalling erases the queue: D6).
	var falhas []error
	for _, caminho := range []string{c.Token, c.Token + ".tmp", c.Estado, c.Estado + ".tmp", c.Fila, c.Fila + ".tmp", c.FilaChave, c.FilaChave + ".tmp"} {
		if err := os.Remove(caminho); err != nil && !errors.Is(err, os.ErrNotExist) {
			falhas = append(falhas, fmt.Errorf("apagar %s: %w", caminho, err))
		}
	}
	for _, caminho := range []string{c.Token, c.Token + ".tmp"} {
		if _, err := os.Stat(caminho); err == nil {
			falhas = append(falhas, fmt.Errorf("o token continua em %s", caminho))
		}
	}
	for _, caminho := range []string{c.Fila, c.Fila + ".tmp", c.FilaChave, c.FilaChave + ".tmp"} {
		if _, err := os.Stat(caminho); err == nil {
			falhas = append(falhas, fmt.Errorf("a fila continua em %s", caminho))
		}
	}
	return errors.Join(falhas...)
}
