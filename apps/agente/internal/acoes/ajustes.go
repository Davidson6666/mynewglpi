package acoes

import (
	"errors"
	"strings"

	"cybertec/agente/internal/ajustes"
)

// The Windows tweaks (David, 2026-11-19; docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md). Two actions carry the ID of a
// tweak as their target (checked against the fixed catalog of internal/ajustes, never used as a path or a command); the reading takes no
// target. The same codes are in packages/shared/src/acoes-remotas.ts.
const (
	AjusteAplicar  = "ajuste_aplicar"
	AjusteDesfazer = "ajuste_desfazer"
	AjusteLer      = "ajuste_ler"
)

// validarAjuste checks the target of a tweak action: exactly an id of the catalog.
func validarAjuste(alvo string) (string, error) {
	alvo = strings.TrimSpace(alvo)
	if !ajustes.Existe(alvo) {
		return "", ErrPedidoInvalido
	}
	return alvo, nil
}

func reiniciaDepois(id string) bool {
	for _, a := range ajustes.Catalogo {
		if a.ID == id {
			return a.Reinicia
		}
	}
	return false
}

// executarAjuste runs one of the three tweak actions. The result carries fixed words only; the reading lists "id:estado", one line per
// tweak, in the order of the catalog.
func executarAjuste(p Pedido, s Sistema) Resultado {
	if p.Acao == AjusteLer {
		estados, err := s.LerAjustes()
		if err != nil {
			return Resultado{Resultado: ResultadoFalhou, Codigo: "ajuste"}
		}
		var linhas []string
		for _, id := range ajustes.IDs() {
			if e, ok := estados[id]; ok {
				linhas = append(linhas, id+":"+string(e))
			}
		}
		return Resultado{Resultado: ResultadoOK, Codigo: "lido", Detalhes: textosDeDetalheAte(linhas, LimiteDeDetalhesDaLeituraDeAjustes)}
	}
	var err error
	codigo := "aplicado"
	if p.Acao == AjusteDesfazer {
		codigo = "desfeito"
		_, err = s.DesfazerAjuste(p.Alvo)
	} else {
		_, err = s.AplicarAjuste(p.Alvo)
	}
	switch {
	case errors.Is(err, ajustes.ErrNaoSeAplica):
		return Resultado{Resultado: ResultadoRecusada, Codigo: "nao_se_aplica"}
	case errors.Is(err, ajustes.ErrProtegido):
		return Resultado{Resultado: ResultadoRecusada, Codigo: "protegido"}
	case errors.Is(err, ajustes.ErrForaDoCatalogo):
		return Resultado{Resultado: ResultadoRecusada, Codigo: "fora_do_catalogo"}
	case errors.Is(err, ajustes.ErrSemDesfazer):
		return Resultado{Resultado: ResultadoRecusada, Codigo: "sem_desfazer"}
	case errors.Is(err, ajustes.ErrPastasNoOneDrive):
		return Resultado{Resultado: ResultadoRecusada, Codigo: "pastas_no_onedrive"}
	case err != nil:
		return Resultado{Resultado: ResultadoFalhou, Codigo: "ajuste"}
	}
	r := Resultado{Resultado: ResultadoOK, Codigo: codigo}
	if p.Acao == AjusteAplicar && reiniciaDepois(p.Alvo) {
		r.Numeros = map[string]int64{"reinicia": 1}
	}
	return r
}
