package nucleo

import (
	"context"
	"errors"
	"io/fs"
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
	// EsperaAposFalha is how long the service waits to ask again after a failure. The server allows 30 links per hour per machine, and a
	// renewal every 4 minutes uses 15: a retry every 3 minutes (20 an hour) never goes over.
	EsperaAposFalha = 3 * time.Minute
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
	// Periodo, Renovar and AposFalha are replaceable in tests (0 = the constants above).
	Periodo   time.Duration
	Renovar   time.Duration
	AposFalha time.Duration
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

func (c ConfigAtalhoPc) aposFalha() time.Duration {
	if c.AposFalha > 0 {
		return c.AposFalha
	}
	return EsperaAposFalha
}

// cicloAtalhoPc runs next to the heartbeat: every PeriodoDoAtalho it renews the link of the shortcut when it is missing (the shortcut
// was just made, with only the entry page) or old. It never creates the shortcut: if the file is not there, or is not a shortcut of ours,
// it does nothing. After a failure it waits EsperaAposFalha before asking the server again, so a problem that lasts (a machine not yet
// approved, a file it cannot write) never eats the server's limit of links per hour.
func (a *Agente) cicloAtalhoPc(ctx context.Context, token string) {
	c := a.AtalhoPc
	if c.Servidor == nil || c.CaminhoDoAtalho == nil {
		return
	}
	ultimoErro := ""
	for {
		espera := c.periodo()
		if a.renovarAtalhoPc(ctx, token, &ultimoErro) && c.aposFalha() > espera {
			espera = c.aposFalha()
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(espera):
		}
	}
}

// avisarAtalho writes ONE diary line per kind of problem, not one per half minute: a kind that was already told is not told again.
func (a *Agente) avisarAtalho(ultimoErro *string, tipo string) {
	if *ultimoErro != tipo {
		*ultimoErro = tipo
		a.Diario.Evento(tipo)
	}
}

// renovarAtalhoPc does one round and says whether it FAILED in a way that asks for a longer wait (the server refused or failed, or the
// file could not be written). A file that is simply not there, or is not the shortcut of the computer, is not a failure.
func (a *Agente) renovarAtalhoPc(ctx context.Context, token string, ultimoErro *string) (falhou bool) {
	c := a.AtalhoPc
	caminho, err := c.CaminhoDoAtalho()
	if err != nil {
		a.avisarAtalho(ultimoErro, "atalho_pc_sem_pasta")
		return false
	}
	info, err := os.Stat(caminho)
	if err != nil {
		// A missing file is normal (no shortcut on this machine); anything else, such as a refused permission, is told.
		if !errors.Is(err, fs.ErrNotExist) {
			a.avisarAtalho(ultimoErro, "atalho_pc_sem_acesso")
		}
		return false
	}
	if !info.Mode().IsRegular() || info.Size() > maxAtalho {
		return false
	}
	atual, err := os.ReadFile(caminho)
	if err != nil {
		a.avisarAtalho(ultimoErro, "atalho_pc_sem_acesso")
		return false
	}
	ehNosso, temLink := atalho.TemLink(string(atual))
	if !ehNosso {
		return false
	}
	// Fresh enough: a link already in the file, written less than RenovarDoAtalho ago (the file's own time survives a restart).
	if temLink && time.Since(info.ModTime()) < c.renovar() {
		return false
	}
	imp, err := impressao.Calcular(a.Fonte)
	if err != nil {
		a.avisarAtalho(ultimoErro, "atalho_pc_sem_identidade")
		return false
	}
	link, err := c.Servidor.LinkPc(ctx, token, imp, c.HostsExtras...)
	if err != nil {
		tipo := "atalho_pc_falhou:" + tipoDoErro(err)
		var recusado *servidor.ErroRecusado
		if errors.As(err, &recusado) {
			tipo = "atalho_pc_recusado"
		}
		a.avisarAtalho(ultimoErro, tipo)
		return true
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
		a.avisarAtalho(ultimoErro, "atalho_pc_link_invalido")
		return true
	}
	// In place: the service has permission over this one file and not over the public desktop (the installer gives it: SDDLAtalho).
	if err := arquivo.RegravarNoLugar(caminho, []byte(conteudo)); err != nil {
		a.avisarAtalho(ultimoErro, "atalho_pc_nao_gravou")
		return true
	}
	if *ultimoErro != "" {
		a.Diario.Evento("atalho_pc_voltou")
		*ultimoErro = ""
	}
	return false
}
