package nucleo

import (
	"context"
	cripto "crypto/rand"
	"errors"
	"fmt"
	"time"

	"cybertec/agente/internal/estado"
	"cybertec/agente/internal/servidor"
)

// IntervaloInventario is how often the machine is read in full, even if nothing seems to have changed
// (D4 of docs/etapa-5.md). Besides that, a full reading is made when the agent starts and when the
// cheap look (every heartbeat, 5 minutes) sees that the current user, the IP or the AnyDesk ID changed.
const IntervaloInventario = 24 * time.Hour

// envioPendente is an inventory that was collected and not delivered yet. A failed delivery is tried
// again at the next cycle with the SAME key, so that the server never stores it twice. There is no
// offline queue in step 3 (that is step 4): it lives in memory, and a restart collects again.
type envioPendente struct {
	chave      string
	coletadoEm time.Time
	dados      []byte
	hash       string
}

// cicloInventario runs after a heartbeat that worked. It returns true when the server answered 401
// (the agent must stop, like after a heartbeat 401). The inventory is sent only when it changed.
func (a *Agente) cicloInventario(ctx context.Context, token, imp string) (parar bool) {
	if a.Coletor == nil {
		return false
	}
	if a.pendente != nil {
		return a.enviarInventario(ctx, token, imp, a.pendente)
	}
	motivo := a.motivoParaColetar()
	if motivo == "" {
		return false
	}
	inv, problemas := a.Coletor.Coletar()
	for _, codigo := range problemas {
		a.Diario.Evento("inventario_leitura_falhou", "codigo", codigo)
	}
	a.ultimaColeta = a.agora()
	a.ultimaVerificacao, a.temVerificacao = inv.DaVerificacao(), true

	hash := inv.Estavel()
	ja, _ := estado.Carregar(a.Caminhos.Estado)
	if ja.Inventario != nil && ja.Inventario.UltimoHash == hash {
		// Nothing changed since the last inventory that the server accepted: nothing to send.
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
	p := &envioPendente{chave: a.novaChave(), coletadoEm: a.agora().UTC(), dados: dados, hash: hash}
	a.pendente = p
	a.Diario.Evento("inventario_coletado", "motivo", motivo)
	return a.enviarInventario(ctx, token, imp, p)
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

func (a *Agente) enviarInventario(ctx context.Context, token, imp string, p *envioPendente) (parar bool) {
	gravado, err := a.Servidor.Inventario(ctx, token, imp, p.chave, p.coletadoEm, p.dados)
	if ctx.Err() != nil {
		return false
	}
	switch {
	case err == nil:
		a.pendente = nil
		agora := a.agora().UTC()
		resultado := "ok"
		if !gravado {
			resultado = "ja_existia"
		}
		a.atualizarEstado(func(e *estado.Estado) {
			e.Inventario = &estado.Inventario{UltimoHash: p.hash, UltimoEnvioEm: &agora, UltimoResultado: resultado}
		})
		a.Diario.Evento("inventario_enviado", "gravado", fmt.Sprint(gravado))
	case errors.Is(err, servidor.ErrNaoAutorizado):
		// Stop for good, exactly like after a heartbeat 401: no more requests, no enrollment by itself.
		a.pendente = nil
		a.marcarParado("401")
		a.Diario.Evento("inventario_401_parado")
		return true
	default:
		var recusado *servidor.ErroRecusado
		if errors.As(err, &recusado) {
			// The same body would be refused again: a defect of the agent. Do not resend it; the next
			// change (or the next 24 hours) makes a new reading.
			a.pendente = nil
			a.atualizarEstado(func(e *estado.Estado) {
				if e.Inventario == nil {
					e.Inventario = &estado.Inventario{}
				}
				e.Inventario.UltimoResultado = "recusado"
			})
			a.Diario.Evento("inventario_recusado", "status", fmt.Sprint(recusado.Status))
			return false
		}
		// Network, 429, 5xx, redirect: keep it and try again at the next cycle with the same key.
		a.atualizarEstado(func(e *estado.Estado) {
			if e.Inventario == nil {
				e.Inventario = &estado.Inventario{}
			}
			e.Inventario.UltimoResultado = "falha"
		})
		a.Diario.Evento("inventario_falhou", "tipo", tipoDoErro(err))
	}
	return false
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
