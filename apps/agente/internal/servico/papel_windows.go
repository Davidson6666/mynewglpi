//go:build windows

package servico

import (
	"errors"

	"cybertec/agente/internal/acoes"
)

// The wallpaper of the logged-in user (David, 2026-11-06). Task 6 of the plan fills these in (the session of the user, the folder of the
// pictures, the registry); until then the two actions answer that they cannot be done, which the server turns into "falhou_na_sessao".

// ErrPapelAindaNaoImplementado is what the two actions answer until the system work exists.
var ErrPapelAindaNaoImplementado = errors.New("o papel de parede ainda não está implementado neste executor")

// TrocarPapel is replaced in Task 6.
func (sistemaDoExecutor) TrocarPapel(id, estilo, sha256 string) (string, error) {
	return "", ErrPapelAindaNaoImplementado
}

// LerPapel is replaced in Task 6.
func (sistemaDoExecutor) LerPapel() (acoes.PapelAtual, error) {
	return acoes.PapelAtual{}, ErrPapelAindaNaoImplementado
}
