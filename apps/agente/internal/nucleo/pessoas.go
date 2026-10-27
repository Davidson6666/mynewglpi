package nucleo

import (
	"context"
	"errors"
	"fmt"

	"cybertec/agente/internal/estado"
	"cybertec/agente/internal/pessoas"
	"cybertec/agente/internal/servidor"
)

// ServidorDePessoas is what "who uses this computer" needs from the HTTP client (internal/servidor).
type ServidorDePessoas interface {
	Pessoas(ctx context.Context, token, impressao string, lista []pessoas.Pessoa) error
}

// cicloPessoas sends "who uses this computer" (stage 5, step 9) when an administrator left a list in pessoas.json and the server does
// not have THIS list yet. The fingerprint of what the server accepted (or refused for good) stays in estado.json, so the same list is
// never sent twice, even after a restart. A network failure only leaves a line in the diary: the next heartbeat tries again.
func (a *Agente) cicloPessoas(ctx context.Context, token, imp string) {
	srv, ok := a.Servidor.(ServidorDePessoas)
	if !ok || ctx.Err() != nil {
		return
	}
	lista, existe, err := pessoas.Carregar(a.Caminhos.Pessoas)
	if err != nil {
		a.Diario.Evento("pessoas_arquivo_invalido")
		return
	}
	if !existe {
		return
	}
	impressaoDaLista := pessoas.Impressao(lista)
	if e, _ := estado.Carregar(a.Caminhos.Estado); e.PessoasEnviadas == impressaoDaLista {
		return
	}
	err = srv.Pessoas(ctx, token, imp, lista)
	var recusado *servidor.ErroRecusado
	switch {
	case err == nil:
		a.atualizarEstado(func(e *estado.Estado) { e.PessoasEnviadas = impressaoDaLista })
		a.Diario.Evento("pessoas_ok", "quantas", fmt.Sprint(len(lista)))
	case errors.As(err, &recusado):
		// The same list would be refused again (the machine was approved already, or the list is not valid): stop with this one.
		a.atualizarEstado(func(e *estado.Estado) { e.PessoasEnviadas = impressaoDaLista })
		a.Diario.Evento("pessoas_recusadas", "status", fmt.Sprint(recusado.Status))
	default:
		a.Diario.Evento("pessoas_falhou", "tipo", tipoDoErro(err))
	}
}
