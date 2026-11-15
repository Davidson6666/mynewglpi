// Package config holds the agent's configuration: the server address and the folder layout.
// Nothing secret is ever stored here (the token lives in its own DPAPI-protected file).
package config

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"cybertec/agente/internal/arquivo"
)

// Config is the content of config.json.
type Config struct {
	// Servidor is the server's base address: https://host or https://host:port, nothing else.
	Servidor string `json:"servidor"`
	// AtualizacaoAutomatica turns the self-update on (stage 5, step 6). Off unless an administrator sets it: it only makes
	// sense with the release keys inside the program (and, for real customers, with the signed program: docs/go-live.md A3).
	AtualizacaoAutomatica bool `json:"atualizacaoAutomatica,omitempty"`
	// AcoesRemotas turns on the remote actions (stage 5, step 8): the agent waits for actions of the fixed catalog. Off unless the
	// installer is told to (`--acoes-remotas`); the customer must also have the feature on in the server.
	AcoesRemotas bool `json:"acoesRemotas,omitempty"`
	// Portal is the address of the customer portal for the desktop shortcut. Empty = the same address as the server (the usual case:
	// one site for the screens and the API).
	Portal string `json:"portal,omitempty"`
}

// ErrServidorInvalido is returned for an address that the agent refuses to talk to.
var ErrServidorInvalido = errors.New("endereço do servidor inválido")

// ValidarServidor accepts only an HTTPS address with a host, an optional port, and no user, path,
// query or fragment. There is no way to configure plain HTTP: the agent has no such code path.
func ValidarServidor(bruto string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(bruto))
	if err != nil {
		return nil, fmt.Errorf("%w: não foi possível ler o endereço", ErrServidorInvalido)
	}
	if u.Scheme != "https" {
		return nil, fmt.Errorf("%w: use https://", ErrServidorInvalido)
	}
	if u.Hostname() == "" {
		return nil, fmt.Errorf("%w: falta o nome do servidor", ErrServidorInvalido)
	}
	if u.User != nil {
		return nil, fmt.Errorf("%w: não use usuário ou senha no endereço", ErrServidorInvalido)
	}
	if u.Path != "" && u.Path != "/" {
		return nil, fmt.Errorf("%w: informe só o servidor, sem caminho", ErrServidorInvalido)
	}
	if u.RawQuery != "" || u.Fragment != "" || u.Opaque != "" {
		return nil, fmt.Errorf("%w: informe só o servidor", ErrServidorInvalido)
	}
	if p := u.Port(); p != "" {
		n, err := strconv.Atoi(p)
		if err != nil || n < 1 || n > 65535 {
			return nil, fmt.Errorf("%w: porta inválida", ErrServidorInvalido)
		}
	}
	return &url.URL{Scheme: "https", Host: u.Host}, nil
}

// BaseURL returns the validated address.
func (c Config) BaseURL() (*url.URL, error) { return ValidarServidor(c.Servidor) }

// Caminhos are the files of the agent inside its data folder.
type Caminhos struct {
	Pasta  string
	Config string
	Token  string
	Estado string
	Log    string
	// Fila and FilaChave are the offline queue (encrypted) and its key (protected by the service account).
	Fila      string
	FilaChave string
	// Pessoas is "who uses this computer" (stage 5, step 9): written by an administrator, sent once by the service.
	Pessoas string
	// Eventos holds the codes of the problems that wait to be sent to the server (diagnosis, 2026-11-15).
	Eventos string
}

// NovosCaminhos lays out the files inside `pasta`.
func NovosCaminhos(pasta string) Caminhos {
	return Caminhos{
		Pasta:     pasta,
		Config:    filepath.Join(pasta, "config.json"),
		Token:     filepath.Join(pasta, "token.dpapi"),
		Estado:    filepath.Join(pasta, "estado.json"),
		Log:       filepath.Join(pasta, "agente.log"),
		Fila:      filepath.Join(pasta, "fila.bin"),
		FilaChave: filepath.Join(pasta, "fila.chave"),
		Pessoas:   filepath.Join(pasta, "pessoas.json"),
		Eventos:   filepath.Join(pasta, "eventos.json"),
	}
}

// Carregar reads and validates config.json.
func Carregar(caminho string) (Config, error) {
	var c Config
	dados, err := os.ReadFile(caminho)
	if err != nil {
		return c, err
	}
	// A file saved by Notepad (or by PowerShell 5) starts with a byte order mark: not a reason to refuse it.
	dados = bytes.TrimPrefix(dados, []byte{0xEF, 0xBB, 0xBF})
	if err := json.Unmarshal(dados, &c); err != nil {
		return c, fmt.Errorf("config.json ilegível: %w", err)
	}
	if _, err := c.BaseURL(); err != nil {
		return c, err
	}
	return c, nil
}

// Salvar writes config.json (the address only).
func Salvar(caminho string, c Config) error {
	if _, err := c.BaseURL(); err != nil {
		return err
	}
	dados, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	return arquivo.EscreverAtomico(caminho, dados)
}
