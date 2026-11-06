package nucleo

import (
	"context"
	"errors"
	"fmt"
	"time"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/impressao"
	"cybertec/agente/internal/servidor"
)

// ServidorDeAcoes is what the remote actions need from the HTTP client (internal/servidor).
type ServidorDeAcoes interface {
	Acoes(ctx context.Context, token, impressao string, espera int) (servidor.RespostaAcoes, error)
	RelatarAcao(ctx context.Context, token, impressao, id string, res acoes.Resultado) error
	// EnviarNfo sends the gzip of the msinfo32 file of an action (action gerar_nfo).
	EnviarNfo(ctx context.Context, token, impressao, id string, gz []byte) error
}

// ConfigAcoes is the remote actions of an agent (stage 5, step 8; docs/etapa-5.md "Passo 8"). The agent ASKS (a wait held by the
// server over its own outbound connection) and hands each action of the CATALOG to the executor service; it cannot do the action
// itself (it has too little privilege, on purpose). Nothing listens on the machine.
type ConfigAcoes struct {
	// Ativa is the switch in config.json. Off = the agent never asks for an action.
	Ativa bool
	// Servidor is the HTTP client (nil = off).
	Servidor ServidorDeAcoes
	// Iniciar starts the executor service with the three words of one action (nil = there is none: a refusal with a reason).
	Iniciar func(args []string) error
	// LerResultado reads, and removes, the result the executor left for the action (false = not there yet).
	LerResultado func(id string) (acoes.Resultado, bool)
	// CaminhoDoNfo says where the executor leaves the .nfo of an action (nil = the agent cannot send it).
	CaminhoDoNfo func(id string) (string, error)
	// PastaDePapeis is the folder (inside the data folder of the agent) where the picture of a wallpaper action waits for the executor, as
	// `<id>.img` (nil = the agent cannot apply a wallpaper).
	PastaDePapeis func() string
}

const (
	// esperaDoServidor is how long the server may hold the wait (it answers at once when there is work).
	esperaDoServidor = 20
	// esperaAcoesDesligadas is how long the agent waits to ask again when the customer has the feature off. The answer is immediate and
	// tiny, and it is how long a technician waits after turning the feature on in the system (found in the store test, 2026-10-26).
	esperaAcoesDesligadas = 2 * time.Minute
	// prazoPadraoDoExecutor is how long the agent waits for the executor to leave its result. A restart only schedules, so it is fast.
	prazoPadraoDoExecutor = 3 * time.Minute
	// prazoDoExecutorNfo: msinfo32 as SYSTEM took 10.5 minutes (measured 2026-10-30: 631 s, 33 MB). The executor gives up at 12
	// minutes (servico.LimiteDoMsinfo); the agent waits 13, under the 15 minutes after which the server calls an action lost.
	prazoDoExecutorNfo = 13 * time.Minute
	// maximoPorHora is a local limit: even a server that asked for more would not be obeyed (docs/etapa-5.md "Passo 8").
	maximoPorHora = 10
)

// prazoDoExecutor is how long the agent waits for the executor to finish this action.
func prazoDoExecutor(acao string) time.Duration { return acoes.PrazoDaEsperaDoAgente(acao) }

// cicloAcoes runs in its own goroutine while the agent runs. It returns when the context ends or when the server does not
// recognize the agent (the heartbeat loop then stops the agent for good).
func (a *Agente) cicloAcoes(ctx context.Context, token string) {
	c := a.Acoes
	if !c.Ativa || c.Servidor == nil {
		return
	}
	a.Diario.Evento("acoes_ligadas")
	falhas := 0
	var feitas []time.Time
	for ctx.Err() == nil {
		imp, err := impressao.Calcular(a.Fonte)
		var resp servidor.RespostaAcoes
		if err == nil {
			resp, err = c.Servidor.Acoes(ctx, token, imp, esperaDoServidor)
		}
		if ctx.Err() != nil {
			return
		}
		switch {
		case errors.Is(err, servidor.ErrNaoAutorizado):
			a.Diario.Evento("acoes_401_parado")
			return
		case err != nil:
			falhas++
			a.Diario.Evento("acoes_consulta_falhou", "tipo", tipoDoErro(err))
			if a.esperar(ctx, comJitter(recuo(falhas, 5*time.Minute), 0.2, a.aleatorio())) != nil {
				return
			}
			continue
		}
		falhas = 0
		if !resp.Ativas {
			if a.esperar(ctx, comJitter(esperaAcoesDesligadas, 0.1, a.aleatorio())) != nil {
				return
			}
			continue
		}
		for _, p := range resp.Acoes {
			feitas = recentes(feitas, a.agora())
			var res acoes.Resultado
			// The wallpaper picture is downloaded and checked BEFORE the executor is started; a refusal here never reaches it.
			pronta := true
			if p.Acao == acoes.PapelDeParedeAplicar {
				res, pronta = a.baixarImagemDoPapel(ctx, token, imp, p)
			}
			if pronta {
				res = a.fazerAcao(ctx, p, len(feitas) >= maximoPorHora)
			}
			if p.Acao == acoes.PapelDeParedeAplicar {
				a.limparImagemDoPapel(p.ID)
			}
			if p.Acao == acoes.GerarNfo {
				res = a.concluirNfo(ctx, token, imp, p.ID, res)
			}
			if res.Resultado != acoes.ResultadoRecusada {
				feitas = append(feitas, a.agora())
			}
			a.relatarAcao(ctx, token, imp, p.ID, res)
		}
		if len(resp.Acoes) == 0 && a.esperar(ctx, time.Second) != nil {
			return
		}
	}
}

