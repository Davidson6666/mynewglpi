package servico

import (
	"errors"
	"fmt"
	"os"

	"cybertec/agente/internal/config"
)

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
