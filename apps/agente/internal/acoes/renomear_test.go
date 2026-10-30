package acoes

import (
	"errors"
	"strings"
	"testing"
)

func (s *sistemaFalso) RenomearComputador(nome string) error {
	s.chamadas = append(s.chamadas, "renomear")
	s.nomeRecebido = nome
	return s.erroNome
}

func TestRenomearEstaNoCatalogo(t *testing.T) {
	if RenomearComputador != "renomear_computador" || !NoCatalogo(RenomearComputador) {
		t.Fatalf("renomear_computador fora do catálogo: %q", RenomearComputador)
	}
}

func TestNomeValidoAceitaSoNomeSimples(t *testing.T) {
	bons := []string{"A", "PC-1", "vendas", "VENDAS-01", strings.Repeat("A", 15), "a1b2"}
	for _, n := range bons {
		if !NomeValido(n) {
			t.Errorf("%q devia ser aceito", n)
		}
	}
	ruins := []string{"", " ", strings.Repeat("A", 16), "12345", "-VENDAS", "VENDAS-", "VENDAS 01", "VENDAS_01", "VÉNDAS",
		"VENDAS.local", "PC;calc", "PC&dir", "PC\"x", "../x", "a\nb", "PC\x00", "PC|x", "%TEMP%", "$env"}
	for _, n := range ruins {
		if NomeValido(n) {
			t.Errorf("%q devia ser recusado", n)
		}
	}
}

func TestValidarRenomear(t *testing.T) {
	p, err := Validar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "VENDAS-01", Prazo: 999})
	if err != nil || p.NomeNovo != "VENDAS-01" || p.Prazo != 0 || p.ReiniciarDepois {
		t.Errorf("sem reinício o aviso não vale: %+v %v", p, err)
	}
	p, err = Validar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "PC-1", ReiniciarDepois: true})
	if err != nil || p.Prazo != PrazoReiniciarPadrao || !p.ReiniciarDepois {
		t.Errorf("com reinício o aviso padrão é de 5 minutos: %+v %v", p, err)
	}
	if _, err := Validar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "PC-1", ReiniciarDepois: true, Prazo: 10}); err == nil {
		t.Error("aviso curto demais devia ser recusado")
	}
	for _, ruim := range []Pedido{
		{ID: idBom, Acao: RenomearComputador},
		{ID: idBom, Acao: RenomearComputador, NomeNovo: "PC 1"},
		{ID: idBom, Acao: RenomearComputador, NomeNovo: "12345"},
		{ID: idBom, Acao: LimparTemporarios, NomeNovo: "PC-1"},
		{ID: idBom, Acao: GerarNfo, ReiniciarDepois: true},
		{ID: idBom, Acao: Reiniciar, NomeNovo: "PC-1"},
	} {
		if _, err := Validar(ruim); err == nil {
			t.Errorf("devia recusar %+v", ruim)
		}
	}
}

func TestArgumentosDoRenomearVoltamIguaisEOutrasAcoesFicamComTres(t *testing.T) {
	p, _ := Validar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "VENDAS-01", ReiniciarDepois: true, Prazo: 600})
	args := Argumentos(p)
	if len(args) != 5 {
		t.Fatalf("o renomear leva 5 palavras: %v", args)
	}
	volta, err := DeArgumentos(args)
	if err != nil || volta != p {
		t.Errorf("voltou diferente: %+v %v (antes %+v)", volta, err, p)
	}
	for _, a := range []string{LimparTemporarios, GerarNfo, RedeDNS} {
		if got := Argumentos(Pedido{ID: idBom, Acao: a}); len(got) != 3 {
			t.Errorf("%s leva 3 palavras: %v", a, got)
		}
	}
	// Anything else is refused: the wrong number of words, a name with a space, a flag that is not 0 or 1, a name on another action.
	for _, ruim := range [][]string{
		{idBom, RenomearComputador, "0"},
		{idBom, RenomearComputador, "0", "PC 1", "0"},
		{idBom, RenomearComputador, "0", "PC-1", "2"},
		{idBom, RenomearComputador, "0", "PC-1"},
		{idBom, LimparTemporarios, "0", "PC-1", "0"},
		{idBom, RenomearComputador, "0", "PC-1", "0", "x"},
	} {
		if _, err := DeArgumentos(ruim); err == nil {
			t.Errorf("devia recusar %v", ruim)
		}
	}
}

func TestExecutarRenomear(t *testing.T) {
	s := &sistemaFalso{}
	r := Executar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "VENDAS-01"}, s)
	if r.Resultado != ResultadoOK || r.Codigo != "renomeado" {
		t.Errorf("feliz: %+v", r)
	}
	if len(s.chamadas) != 1 || s.chamadas[0] != "renomear" || s.nomeRecebido != "VENDAS-01" {
		t.Errorf("sem reinício só renomeia: %v (nome %q)", s.chamadas, s.nomeRecebido)
	}

	s = &sistemaFalso{}
	r = Executar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "VENDAS-01", ReiniciarDepois: true, Prazo: 600}, s)
	if r.Resultado != ResultadoOK || r.Codigo != "renomeado" || r.Numeros["prazoSegundos"] != 600 {
		t.Errorf("com reinício: %+v", r)
	}
	if strings.Join(s.chamadas, ",") != "renomear,reiniciar" || s.prazo != 600 || s.msg == "" {
		t.Errorf("renomeia e só depois agenda o reinício: %v prazo %d", s.chamadas, s.prazo)
	}

	// A domain computer is refused with its own code and is never restarted.
	s = &sistemaFalso{erroNome: ErrComputadorEmDominio}
	r = Executar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "PC-1", ReiniciarDepois: true}, s)
	if r.Resultado != ResultadoFalhou || r.Codigo != "dominio" || strings.Contains(strings.Join(s.chamadas, ","), "reiniciar") {
		t.Errorf("domínio: %+v %v", r, s.chamadas)
	}

	// Any other failure is a code, never the text of the system, and nothing restarts.
	s = &sistemaFalso{erroNome: errors.New("acesso negado ao caminho secreto do sistema")}
	r = Executar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "PC-1", ReiniciarDepois: true}, s)
	if r.Resultado != ResultadoFalhou || r.Codigo != "renomear" || strings.Contains(r.Codigo, "secreto") || len(s.chamadas) != 1 {
		t.Errorf("falha: %+v %v", r, s.chamadas)
	}

	// Renamed but the restart could not be scheduled: still a success (the name is set), with its own code.
	s = &sistemaFalso{}
	s.falha = nil
	r = Executar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "PC-1", ReiniciarDepois: true}, &reinicioQueFalha{s})
	if r.Resultado != ResultadoOK || r.Codigo != "renomeado_sem_reinicio" {
		t.Errorf("reinício falhou: %+v", r)
	}

	// Executar validates again: a bad name never reaches the system.
	s = &sistemaFalso{}
	r = Executar(Pedido{ID: idBom, Acao: RenomearComputador, NomeNovo: "PC;calc"}, s)
	if r.Resultado != ResultadoRecusada || len(s.chamadas) != 0 {
		t.Errorf("nome ruim: %+v %v", r, s.chamadas)
	}
}

// reinicioQueFalha renames fine but cannot schedule the restart.
type reinicioQueFalha struct{ *sistemaFalso }

func (r *reinicioQueFalha) AgendarReinicio(int, string) error { return errors.New("sem privilégio") }