// recentes keeps only the moments of the last hour.
func recentes(momentos []time.Time, agora time.Time) []time.Time {
	var r []time.Time
	for _, m := range momentos {
		if agora.Sub(m) < time.Hour {
			r = append(r, m)
		}
	}
	return r
}

// fazerAcao validates the request against the catalog, hands it to the executor and waits for its result. It never runs anything
// itself and never returns a text of the system: only the code of what happened.
func (a *Agente) fazerAcao(ctx context.Context, p acoes.Pedido, limiteAtingido bool) acoes.Resultado {
	c := a.Acoes
	p, err := acoes.Validar(p)
	if errors.Is(err, acoes.ErrAlvoProtegido) {
		a.Diario.Evento("acao_recusada", "motivo", "protegido", "acao", p.Acao)
		return acoes.Resultado{Resultado: acoes.ResultadoRecusada, Codigo: "protegido"}
	}
	if err != nil {
		a.Diario.Evento("acao_recusada", "motivo", "fora_do_catalogo")
		return acoes.Resultado{Resultado: acoes.ResultadoRecusada, Codigo: "fora_do_catalogo"}
	}
	if limiteAtingido {
		a.Diario.Evento("acao_recusada", "motivo", "limite_local", "acao", p.Acao)
		return acoes.Resultado{Resultado: acoes.ResultadoRecusada, Codigo: "limite_local"}
	}
	if c.Iniciar == nil || c.LerResultado == nil {
		a.Diario.Evento("acao_recusada", "motivo", "sem_executor", "acao", p.Acao)
		return acoes.Resultado{Resultado: acoes.ResultadoRecusada, Codigo: "sem_executor"}
	}
	a.Diario.Evento("acao_iniciada", "acao", p.Acao)
	if err := c.Iniciar(acoes.Argumentos(p)); err != nil {
		a.Diario.Evento("acao_executor_nao_iniciou", "acao", p.Acao)
		return acoes.Resultado{Resultado: acoes.ResultadoFalhou, Codigo: "executor_indisponivel"}
	}
	fim := a.agora().Add(prazoDoExecutor(p.Acao))
	for a.agora().Before(fim) && ctx.Err() == nil {
		if res, ok := c.LerResultado(p.ID); ok {
			a.Diario.Evento("acao_terminou", "acao", p.Acao, "resultado", res.Resultado, "codigo", res.Codigo)
			return res
		}
		if a.esperar(ctx, 2*time.Second) != nil {
			break
		}
	}
	a.Diario.Evento("acao_sem_resultado", "acao", p.Acao)
	return acoes.Resultado{Resultado: acoes.ResultadoFalhou, Codigo: "sem_resposta"}
}

// relatarAcao tells the server, with three tries: the result is small and the action already happened.
func (a *Agente) relatarAcao(ctx context.Context, token, imp, id string, res acoes.Resultado) {
	for i := 0; i < 3 && ctx.Err() == nil; i++ {
		err := a.Acoes.Servidor.RelatarAcao(ctx, token, imp, id, res)
		if err == nil || errors.Is(err, servidor.ErrNaoAutorizado) {
			return
		}
		var recusado *servidor.ErroRecusado
		if errors.As(err, &recusado) {
			return // the server does not know it (or already has it): another try would say the same
		}
		a.Diario.Evento("acao_relato_falhou", "tipo", tipoDoErro(err), "tentativa", fmt.Sprint(i+1))
		if a.esperar(ctx, time.Duration(i+1)*5*time.Second) != nil {
			return
		}
	}
}
