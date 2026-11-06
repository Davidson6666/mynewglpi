package inventario

import (
	"strings"
	"testing"
)

func inventarioMinimo() Inventario {
	var inv Inventario
	inv.Maquina.Nome = "PC"
	inv.Sistema.Nome = "Windows 11 Pro"
	inv.Rede.IPv4 = []string{}
	return inv
}

func TestNormalizarDescartaValoresDeMonitorForaDosLimites(t *testing.T) {
	inv := inventarioMinimo()
	inv.Hardware.Monitores = []Monitor{{
		Polegadas: ponteiro(500.0), LarguraPx: ponteiro(0), AlturaPx: ponteiro(30000), Hz: ponteiro(5000),
	}, {
		Polegadas: ponteiro(24.0), LarguraPx: ponteiro(1920), AlturaPx: ponteiro(1080), Hz: ponteiro(60),
	}}
	inv.Normalizar()
	ruim, bom := inv.Hardware.Monitores[0], inv.Hardware.Monitores[1]
	if ruim.Polegadas != nil || ruim.LarguraPx != nil || ruim.AlturaPx != nil || ruim.Hz != nil {
		t.Errorf("valores fora dos limites viram nulos, não erro: %+v", ruim)
	}
	if bom.Polegadas == nil || *bom.Polegadas != 24.0 || *bom.Hz != 60 {
		t.Errorf("valores bons ficam: %+v", bom)
	}
}

func TestNormalizarLimitaOitoMonitoresEUmSoPrincipal(t *testing.T) {
	inv := inventarioMinimo()
	for i := 0; i < 10; i++ {
		inv.Hardware.Monitores = append(inv.Hardware.Monitores, Monitor{Principal: i >= 2})
	}
	inv.Normalizar()
	if len(inv.Hardware.Monitores) != 8 {
		t.Fatalf("no máximo 8 monitores: %d", len(inv.Hardware.Monitores))
	}
	principais := 0
	for i, m := range inv.Hardware.Monitores {
		if m.Principal {
			principais++
			if i != 2 {
				t.Errorf("fica o primeiro marcado (posição 2), ficou o %d", i)
			}
		}
	}
	if principais != 1 {
		t.Errorf("exatamente um principal, vieram %d", principais)
	}
}

func TestNormalizarSemMonitoresMandaListaVaziaNuncaNula(t *testing.T) {
	inv := inventarioMinimo()
	inv.Normalizar()
	b, err := inv.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"monitores":[]`) {
		t.Errorf("o contrato aceita lista vazia, não null: %s", b)
	}
}

func TestNormalizarAnulaTipoEConexaoForaDaLista(t *testing.T) {
	inv := inventarioMinimo()
	inv.Maquina.TipoEquipamento = ponteiro("servidor")
	inv.Rede.Conexao = ponteiro("bluetooth")
	inv.Normalizar()
	if inv.Maquina.TipoEquipamento != nil || inv.Rede.Conexao != nil {
		t.Errorf("fora da lista vira nulo: %v %v", inv.Maquina.TipoEquipamento, inv.Rede.Conexao)
	}
	inv.Maquina.TipoEquipamento = ponteiro("notebook")
	inv.Rede.Conexao = ponteiro("wifi")
	inv.Normalizar()
	if inv.Maquina.TipoEquipamento == nil || *inv.Maquina.TipoEquipamento != "notebook" || inv.Rede.Conexao == nil || *inv.Rede.Conexao != "wifi" {
		t.Error("valores da lista ficam")
	}
}
