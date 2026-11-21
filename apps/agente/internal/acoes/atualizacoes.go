package acoes

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

// What the update search found (David, 2026-11-06). Only counts and the titles Windows Update gave; nothing is downloaded or installed.
type Atualizacoes struct {
	Pendentes   int64
	Criticas    int64
	Importantes int64
	Drivers     int64
	// Baixadas are the pending updates whose files are already on the machine.
	Baixadas         int64
	ReinicioPendente bool
	Titulos          []string
}

// The titles go back as a short list of cleaned texts: at most LimiteDeDetalhes of at most MaxTextoDeDetalhe characters each. The server and
// the database check the same limits again.
const (
	LimiteDeDetalhes  = 30
	MaxTextoDeDetalhe = 160
)

// textosDeDetalhe cleans the texts the system gave: control characters become spaces, the ends are trimmed, invalid UTF-8 is dropped, an
// empty text is skipped, each one is cut to MaxTextoDeDetalhe characters and the list to LimiteDeDetalhes.
func textosDeDetalhe(brutos []string) []string {
	return textosDeDetalheAte(brutos, LimiteDeDetalhes)
}

// LimiteDeDetalhesDaLeituraDeAjustes: the reading of the Windows tweaks brings one line per tweak of the catalog, more than the 30 of
// the other actions (the server checks the same 200 for this action only).
const LimiteDeDetalhesDaLeituraDeAjustes = 200

func textosDeDetalheAte(brutos []string, limite int) []string {
	var limpos []string
	for _, b := range brutos {
		if len(limpos) >= limite {
			break
		}
		if !utf8.ValidString(b) {
			b = strings.ToValidUTF8(b, "")
		}
		b = strings.Map(func(r rune) rune {
			if unicode.IsControl(r) {
				return ' '
			}
			return r
		}, b)
		b = strings.Join(strings.Fields(b), " ")
		if b == "" {
			continue
		}
		if r := []rune(b); len(r) > MaxTextoDeDetalhe {
			b = strings.TrimSpace(string(r[:MaxTextoDeDetalhe-1])) + "…"
		}
		limpos = append(limpos, b)
	}
	return limpos
}
