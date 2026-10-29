package instaladorrede

import (
	"strings"
	"testing"
)

func TestFaixaEmCIDRTiraRedeEBroadcast(t *testing.T) {
	ips, err := ExpandirFaixa("192.168.10.0/24")
	if err != nil {
		t.Fatal(err)
	}
	if len(ips) != 254 || ips[0] != "192.168.10.1" || ips[253] != "192.168.10.254" {
		t.Errorf("esperava 254 hosts de .1 a .254, veio %d (%v ... %v)", len(ips), ips[0], ips[len(ips)-1])
	}
}

func TestFaixaComInicioEFim(t *testing.T) {
	ips, err := ExpandirFaixa("10.0.5.10-10.0.5.14")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(ips, ",") != "10.0.5.10,10.0.5.11,10.0.5.12,10.0.5.13,10.0.5.14" {
		t.Errorf("faixa: %v", ips)
	}
}

func TestFaixaUmUnicoEndereco(t *testing.T) {
	ips, err := ExpandirFaixa("172.16.0.7")
	if err != nil || len(ips) != 1 || ips[0] != "172.16.0.7" {
		t.Errorf("um endereço: %v %v", ips, err)
	}
}

func TestFaixaRecusaEnderecoPublico(t *testing.T) {
	// A hospital network is private. A public range is a typing mistake or something worse: the tool never touches it.
	for _, publico := range []string{"8.8.8.0/24", "200.10.10.1", "10.0.0.1-200.0.0.9", "172.32.0.1", "192.169.0.1"} {
		if _, err := ExpandirFaixa(publico); err == nil {
			t.Errorf("%q devia ser recusado (não é rede privada)", publico)
		}
	}
}

func TestFaixaRecusaFaixaGrandeDemais(t *testing.T) {
	// A /16 has 65534 hosts: far more than one hospital floor, and a scan that wide is not what this tool is for.
	if _, err := ExpandirFaixa("10.1.0.0/16"); err == nil {
		t.Error("uma /16 devia ser recusada")
	}
	if _, err := ExpandirFaixa("10.1.0.1-10.1.8.1"); err == nil {
		t.Error("mais de 1024 endereços devia ser recusado")
	}
	if ips, err := ExpandirFaixa("10.1.0.0/22"); err != nil || len(ips) != 1022 {
		t.Errorf("uma /22 (1022 hosts) cabe no limite: %d %v", len(ips), err)
	}
}

func TestFaixaRecusaEntradaInvalida(t *testing.T) {
	for _, ruim := range []string{"", "   ", "abc", "192.168.1.300", "192.168.1.0/33", "192.168.1.9-192.168.1.2", "::1", "fe80::1/64", "192.168.1.1,192.168.1.2"} {
		if _, err := ExpandirFaixa(ruim); err == nil {
			t.Errorf("%q devia dar erro", ruim)
		}
	}
}

func TestFaixaAceitaEspacosAoRedor(t *testing.T) {
	ips, err := ExpandirFaixa("  192.168.1.5  ")
	if err != nil || len(ips) != 1 {
		t.Errorf("%v %v", ips, err)
	}
}
