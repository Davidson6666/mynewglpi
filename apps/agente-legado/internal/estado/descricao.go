package estado

import (
	"fmt"
	"strconv"
)

// The phrases of `agente status` that the technician guide quotes (docs/instalacao-agente.md). A rules test checks that the guide
// has each of them exactly as it is here, so the guide cannot drift from what the program prints.
const (
	FraseSituacao    = "Situação do agente:"
	FraseUltimoEnvio = "Último inventário enviado:"
	FraseNaoEnviado  = "Inventário: ainda não enviado (último resultado:"
	FraseFila        = "Inventários esperando na fila para entregar:"
)

// Descrever is the text of `agente status` about the state: one line per fact, in plain Portuguese.
func Descrever(e Estado) []string {
	var l []string
	l = append(l, FraseSituacao+" "+valorOu(e.Situacao, "desconhecida"))
	if e.UltimoBatimentoEm != nil {
		l = append(l, "Último batimento: "+e.UltimoBatimentoEm.Local().Format("02/01/2006 15:04:05"))
	}
	if e.Inventario != nil {
		if e.Inventario.UltimoEnvioEm != nil {
			l = append(l, FraseUltimoEnvio+" "+e.Inventario.UltimoEnvioEm.Local().Format("02/01/2006 15:04:05")+" (resultado: "+valorOu(e.Inventario.UltimoResultado, "desconhecido")+")")
		} else {
			l = append(l, FraseNaoEnviado+" "+valorOu(e.Inventario.UltimoResultado, "nenhum")+")")
		}
		if e.Inventario.NaFila > 0 {
			l = append(l, FraseFila+" "+strconv.Itoa(e.Inventario.NaFila))
		}
	}
	if e.Parado != nil {
		l = append(l, fmt.Sprintf("Parado desde %s (o servidor não reconheceu o agente). Gere um código novo e rode: agente registrar",
			e.Parado.Em.Local().Format("02/01/2006 15:04:05")))
	}
	return l
}

func valorOu(v, padrao string) string {
	if v == "" {
		return padrao
	}
	return v
}
