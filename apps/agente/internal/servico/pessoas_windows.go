//go:build windows

package servico

import (
	"errors"
	"fmt"

	"cybertec/agente/internal/config"
	"cybertec/agente/internal/pessoas"
)

// InformarPessoas leaves "who uses this computer" (stage 5, step 9) for the service to send to the server (administrator). The service
// reads pessoas.json at its next heartbeat and sends it once, only while the machine waits for the team's approval. Names and sectors
// typed by a person, nothing taken from the machine. Returns the path of the file.
func InformarPessoas(lista []pessoas.Pessoa) (string, error) {
	if !EhAdministrador() {
		return "", errors.New("execute como administrador")
	}
	pasta, err := PastaDados()
	if err != nil {
		return "", err
	}
	caminhos := config.NovosCaminhos(pasta)
	if _, err := config.Carregar(caminhos.Config); err != nil {
		return "", fmt.Errorf("o agente não está instalado nesta máquina (%w)", err)
	}
	if err := pessoas.Salvar(caminhos.Pessoas, lista); err != nil {
		return "", fmt.Errorf("gravar a lista: %w", err)
	}
	return caminhos.Pessoas, nil
}
