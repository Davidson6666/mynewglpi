package nucleo

import (
	"context"
	cripto "crypto/rand"
	"errors"
	"fmt"
	"time"

	"cybertec/agente/internal/estado"
	"cybertec/agente/internal/fila"
	"cybertec/agente/internal/inventario"
	"cybertec/agente/internal/servidor"
)

// IntervaloInventario is how often the machine is read in full, even if nothing seems to have changed
// (D4 of docs/etapa-5.md). Besides that, a full reading is made when the agent starts and when the
// cheap look (every heartbeat, 5 minutes) sees that the current user, the IP or the AnyDesk ID changed.
const IntervaloInventario = 24 * time.Hour

// The inventories that were collected and not delivered wait in the offline queue (internal/fila, D6 of
// docs/etapa-5.md): on disk, encrypted, at most 20 items, 2 MB and 7 days, the oldest dropped first. An item is
// written to the queue BEFORE the first try and leaves it only after the server accepted it (or refused it for
// good), always with the SAME key of delivery, so a delivery repeated after a lost answer never makes a second
// record in the server. Everything waiting goes out, oldest first, before anything new is collected.

// abrirFila opens the queue once. If the disk queue cannot be opened the agent keeps working with a queue
// in memory (nothing is lost until a restart) and says so in the log.
func (a *Agente) abrirFila() *fila.Fila {
	if a.fila != nil {
		return a.fila
	}
	if a.CofreFila == nil {
		a.fila = fila.EmMemoria(a.agora)
		return a.fila
	}
	q, problema, err := fila.Abrir(a.Caminhos.Fila, a.Caminhos.FilaChave, a.CofreFila, a.agora)
	if err != nil {
		a.Diario.Evento("fila_nao_aberta")
		a.fila = fila.EmMemoria(a.agora)
		return a.fila
	}
	if problema != "" {
		a.Diario.Evento("fila_descartada", "codigo", problema)
	}
	a.fila = q
	a.registrarTamanhoDaFila(q)
	return a.fila
}

// limparFila drops everything that waits (a new enrollment is a new agent).
func (a *Agente) limparFila() {
	q := a.abrirFila()
	if err := q.Esvaziar(); err != nil {
		a.Diario.Evento("fila_nao_gravada")
	}
}

func (a *Agente) registrarTamanhoDaFila(q *fila.Fila) {
	a.atualizarEstado(func(e *estado.Estado) {
		if e.Inventario == nil {
			if q.Tamanho() == 0 {
				return // nothing to say: do not invent an inventory state
			}
			e.Inventario = &estado.Inventario{}
		}
		e.Inventario.NaFila = q.Tamanho()
	})
}

// cicloInventario runs after a heartbeat that worked. It returns true when the server answered 401
// (the agent must stop, like after a heartbeat 401). The inventory is sent only when it changed.
func (a *Agente) cicloInventario(ctx context.Context, token, imp string) (parar bool) {
	if a.Coletor == nil {
		return false
	}
	q := a.abrirFila()
	// What waits goes first, oldest first: after a restart or a long outage the older state reaches the
	// server before the new one.
	parar, falhou := a.entregarFila(ctx, q, token, imp)
	if parar {
		return true
	}
	if !a.coletarParaFila(q) || falhou {
		// Nothing new, or the server just failed to take the older ones: the next cycle tries everything again.
		return false
	}
	parar, _ = a.entregarFila(ctx, q, token, imp)
	return parar
}

// cicloSemRede runs after a heartbeat that FAILED (no network, server down). The machine is still read when it is
// due or has changed, and what is new goes to the queue, so that a user who logs in and out, or an IP or AnyDesk ID
// that changes during the outage, is not lost. Nothing is sent: the delivery waits for a heartbeat that works.
func (a *Agente) cicloSemRede() {
	if a.Coletor == nil {
		return
	}
	a.coletarParaFila(a.abrirFila())
}

