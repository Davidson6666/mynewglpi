// Package segredo protects the machine token on disk. On Windows the protection is DPAPI in the
// context of the account that runs the code (the service's virtual account in production): another
// Windows user, even an administrator, cannot decrypt the file, and neither can another machine.
// Never the machine scope (CRYPTPROTECT_LOCAL_MACHINE): that would let any local user decrypt it.
package segredo

import (
	"bytes"
	"errors"
	"fmt"
	"os"

	"cybertec/agente-legado/internal/arquivo"
)

// Cofre encrypts and decrypts small secrets.
type Cofre interface {
	Proteger(texto []byte) ([]byte, error)
	Revelar(cifrado []byte) ([]byte, error)
}

// cabecalho marks a token file and its format version.
var cabecalho = []byte("CBAT1\n")

// ErrArquivoInvalido means the token file is not in the expected format.
var ErrArquivoInvalido = errors.New("arquivo do token em formato desconhecido")

// ErrSemToken means there is no token file (the agent was never enrolled).
var ErrSemToken = errors.New("sem token")

// ArquivoToken keeps the token, protected by a Cofre, in one file.
type ArquivoToken struct {
	Caminho string
	Cofre   Cofre
}

// Gravar protects the token and writes the file atomically. The plaintext is never written.
func (a ArquivoToken) Gravar(token string) error {
	cifrado, err := a.Cofre.Proteger([]byte(token))
	if err != nil {
		return fmt.Errorf("não foi possível proteger o token: %w", err)
	}
	conteudo := append(append([]byte{}, cabecalho...), cifrado...)
	return arquivo.EscreverAtomico(a.Caminho, conteudo)
}

// Ler decrypts the token. It never returns the file content on error.
func (a ArquivoToken) Ler() (string, error) {
	dados, err := os.ReadFile(a.Caminho)
	if errors.Is(err, os.ErrNotExist) {
		return "", ErrSemToken
	}
	if err != nil {
		return "", err
	}
	if !bytes.HasPrefix(dados, cabecalho) {
		return "", ErrArquivoInvalido
	}
	claro, err := a.Cofre.Revelar(dados[len(cabecalho):])
	if err != nil {
		return "", fmt.Errorf("não foi possível abrir o token: %w", err)
	}
	if len(claro) == 0 {
		return "", ErrArquivoInvalido
	}
	return string(claro), nil
}
