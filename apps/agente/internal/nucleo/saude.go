package nucleo

import (
	"context"
	"time"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/inventario"
)

// ConfigSaude is the privileged half of the machine health (David, 2026-11-05): once a day the agent starts the executor with the
// local code ler_saude; the executor reads the disks, the battery, the event log and BitLocker and leaves the numbers in the
// agent's data folder. It runs whether or not the remote actions are on: it only reads.
type ConfigSaude struct {
	// Iniciar starts the executor service with the start arguments (nil = no executor: the inventory goes without this half).
	Iniciar func(args []string) error
	// Ler reads the last reading the executor left and when it was written (false = there is none).
	Ler func() (*inventario.SaudePrivilegiada, time.Time, bool)
}

const (
	// saudeValidaPor: a reading younger than this is used as is; the inventory is daily, so each one carries a fresh reading.
	saudeValidaPor = 20 * time.Hour
	// saudeUsavelAte: an older reading still goes while the executor cannot read again, up to a week.
	saudeUsavelAte = 7 * 24 * time.Hour
	// saudeNovaTentativa: after asking the executor, the agent does not ask again before this.
	saudeNovaTentativa = 6 * time.Hour
	// esperaDaSaude bounds the wait for the executor (the event queries take a few seconds on a large log).
	esperaDaSaude = 2 * time.Minute
)

// saudeDoExecutor returns the executor's half of the health for the inventory, asking for a new reading when the last one is old.
func (a *Agente) saudeDoExecutor() *inventario.SaudePrivilegiada {
	c := a.Saude
	if c.Ler == nil {
		return nil
	}
	sp, quando, ok := c.Ler()
	agora := a.agora()
	if ok && agora.Sub(quando) < saudeValidaPor {
		return sp
	}
	if c.Iniciar != nil && (a.ultimoPedidoDeSaude.IsZero() || agora.Sub(a.ultimoPedidoDeSaude) >= saudeNovaTentativa) {
		a.ultimoPedidoDeSaude = agora
		if err := c.Iniciar(acoes.ArgumentosLerSaude(a.novaChave())); err != nil {
			a.Diario.Evento("saude_executor_nao_iniciou")
		} else {
			fim := agora.Add(esperaDaSaude)
			for a.agora().Before(fim) {
				if a.esperar(context.Background(), 3*time.Second) != nil {
					break
				}
				if novo, em, lido := c.Ler(); lido && !em.Before(agora) {
					a.Diario.Evento("saude_lida")
					return novo
				}
			}
			a.Diario.Evento("saude_sem_resposta")
		}
	}
	if ok && agora.Sub(quando) < saudeUsavelAte {
		return sp
	}
	return nil
}
