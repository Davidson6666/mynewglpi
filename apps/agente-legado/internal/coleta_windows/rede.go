//go:build windows

package coleta_windows

import (
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"

	"cybertec/agente-legado/internal/inventario"
)

const (
	familiaIPv4         = 2    // AF_INET
	pularAnycast        = 0x2  // GAA_FLAG_SKIP_ANYCAST
	pularMulticast      = 0x4  // GAA_FLAG_SKIP_MULTICAST
	pularDNS            = 0x8  // GAA_FLAG_SKIP_DNS_SERVER
	incluirGateways     = 0x80 // GAA_FLAG_INCLUDE_GATEWAYS
	adaptadorAtivo      = 1    // IfOperStatusUp
	tipoLoopback        = 24   // IF_TYPE_SOFTWARE_LOOPBACK
	tipoTunel           = 131  // IF_TYPE_TUNNEL
	erroBufferPequeno   = syscall.Errno(111)
	tentativasAdaptador = 4
)

type adaptador struct {
	ips        []string
	mac        *string
	comGateway bool
	metrica    uint32
	// ifType is the IANA interface type of the adapter: 71 is Wi-Fi, 6 is Ethernet.
	ifType uint32
	// descricao is the name the driver gives the adapter, used to tell a virtual adapter from the real cable or radio.
	descricao string
}

// escolherPrincipal returns the index of the main interface: the adapter with a gateway and, among those, the lowest metric.
func escolherPrincipal(candidatos []adaptador) int {
	principal := 0
	for i, c := range candidatos {
		p := candidatos[principal]
		if (c.comGateway && !p.comGateway) || (c.comGateway == p.comGateway && c.comGateway && c.metrica < p.metrica) {
			principal = i
		}
	}
	return principal
}

// conexaoDe says how the adapter connects (wifi, cabo or outro), by its type and never by the name of a network.
func conexaoDe(a adaptador) *string {
	c := inventario.ConexaoDe(a.ifType, a.descricao)
	return &c
}

// rede returns the MAC of the main interface, the internal IPv4 addresses of the active adapters
// (the main interface's first) and how the main interface connects. The main interface is the active adapter that has a gateway and the
// lowest metric. Loopback, tunnels, and the self-assigned range are left out.
func rede(falha func(string)) (*string, []string, *string) {
	const flags = pularAnycast | pularMulticast | pularDNS | incluirGateways
	tamanho := uint32(16 * 1024)
	var bloco []uint64 // 8-byte aligned memory for the structures that Windows fills in
	var primeiro *windows.IpAdapterAddresses
	for i := 0; i < tentativasAdaptador; i++ {
		bloco = make([]uint64, tamanho/8+1)
		primeiro = (*windows.IpAdapterAddresses)(unsafe.Pointer(&bloco[0]))
		err := windows.GetAdaptersAddresses(familiaIPv4, flags, 0, primeiro, &tamanho)
		if err == nil {
			break
		}
		primeiro = nil
		if err != erroBufferPequeno {
			falha("adaptadores_nao_lidos")
			return nil, nil, nil
		}
	}
	if primeiro == nil {
		falha("adaptadores_nao_lidos")
		return nil, nil, nil
	}

	var candidatos []adaptador
	for a := primeiro; a != nil; a = a.Next {
		if a.OperStatus != adaptadorAtivo || a.IfType == tipoLoopback || a.IfType == tipoTunel {
			continue
		}
		var c adaptador
		for u := a.FirstUnicastAddress; u != nil; u = u.Next {
			sa := u.Address.Sockaddr
			if sa == nil || sa.Addr.Family != familiaIPv4 {
				continue
			}
			ip := inventario.IPv4De((*syscall.RawSockaddrInet4)(unsafe.Pointer(sa)).Addr[:])
			if inventario.IPv4Interno(ip) {
				c.ips = append(c.ips, ip)
			}
		}
		if len(c.ips) == 0 {
			continue
		}
		c.comGateway = a.FirstGatewayAddress != nil
		c.metrica = a.Ipv4Metric
		c.ifType = a.IfType
		c.descricao = windows.UTF16PtrToString(a.Description)
		if a.PhysicalAddressLength == 6 {
			c.mac = inventario.MACDe(a.PhysicalAddress[:6])
		}
		candidatos = append(candidatos, c)
	}
	if len(candidatos) == 0 {
		return nil, nil, nil
	}
	principal := escolherPrincipal(candidatos)
	ips := append([]string(nil), candidatos[principal].ips...)
	for i, c := range candidatos {
		if i != principal {
			ips = append(ips, c.ips...)
		}
	}
	return candidatos[principal].mac, ips, conexaoDe(candidatos[principal])
}
