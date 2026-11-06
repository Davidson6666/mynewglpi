package nucleo

import (
	"context"
	"crypto/ed25519"
	"errors"
	"io"
	"path/filepath"
	"time"

	"cybertec/agente-legado/internal/atualizacao"
	"cybertec/agente-legado/internal/estado"
	"cybertec/agente-legado/internal/servidor"
)

// ServidorDeAtualizacao is what the self-update needs from the HTTP client (internal/servidor).
type ServidorDeAtualizacao interface {
	Atualizacao(ctx context.Context, token, impressao, plataforma string) (servidor.OfertaAtualizacao, error)
	BaixarArquivo(ctx context.Context, token, impressao, plataforma, versao string, limite int64, consumir func(io.Reader) error) error
	RelatarAtualizacao(ctx context.Context, token, impressao, origem, alvo, resultado, motivo string) error
	// DicaDeAtualizacao is the stable version the last heartbeat announced ("" = none): a reason to ask for the offer now.
	DicaDeAtualizacao() string
}

// ConfigAtualizacao is the self-update of an agent (stage 5, step 6; docs/etapa-5.md, D7). The agent ASKS, VERIFIES, DOWNLOADS
// and STAGES; it cannot swap its own program (it has too little privilege, on purpose). The swap is done by the updater service,
// which the agent starts and which repeats every check.
type ConfigAtualizacao struct {
	// Ativa is the switch in config.json. Off = the agent never asks for a version.
	Ativa bool
	// Servidor is the HTTP client (nil = off).
	Servidor ServidorDeAtualizacao
	// Chaves are the public keys inside the program.
	Chaves []ed25519.PublicKey
	// Plataforma is the platform of this program.
	Plataforma string
	// IniciarAtualizador starts the updater service (nil = there is none: a refusal with a reason).
	IniciarAtualizador func() error
}

const (
	// ConsultaAtualizacao is how often the agent asks (plus a random delay), and EsperaAposRecusa how long it waits after a
	// refusal of the same version.
	// It was 6 hours until 2026-11-06; now the heartbeat tells the agent to ask at once when the stable version changes, and this is only
	// the safety net for a hint that never came.
	consultaAtualizacao = time.Hour
	esperaAposRecusa    = 24 * time.Hour
	// esperaAposErro is the wait after a network failure or a paused distribution.
	esperaAposErro = time.Hour
	// emCursoMaximo is how long an update in course blocks a new try (the updater waits 5 minutes for the new program).
	emCursoMaximo = 30 * time.Minute
)

func (a *Agente) pastaDePreparo() string { return filepath.Join(a.Caminhos.Pasta, "atualizacao") }

