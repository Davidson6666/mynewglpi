// Package estado keeps the agent's small, non-secret state on disk (estado.json): whether it is
// enrolled, the last result of the heartbeat, the result of the last enrollment, and the "stopped"
// mark that a 401 leaves. The token is NOT here (it has its own DPAPI-protected file).
package estado

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"time"

	"cybertec/agente-legado/internal/arquivo"
)

// Parado is written when the server answers 401: the agent stops sending and stays idle, across
// restarts, until a person enrolls it again with a new installation code.
type Parado struct {
	Motivo string    `json:"motivo"`
	Em     time.Time `json:"em"`
}

// Registro is the result of the last enrollment attempt (read by `agente registrar`).
type Registro struct {
	Resultado string    `json:"resultado"` // ok, recusado, bloqueado, esgotado, erro
	Em        time.Time `json:"em"`
	// Pendente is true when the machine was deployed by a customer code and waits for the team to approve it.
	Pendente bool `json:"pendente,omitempty"`
}

// Inventario is what the agent remembers about the last inventory: the fingerprint of the stable part
// that the server accepted (so that an unchanged machine sends nothing, even after a restart), when it
// went out and how the last try ended. It holds no inventory data.
type Inventario struct {
	UltimoHash      string     `json:"ultimoHash,omitempty"`
	UltimoEnvioEm   *time.Time `json:"ultimoEnvioEm,omitempty"`
	UltimoResultado string     `json:"ultimoResultado,omitempty"` // ok, ja_existia, igual, recusado, falha
	// NaFila is how many inventories wait in the offline queue (a number only, never their content).
	NaFila int `json:"naFila,omitempty"`
}

// Atualizacao is what the agent remembers about the self-update (stage 5, step 6): when to ask again, the version it refused
// (and when), and the update that is in course. It holds no file and no content, only versions and times.
type Atualizacao struct {
	ProximaConsultaEm *time.Time `json:"proximaConsultaEm,omitempty"`
	// UltimaRecusa is the version that was refused and when: the same version is not tried again for 24 hours.
	UltimaRecusaVersao string     `json:"ultimaRecusaVersao,omitempty"`
	UltimaRecusaEm     *time.Time `json:"ultimaRecusaEm,omitempty"`
	// UltimaDica is the last stable version announced by the heartbeat that the agent already acted on (2026-11-06): a hint makes it
	// ask at once, once per announced version.
	UltimaDica string `json:"ultimaDica,omitempty"`
	// EmCursoVersao is the version being swapped in (the updater was started for it) and since when.
	EmCursoVersao string     `json:"emCursoVersao,omitempty"`
	EmCursoDesde  *time.Time `json:"emCursoDesde,omitempty"`
}

// Estado is the content of estado.json.
type Estado struct {
	Registrado bool `json:"registrado"`
	// MaquinaID is the id of this machine in the server (asked once; only an id), used for the desktop shortcut.
	MaquinaID string `json:"maquinaId,omitempty"`
	// PessoasEnviadas is the fingerprint of the "who uses this computer" list the server already has (or refused for good): a hash only.
	PessoasEnviadas            string       `json:"pessoasEnviadas,omitempty"`
	IntervaloBatimentoSegundos int          `json:"intervaloBatimentoSegundos,omitempty"`
	UltimoBatimentoEm          *time.Time   `json:"ultimoBatimentoEm,omitempty"`
	UltimoResultado            string       `json:"ultimoResultado,omitempty"`
	Parado                     *Parado      `json:"parado,omitempty"`
	Registro                   *Registro    `json:"registro,omitempty"`
	Situacao                   string       `json:"situacao,omitempty"` // aguardando_registro, ativo, parado, token_ilegivel
	Inventario                 *Inventario  `json:"inventario,omitempty"`
	Atualizacao                *Atualizacao `json:"atualizacao,omitempty"`
}

// Carregar reads the state; a missing file is an empty state.
func Carregar(caminho string) (Estado, error) {
	var e Estado
	dados, err := os.ReadFile(caminho)
	if errors.Is(err, os.ErrNotExist) {
		return e, nil
	}
	if err != nil {
		return e, err
	}
	dados = bytes.TrimPrefix(dados, []byte{0xEF, 0xBB, 0xBF}) // a file saved by an editor may start with a byte order mark
	if err := json.Unmarshal(dados, &e); err != nil {
		// A corrupt state file must not lock the agent: start from an empty state.
		return Estado{}, nil
	}
	return e, nil
}

// Salvar writes the state atomically.
func Salvar(caminho string, e Estado) error {
	dados, err := json.MarshalIndent(e, "", "  ")
	if err != nil {
		return err
	}
	return arquivo.EscreverAtomico(caminho, dados)
}
