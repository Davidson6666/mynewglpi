package nucleo

import (
	"context"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/estado"
	"cybertec/agente/internal/servidor"
)

// cicloIdentidade asks the server ONCE for the id of this machine and keeps it in the state file (the desktop shortcut needs it).
// After it is kept it never asks again; a failure is only a line in the diary and is tried again at the next heartbeat.
func (a *Agente) cicloIdentidade(ctx context.Context, token, imp string) {
	e, _ := estado.Carregar(a.Caminhos.Estado)
	if e.MaquinaID != "" || ctx.Err() != nil {
		return
	}
	id, err := a.Servidor.Identidade(ctx, token, imp)
	if err == nil && !acoes.IDValido(id) {
		err = servidor.ErroSemIdentidade
	}
	if err != nil {
		a.Diario.Evento("identidade_falhou", "tipo", tipoDoErro(err))
		return
	}
	a.atualizarEstado(func(e *estado.Estado) { e.MaquinaID = id })
	a.Diario.Evento("identidade_ok")
}
