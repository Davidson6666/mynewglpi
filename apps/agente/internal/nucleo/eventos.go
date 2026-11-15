package nucleo

import (
	"context"
	"errors"
	"fmt"

	"cybertec/agente/internal/servidor"
)

// ServidorDeEventos is what the core needs to report the events of the diagnosis. It is a separate (optional) interface so that the
// servers of the older tests, and a client without the endpoint, keep working: without it nothing is sent.
type ServidorDeEventos interface {
	Eventos(ctx context.Context, token, impressao string, lote []servidor.EventoDoAgente) error
}

// maximoDeLotesPorCiclo bounds what one heartbeat cycle delivers (5 batches of up to 100 events).
const maximoDeLotesPorCiclo = 5

// cicloEventos delivers the events that wait, oldest first, after a heartbeat that worked. What the server takes leaves the queue; a batch
// the server refuses (400) is dropped too, because the same one would be refused again; any other failure keeps it for the next cycle.
func (a *Agente) cicloEventos(ctx context.Context, token, imp string) {
	if a.Eventos == nil {
		return
	}
	srv, ok := a.Servidor.(ServidorDeEventos)
	if !ok {
		return
	}
	for i := 0; i < maximoDeLotesPorCiclo; i++ {
		lote := a.Eventos.Lote()
		if len(lote) == 0 {
			return
		}
		itens := make([]servidor.EventoDoAgente, 0, len(lote))
		for _, e := range lote {
			itens = append(itens, servidor.EventoDoAgente{Codigo: e.Codigo, OcorridoEm: e.OcorridoEm})
		}
		err := srv.Eventos(ctx, token, imp, itens)
		if ctx.Err() != nil {
			return
		}
		var recusado *servidor.ErroRecusado
		switch {
		case err == nil:
			a.Eventos.Confirmar(len(lote))
			a.Diario.Evento("eventos_enviados", "itens", fmt.Sprint(len(lote)))
		case errors.As(err, &recusado):
			a.Eventos.Confirmar(len(lote))
			a.Diario.Evento("eventos_recusados", "status", fmt.Sprint(recusado.Status))
		default:
			a.Diario.Evento("eventos_falhou", "tipo", tipoDoErro(err))
			return
		}
	}
}