// cicloAtualizacao runs after a good heartbeat. It first reports what the updater left, and then, if the switch is on and it is
// time, asks for a version. It returns true when the updater was started (the agent is about to be replaced and stops asking).
func (a *Agente) cicloAtualizacao(ctx context.Context, token, imp string) (iniciou bool) {
	c := a.Atualizacao
	if c.Servidor == nil {
		return false
	}
	a.relatarResultadoPendente(ctx, token, imp)
	if !c.Ativa || ctx.Err() != nil {
		return false
	}
	e, _ := estado.Carregar(a.Caminhos.Estado)
	agora := a.agora().UTC()
	at := e.Atualizacao
	// The heartbeat may have announced a stable version that is not the one this agent runs (2026-11-06): that is a reason to ask now,
	// once per announced version, whether or not the ask works. The timer takes over from there.
	dica := c.Servidor.DicaDeAtualizacao()
	forcada := dica != "" && dica != a.Versao && (at == nil || at.UltimaDica != dica)
	if at != nil {
		if at.EmCursoDesde != nil && agora.Sub(*at.EmCursoDesde) < emCursoMaximo {
			return false
		}
		if at.ProximaConsultaEm != nil && agora.Before(*at.ProximaConsultaEm) && !forcada {
			return false
		}
	}
	if forcada {
		a.atualizarEstado(func(e *estado.Estado) {
			if e.Atualizacao == nil {
				e.Atualizacao = &estado.Atualizacao{}
			}
			e.Atualizacao.UltimaDica = dica
		})
		a.Diario.Evento("atualizacao_aviso_do_batimento", "versao", dica)
	}
	proxima := func(d time.Duration) {
		quando := agora.Add(comJitter(d, 0.1, a.aleatorio()))
		a.atualizarEstado(func(e *estado.Estado) {
			if e.Atualizacao == nil {
				e.Atualizacao = &estado.Atualizacao{}
			}
			e.Atualizacao.ProximaConsultaEm = &quando
			e.Atualizacao.EmCursoVersao, e.Atualizacao.EmCursoDesde = "", nil
		})
	}
	recusou := func(alvo string, motivo atualizacao.Motivo) {
		a.Diario.Evento("atualizacao_recusada", "motivo", string(motivo), "versao", alvo)
		a.atualizarEstado(func(e *estado.Estado) {
			if e.Atualizacao == nil {
				e.Atualizacao = &estado.Atualizacao{}
			}
			e.Atualizacao.UltimaRecusaVersao, e.Atualizacao.UltimaRecusaEm = alvo, &agora
		})
		a.relatarAtualizacao(ctx, token, imp, alvo, "recusada", string(motivo))
		proxima(esperaAposRecusa)
	}

	oferta, err := c.Servidor.Atualizacao(ctx, token, imp, c.Plataforma)
	switch {
	case errors.Is(err, servidor.ErroSemOferta):
		proxima(consultaAtualizacao)
		return false
	case err != nil:
		a.Diario.Evento("atualizacao_consulta_falhou", "tipo", tipoDoErro(err))
		proxima(esperaAposErro)
		return false
	}

	of := atualizacao.Oferta{Manifesto: oferta.Manifesto, Assinatura: oferta.Assinatura}
	v := atualizacao.Verificador{Chaves: c.Chaves, Plataforma: c.Plataforma, VersaoAtual: a.Versao}
	m, motivo := v.Oferta(of)
	if motivo != atualizacao.MotivoNenhum {
		alvo := a.Versao
		if mm, err := atualizacao.Analisar(of.Manifesto); err == nil {
			alvo = mm.Versao
		}
		if motivo == atualizacao.MotivoVersaoNaoMaior {
			// The normal state after an update (the stable version is the one that runs), or a version that is older: nothing to
			// report and nothing to do. It never goes back.
			a.Diario.Evento("atualizacao_versao_nao_maior", "versao", alvo)
			proxima(consultaAtualizacao)
			return false
		}
		recusou(alvo, motivo)
		return false
	}
	if at != nil && at.UltimaRecusaVersao == m.Versao && at.UltimaRecusaEm != nil && agora.Sub(*at.UltimaRecusaEm) < esperaAposRecusa {
		proxima(esperaAposRecusa)
		return false
	}

	var motivoDoPreparo atualizacao.Motivo
	err = c.Servidor.BaixarArquivo(ctx, token, imp, c.Plataforma, m.Versao, m.Tamanho, func(r io.Reader) error {
		var perr error
		motivoDoPreparo, perr = atualizacao.Preparar(a.pastaDePreparo(), of, func(w io.Writer) (atualizacao.Motivo, error) {
			return atualizacao.CopiarConferindo(m, r, w)
		})
		return perr
	})
	switch {
	case motivoDoPreparo == atualizacao.MotivoTamanhoDiferente || motivoDoPreparo == atualizacao.MotivoHashDiferente:
		recusou(m.Versao, motivoDoPreparo)
		return false
	case err != nil:
		// A network failure, or the version was paused between the offer and the download: try again later, report nothing.
		atualizacao.Limpar(a.pastaDePreparo())
		a.Diario.Evento("atualizacao_download_falhou", "tipo", tipoDoErro(err))
		proxima(esperaAposErro)
		return false
	}

	if c.IniciarAtualizador == nil {
		atualizacao.Limpar(a.pastaDePreparo())
		recusou(m.Versao, atualizacao.MotivoAtualizadorAusente)
		return false
	}
	a.atualizarEstado(func(e *estado.Estado) {
		if e.Atualizacao == nil {
			e.Atualizacao = &estado.Atualizacao{}
		}
		e.Atualizacao.EmCursoVersao, e.Atualizacao.EmCursoDesde = m.Versao, &agora
	})
	if err := c.IniciarAtualizador(); err != nil {
		atualizacao.Limpar(a.pastaDePreparo())
		recusou(m.Versao, atualizacao.MotivoAtualizadorAusente)
		return false
	}
	a.Diario.Evento("atualizacao_iniciada", "de", a.Versao, "para", m.Versao)
	return true
}

// relatarResultadoPendente reports how the last swap ended (the updater leaves a file) and forgets it once the server has it.
func (a *Agente) relatarResultadoPendente(ctx context.Context, token, imp string) {
	r, ok := atualizacao.LerResultado(a.pastaDePreparo())
	if !ok {
		return
	}
	if err := a.Atualizacao.Servidor.RelatarAtualizacao(ctx, token, imp, r.VersaoOrigem, r.VersaoAlvo, r.Resultado, r.Motivo); err != nil {
		a.Diario.Evento("atualizacao_relato_falhou", "tipo", tipoDoErro(err))
		return // the file stays: it is reported on the next heartbeat
	}
	atualizacao.ApagarResultado(a.pastaDePreparo())
	a.Diario.Evento("atualizacao_relatada", "resultado", r.Resultado, "motivo", r.Motivo)
	agora := a.agora().UTC()
	espera := consultaAtualizacao
	if r.Resultado != "aplicada" {
		espera = esperaAposRecusa
	}
	proxima := agora.Add(espera)
	a.atualizarEstado(func(e *estado.Estado) {
		if e.Atualizacao == nil {
			e.Atualizacao = &estado.Atualizacao{}
		}
		e.Atualizacao.EmCursoVersao, e.Atualizacao.EmCursoDesde = "", nil
		e.Atualizacao.ProximaConsultaEm = &proxima
		if r.Resultado != "aplicada" {
			e.Atualizacao.UltimaRecusaVersao, e.Atualizacao.UltimaRecusaEm = r.VersaoAlvo, &agora
		}
	})
}

// relatarAtualizacao reports a refusal of the agent itself. A failure to report is only logged (the next heartbeat goes on).
func (a *Agente) relatarAtualizacao(ctx context.Context, token, imp, alvo, resultado, motivo string) {
	if _, ok := atualizacao.ParseVersao(alvo); !ok {
		alvo = a.Versao
	}
	if err := a.Atualizacao.Servidor.RelatarAtualizacao(ctx, token, imp, a.Versao, alvo, resultado, motivo); err != nil {
		a.Diario.Evento("atualizacao_relato_falhou", "tipo", tipoDoErro(err))
	}
}