// coletarParaFila reads the machine when it is due and, if it changed since the last thing known, writes the new
// inventory to the queue BEFORE any try to send it. It returns true when something was queued.
func (a *Agente) coletarParaFila(q *fila.Fila) (enfileirou bool) {
	motivo := a.motivoParaColetar()
	if motivo == "" {
		return false
	}
	inv, problemas := a.Coletor.Coletar()
	// The executor's half of the health (disks, battery, event log, BitLocker) joins the collector's half.
	if exec := a.saudeDoExecutor(); exec != nil {
		inv.Saude = inventario.JuntarSaude(inv.Saude, exec)
	}
	for _, codigo := range problemas {
		a.Diario.Evento("inventario_leitura_falhou", "codigo", codigo)
	}
	a.ultimaColeta = a.agora()
	a.ultimaVerificacao, a.temVerificacao = inv.DaVerificacao(), true

	hash := inv.Estavel()
	// "Changed" is measured against the last thing known: the newest item still waiting, or, with an empty
	// queue, the last inventory that the server accepted.
	anterior := ""
	if ultimo, ok := q.Ultimo(); ok {
		anterior = ultimo.Hash
	} else if ja, _ := estado.Carregar(a.Caminhos.Estado); ja.Inventario != nil {
		anterior = ja.Inventario.UltimoHash
	}
	if anterior == hash {
		// Nothing changed since the last inventory: nothing to send.
		a.atualizarEstado(func(e *estado.Estado) {
			if e.Inventario == nil {
				e.Inventario = &estado.Inventario{}
			}
			e.Inventario.UltimoResultado = "igual"
		})
		a.Diario.Evento("inventario_igual", "motivo", motivo)
		return false
	}
	dados, err := inv.Marshal()
	if err != nil {
		a.Diario.Evento("inventario_nao_montado")
		return false
	}
	descartados, err := q.Enfileirar(fila.Item{Chave: a.novaChave(), ColetadoEm: a.agora().UTC(), Hash: hash, Dados: dados})
	if err != nil {
		a.Diario.Evento("fila_nao_gravada")
		return false
	}
	if descartados > 0 {
		a.Diario.Evento("fila_descartou", "itens", fmt.Sprint(descartados))
	}
	a.registrarTamanhoDaFila(q)
	a.Diario.Evento("inventario_coletado", "motivo", motivo)
	return true
}

// motivoParaColetar says why a full reading is due now, or "" if none is.
func (a *Agente) motivoParaColetar() string {
	switch {
	case a.ultimaColeta.IsZero():
		return "inicio"
	case a.agora().Sub(a.ultimaColeta) >= IntervaloInventario:
		return "diario"
	case a.temVerificacao && a.Coletor.Verificar().Mudou(a.ultimaVerificacao):
		return "mudou"
	}
	return ""
}

// entregarFila sends the queue, oldest first, until it is empty or a delivery fails. parar is a 401 (the agent
// stops for good, and the queue is emptied: it belongs to an agent that the server no longer knows); falhou is
// a delivery that must be tried again at the next cycle.
func (a *Agente) entregarFila(ctx context.Context, q *fila.Fila, token, imp string) (parar, falhou bool) {
	for {
		item, ok := q.Primeiro()
		if !ok {
			return false, false
		}
		gravado, err := a.Servidor.Inventario(ctx, token, imp, item.Chave, item.ColetadoEm, item.Dados)
		if ctx.Err() != nil {
			return false, true
		}
		switch {
		case err == nil:
			if q.Remover() != nil {
				a.Diario.Evento("fila_nao_gravada")
			}
			agora := a.agora().UTC()
			resultado := "ok"
			if !gravado {
				resultado = "ja_existia"
			}
			a.atualizarEstado(func(e *estado.Estado) {
				e.Inventario = &estado.Inventario{UltimoHash: item.Hash, UltimoEnvioEm: &agora, UltimoResultado: resultado, NaFila: q.Tamanho()}
			})
			a.Diario.Evento("inventario_enviado", "gravado", fmt.Sprint(gravado))
		case errors.Is(err, servidor.ErrNaoAutorizado):
			// Stop for good, exactly like after a heartbeat 401: no more requests, no enrollment by itself.
			_ = q.Esvaziar()
			a.registrarTamanhoDaFila(q)
			a.marcarParado("401")
			a.Diario.Evento("inventario_401_parado")
			return true, true
		default:
			var recusado *servidor.ErroRecusado
			if errors.As(err, &recusado) {
				// The same body would be refused again: a defect of the agent. It leaves the queue and is not
				// sent again; the ones behind it go on.
				_ = q.Remover()
				a.atualizarEstado(func(e *estado.Estado) {
					if e.Inventario == nil {
						e.Inventario = &estado.Inventario{}
					}
					e.Inventario.UltimoResultado = "recusado"
					e.Inventario.NaFila = q.Tamanho()
				})
				a.Diario.Evento("inventario_recusado", "status", fmt.Sprint(recusado.Status))
				continue
			}
			// Network, 429, 5xx, redirect: it stays in the queue, with the same key, for the next cycle.
			a.atualizarEstado(func(e *estado.Estado) {
				if e.Inventario == nil {
					e.Inventario = &estado.Inventario{}
				}
				e.Inventario.UltimoResultado = "falha"
				e.Inventario.NaFila = q.Tamanho()
			})
			a.Diario.Evento("inventario_falhou", "tipo", tipoDoErro(err))
			return false, true
		}
	}
}

// marcarParado writes the "stopped" mark that a 401 leaves (kept across restarts).
func (a *Agente) marcarParado(motivo string) {
	agora := a.agora().UTC()
	a.atualizarEstado(func(e *estado.Estado) {
		e.Parado = &estado.Parado{Motivo: motivo, Em: agora}
		e.UltimoResultado = motivo
		e.Situacao = "parado"
	})
}

func (a *Agente) novaChave() string {
	if a.NovaChave != nil {
		return a.NovaChave()
	}
	var b [16]byte
	_, _ = cripto.Read(b[:])
	b[6] = b[6]&0x0f | 0x40 // version 4
	b[8] = b[8]&0x3f | 0x80 // variant
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
