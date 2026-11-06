package acoes

import (
	"encoding/json"
	"testing"
)

// "Agora, sem aviso" (David, 2026-11-06): the team may restart at once, without the countdown, when the person is not using the
// computer. It is an explicit flag: Prazo 0 alone still means "the usual 5 minutes".

func TestReiniciarAgoraSemAvisoENaoOPrazoPadrao(t *testing.T) {
	p, err := Validar(Pedido{ID: idBom, Acao: Reiniciar, Agora: true})
	if err != nil || !p.Agora || p.Prazo != 0 {
		t.Fatalf("agora: %+v %v", p, err)
	}
	// Without the flag, 0 is still the default warning.
	q, err := Validar(Pedido{ID: idBom, Acao: Reiniciar})
	if err != nil || q.Agora || q.Prazo != PrazoReiniciarPadrao {
		t.Fatalf("sem a marca o padrão continua: %+v %v", q, err)
	}
	// "Now" and a countdown together make no sense.
	if _, err := Validar(Pedido{ID: idBom, Acao: Reiniciar, Agora: true, Prazo: 300}); err == nil {
		t.Error("agora com prazo devia ser recusado")
	}
}

func TestOAgoraSoValeParaReiniciarERenomearComReinicio(t *testing.T) {
	for _, a := range Catalogo {
		if a == Reiniciar || a == RenomearComputador {
			continue
		}
		p := Pedido{ID: idBom, Acao: a, Agora: true}
		if ComAlvo(a) {
			p.Alvo = "Spooler"
			if a == ProgramaDesinstalar {
				p.Alvo = "Adobe Reader"
			}
		}
		if _, err := Validar(p); err == nil {
			t.Errorf("%s não reinicia: o agora devia ser recusado", a)
		}
	}
	// Rename: only together with the restart.
	if _, err := Validar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "PC-1", Agora: true}); err == nil {
		t.Error("renomear sem reinício não tem agora")
	}
	p, err := Validar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "PC-1", ReiniciarDepois: true, Agora: true})
	if err != nil || !p.Agora || p.Prazo != 0 {
		t.Errorf("renomear e reiniciar agora: %+v %v", p, err)
	}
}

func TestArgumentosDoAgoraIdaEVolta(t *testing.T) {
	args := Argumentos(Pedido{ID: idBom, Acao: Reiniciar, Agora: true})
	if len(args) != 3 || args[2] != "agora" {
		t.Fatalf("argumentos: %q", args)
	}
	p, err := DeArgumentos(args)
	if err != nil || !p.Agora || p.Prazo != 0 {
		t.Fatalf("volta: %+v %v", p, err)
	}
	// The word "agora" in another action is refused.
	if _, err := DeArgumentos([]string{idBom, RedeDNS, "agora"}); err == nil {
		t.Error("agora em ação que não reinicia")
	}
	r, err := DeArgumentos(Argumentos(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "PC-1", ReiniciarDepois: true, Agora: true}))
	if err != nil || !r.Agora || !r.ReiniciarDepois {
		t.Errorf("renomear: %+v %v", r, err)
	}
}

func TestExecutarReiniciarAgoraAgendaComPrazoZeroEDizReiniciando(t *testing.T) {
	s := &sistemaFalso{}
	s.prazo = 99
	r := Executar(Pedido{ID: idBom, Acao: Reiniciar, Agora: true}, s)
	if r.Resultado != ResultadoOK || r.Codigo != "reiniciando" || s.prazo != 0 || s.msg == "" {
		t.Errorf("%+v prazo %d", r, s.prazo)
	}
	if v, ok := r.Numeros["prazoSegundos"]; !ok || v != 0 {
		t.Errorf("números: %+v", r.Numeros)
	}
	// Rename and restart now.
	s = &sistemaFalso{}
	s.prazo = 99
	r = Executar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "VENDAS-01", ReiniciarDepois: true, Agora: true}, s)
	if r.Resultado != ResultadoOK || r.Codigo != "renomeado" || s.prazo != 0 {
		t.Errorf("renomear agora: %+v prazo %d", r, s.prazo)
	}
}

// What the server sends (agente_acoes_pendentes) decodes into the request: the flag and the zero together.
func TestOJsonDoServidorComAgoraViraOPedido(t *testing.T) {
	var p Pedido
	if err := json.Unmarshal([]byte(`{"id":"`+idBom+`","acao":"reiniciar","prazoSegundos":0,"agora":true}`), &p); err != nil {
		t.Fatal(err)
	}
	v, err := Validar(p)
	if err != nil || !v.Agora || v.Prazo != 0 {
		t.Fatalf("%+v %v", v, err)
	}
	// An older server never sends the flag: a zero stays the usual warning.
	var q Pedido
	_ = json.Unmarshal([]byte(`{"id":"`+idBom+`","acao":"reiniciar","prazoSegundos":300}`), &q)
	if w, err := Validar(q); err != nil || w.Agora || w.Prazo != 300 {
		t.Fatalf("%+v %v", w, err)
	}
}
