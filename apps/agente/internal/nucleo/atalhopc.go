package nucleo

import (
	"context"
	"errors"
	"os"
	"time"

	"cybertec/agente/internal/arquivo"
	"cybertec/agente/internal/atalho"
	"cybertec/agente/internal/impressao"
	"cybertec/agente/internal/servidor"
)

// ServidorDeLinkPc is what the portal of this computer needs from the HTTP client (internal/servidor): the link that opens it.
type ServidorDeLinkPc interface {
	LinkPc(ctx context.Context, token, impressao string, hostsExtras ...string) (string, error)
}

const (
	// PeriodoDoAtalho is how often the service looks at the shortcut file (a stat and a short read).
	PeriodoDoAtalho = 30 * time.Second
	// RenovarDoAtalho is how old the link inside the shortcut may get before the service replaces it. The server's links live longer
	// than this (LINK_PC_MIN), so the shortcut always holds a link with minutes to spare.
	RenovarDoAtalho = 4 * time.Minute
	maxAtalho       = 8 << 10
)

// ConfigAtalhoPc is the shortcut "Abrir chamado" of this computer (docs/acesso-pelo-pc.md). The zero value is off.
//
// The idea in one line: the agent opens no port and starts no program, so the shortcut cannot call it; instead the SERVICE keeps the
// shortcut file itself fresh, writing into it a link that the server made for this computer. The link works for a few minutes and the
// server ties its first use to the browser that used it, so a copy of the file is worthless soon after.
type ConfigAtalhoPc struct {
	Servidor    ServidorDeLinkPc
	HostsExtras []string
	// CaminhoDoAtalho is the file of the shortcut on the public desktop; CaminhoDoIcone the icon next to agente.exe ("" = none).
	CaminhoDoAtalho func() (string, error)
	CaminhoDoIcone  func() string
	// Periodo and Renovar are replaceable in tests (0 = the constants above).
	Periodo time.Duration
	Renovar time.Duration
}

func (c ConfigAtalhoPc) periodo() time.Duration {
	if c.Periodo > 0 {
		return c.Periodo
	}
	return PeriodoDoAtalho
}

func (c ConfigAtalhoPc) renovar() time.Duration {
	if c.Renovar > 0 {
		return c.Renovar
	}
	return RenovarDoAtalho
}

// cicloAtalhoPc runs next to the heartbeat: every PeriodoDoAtalho it renews the link of the shortcut when it is missing (the shortcut
// was just made, with only the entry page) or old. It never creates the shortcut: if the file is not there, or is not a shortcut of ours,
// it does nothing.
func (a *Agente) cicloAtalhoPc(ctx context.Context, token string) {
	c := a.AtalhoPc
	if c.Servidor == nil || c.CaminhoDoAtalho == nil {
		return
	}
	ultimoErro := ""
	for {
		a.renovarAtalhoPc(ctx, token, &ultimoErro)
		select {
		case <-ctx.Done():
			return
		case <-time.After(c.periodo()):
		}
	}
}

func (a *Agente) renovarAtalhoPc(ctx context.Context, token string, ultimoErro *string) {
	c := a.AtalhoPc
	caminho, err := c.CaminhoDoAtalho()
	if err != nil {
		return
	}
	info, err := os.Stat(caminho)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxAtalho {
		return
	}
	atual, err := os.ReadFile(caminho)
	if err != nil {
		return
	}
	ehNosso, temLink := atalho.TemLink(string(atual))
	if !ehNosso {
		return
	}
	// Fresh enough: a link already in the file, written less than RenovarDoAtalho ago (the file's own time survives a restart).
	if temLink && time.Since(info.ModTime()) < c.renovar() {
		return
	}
	imp, err := impressao.Calcular(a.Fonte)
	if err != nil {
		return
	}
	link, err := c.Servidor.LinkPc(ctx, token, imp, c.HostsExtras...)
	if err != nil {
		// One line per KIND of problem, not one per half minute.
		tipo := "atalho_pc_falhou:" + tipoDoErro(err)
		var recusado *servidor.ErroRecusado
		if errors.As(err, &recusado) {
			tipo = "atalho_pc_recusado"
		}
		if *ultimoErro != tipo {
			*ultimoErro = tipo
			a.Diario.Evento(tipo)
		}
		return
	}
	icone := ""
	if c.CaminhoDoIcone != nil {
		icone = c.CaminhoDoIcone()
		if _, err := os.Stat(icone); err != nil {
			icone = ""
		}
	}
	conteudo, err := atalho.ConteudoComLink(link, icone)
	if err != nil {
		a.Diario.Evento("atalho_pc_link_invalido")
		return
	}
	if err := arquivo.EscreverAtomico(caminho, []byte(conteudo)); err != nil {
		a.Diario.Evento("atalho_pc_nao_gravou")
		return
	}
	if *ultimoErro != "" {
		a.Diario.Evento("atalho_pc_voltou")
		*ultimoErro = ""
	}
}
