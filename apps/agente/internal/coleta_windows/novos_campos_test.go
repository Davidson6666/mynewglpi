//go:build windows

package coleta_windows

import (
	"strings"
	"testing"
	"time"
)

func TestPrincipalEhOAdaptadorComGatewayEMenorMetrica(t *testing.T) {
	// Wi-Fi and cable both up with a gateway: the lowest metric is the main interface, whatever the kind.
	dois := []adaptador{
		{comGateway: true, metrica: 25, ifType: 71},
		{comGateway: true, metrica: 10, ifType: 6},
	}
	if i := escolherPrincipal(dois); i != 1 {
		t.Errorf("devia ser o cabo (métrica 10), veio o índice %d", i)
	}
	// A gateway beats no gateway, even with a worse metric.
	semGateway := []adaptador{{comGateway: false, metrica: 5}, {comGateway: true, metrica: 50}}
	if i := escolherPrincipal(semGateway); i != 1 {
		t.Errorf("o com gateway ganha: índice %d", i)
	}
	if i := escolherPrincipal([]adaptador{{ifType: 71}}); i != 0 {
		t.Errorf("um só candidato: índice %d", i)
	}
}

func TestConexaoDoAdaptadorPrincipalSegueOTipo(t *testing.T) {
	if got := conexaoDe(adaptador{ifType: 71}); got == nil || *got != "wifi" {
		t.Errorf("tipo 71: %v", got)
	}
	if got := conexaoDe(adaptador{ifType: 6}); got == nil || *got != "cabo" {
		t.Errorf("tipo 6: %v", got)
	}
}

// The new fields, read for real on this machine: they have to be inside the contract whatever the machine is (desktop or notebook,
// one monitor or none, cable or Wi-Fi). It does not say which values this machine has, only that they are possible values.
func TestColetaRealTrazOsCamposNovosDentroDoContrato(t *testing.T) {
	inv, problemas := Novo("0.15.0-teste", time.Now()).Coletar()
	t.Logf("problemas ao ler (códigos): %v", problemas)
	if e := inv.Maquina.TipoEquipamento; e != nil && *e != "desktop" && *e != "notebook" && *e != "outro" {
		t.Errorf("tipo de equipamento fora da lista: %q", *e)
	}
	if c := inv.Rede.Conexao; c != nil && *c != "wifi" && *c != "cabo" && *c != "outro" {
		t.Errorf("conexão fora da lista: %q", *c)
	}
	if inv.Hardware.Monitores == nil {
		t.Error("monitores nunca é nulo: sem monitor é lista vazia")
	}
	principais := 0
	for _, m := range inv.Hardware.Monitores {
		if m.Principal {
			principais++
		}
		if m.Polegadas != nil && (*m.Polegadas < 1 || *m.Polegadas > 200) {
			t.Errorf("polegadas absurdas: %v", *m.Polegadas)
		}
	}
	if principais > 1 {
		t.Errorf("no máximo um principal, vieram %d", principais)
	}
	t.Logf("tipo=%s conexao=%s monitores=%d", valorOuVazio(inv.Maquina.TipoEquipamento), valorOuVazio(inv.Rede.Conexao), len(inv.Hardware.Monitores))
	for _, m := range inv.Hardware.Monitores {
		t.Logf("monitor: fab=%s modelo=%s pol=%v larg=%v alt=%v hz=%v principal=%v", valorOuVazio(m.Fabricante), valorOuVazio(m.Modelo), m.Polegadas != nil && *m.Polegadas > 0, m.LarguraPx != nil, m.AlturaPx != nil, m.Hz != nil, m.Principal)
		if m.Polegadas != nil {
			t.Logf("  polegadas=%.1f", *m.Polegadas)
		}
		if m.LarguraPx != nil && m.AlturaPx != nil && m.Hz != nil {
			t.Logf("  modo=%dx%d @%d Hz", *m.LarguraPx, *m.AlturaPx, *m.Hz)
		}
	}
	b, err := inv.Marshal()
	if err != nil || !strings.Contains(string(b), `"monitores":[`) {
		t.Errorf("o JSON precisa ter a lista de monitores: %v", err)
	}
}

func valorOuVazio(p *string) string {
	if p == nil {
		return "(nulo)"
	}
	return *p
}
