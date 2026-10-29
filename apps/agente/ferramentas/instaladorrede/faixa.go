// Package instaladorrede is the logic of the network installer of the Cybertec team (docs/instalador-de-rede.md): it takes a range of
// addresses of the customer's LAN, lets a technician pick machines, and runs the silent installer of the agent on them with an
// administrator credential typed at that moment. It is a tool of the team, run on a computer of the team: it is NOT part of the agent
// (the rules of the module skip this folder and forbid the agent to import it).
package instaladorrede

import (
	"errors"
	"fmt"
	"net/netip"
	"strings"
)

// MaxEnderecos is the widest range the tool accepts: a /22. Wider than one floor of a hospital is a typing mistake, or a scan.
const MaxEnderecos = 1024

var privadas = []netip.Prefix{
	netip.MustParsePrefix("10.0.0.0/8"),
	netip.MustParsePrefix("172.16.0.0/12"),
	netip.MustParsePrefix("192.168.0.0/16"),
}

func ehPrivado(a netip.Addr) bool {
	for _, p := range privadas {
		if p.Contains(a) {
			return true
		}
	}
	return false
}

func paraNumero(a netip.Addr) uint32 {
	b := a.As4()
	return uint32(b[0])<<24 | uint32(b[1])<<16 | uint32(b[2])<<8 | uint32(b[3])
}

func deNumero(n uint32) netip.Addr {
	return netip.AddrFrom4([4]byte{byte(n >> 24), byte(n >> 16), byte(n >> 8), byte(n)})
}

func enderecoV4(texto string) (netip.Addr, error) {
	a, err := netip.ParseAddr(strings.TrimSpace(texto))
	if err != nil || !a.Is4() {
		return netip.Addr{}, fmt.Errorf("%q não é um endereço IPv4 válido", strings.TrimSpace(texto))
	}
	return a, nil
}

// ExpandirFaixa turns what the technician typed into the list of addresses to look at. It accepts a single address
// ("192.168.1.5"), a start and an end ("10.0.5.10-10.0.5.20") or a CIDR block ("192.168.10.0/24", without the network and the
// broadcast address). Only private IPv4 addresses are accepted (10/8, 172.16/12, 192.168/16) and at most MaxEnderecos of them.
func ExpandirFaixa(entrada string) ([]string, error) {
	t := strings.TrimSpace(entrada)
	if t == "" {
		return nil, errors.New("digite uma faixa de endereços, por exemplo 192.168.10.0/24")
	}
	if strings.ContainsAny(t, ", ;") {
		return nil, errors.New("digite uma faixa só: um endereço, início-fim ou um bloco com barra")
	}
	var inicio, fim uint32
	switch {
	case strings.Contains(t, "/"):
		p, err := netip.ParsePrefix(t)
		if err != nil || !p.Addr().Is4() {
			return nil, fmt.Errorf("%q não é um bloco IPv4 válido", t)
		}
		p = p.Masked()
		inicio = paraNumero(p.Addr())
		fim = inicio + (uint32(1)<<(32-p.Bits()) - 1)
		if p.Bits() <= 30 { // drop the network and the broadcast address
			inicio++
			fim--
		}
	case strings.Contains(t, "-"):
		partes := strings.Split(t, "-")
		if len(partes) != 2 {
			return nil, fmt.Errorf("%q: use início-fim, por exemplo 10.0.5.10-10.0.5.20", t)
		}
		a, err := enderecoV4(partes[0])
		if err != nil {
			return nil, err
		}
		b, err := enderecoV4(partes[1])
		if err != nil {
			return nil, err
		}
		inicio, fim = paraNumero(a), paraNumero(b)
		if fim < inicio {
			return nil, fmt.Errorf("%q: o fim vem antes do início", t)
		}
	default:
		a, err := enderecoV4(t)
		if err != nil {
			return nil, err
		}
		inicio = paraNumero(a)
		fim = inicio
	}
	if uint64(fim)-uint64(inicio)+1 > MaxEnderecos {
		return nil, fmt.Errorf("a faixa tem mais de %d endereços: use uma faixa menor (no máximo uma /22)", MaxEnderecos)
	}
	ips := make([]string, 0, fim-inicio+1)
	for n := inicio; ; n++ {
		a := deNumero(n)
		if !ehPrivado(a) {
			return nil, fmt.Errorf("%s não é um endereço de rede privada: esta ferramenta só mexe na rede local do cliente", a)
		}
		ips = append(ips, a.String())
		if n == fim {
			break
		}
	}
	return ips, nil
}
