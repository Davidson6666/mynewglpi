package config

import (
	"net/url"
	"strings"
)

// Server move (2026-11-18). The production kit installed the agents with the Render address. The system now lives behind the address
// below, so the agent moves itself once. BOTH addresses are written here, in the program: nothing a server sends can change them, so
// nobody can use this to take the agents somewhere else. The move only happens when the new address answers its health check.
const (
	// ServidorAntigo is the address the production kit used (Render).
	ServidorAntigo = "https://glpi-web-oy72.onrender.com"
	// ServidorNovo is the address of the system in the store (Cloudflare Tunnel).
	ServidorNovo = "https://chamados.cybertecinformatica.com.br"
)

// MigrarServidor reads config.json and, if it still holds ServidorAntigo, switches it (and the portal address, when that was the old
// one too) to ServidorNovo, but only if `saudavel` says the new address is up. Any other address is left alone and `saudavel` is not
// even called. It returns the configuration in use and whether the file was changed.
func MigrarServidor(caminho string, saudavel func(base *url.URL) bool) (Config, bool, error) {
	c, err := Carregar(caminho)
	if err != nil {
		return c, false, err
	}
	antigo, err := ValidarServidor(ServidorAntigo)
	if err != nil {
		return c, false, err
	}
	atual, err := c.BaseURL()
	if err != nil || !strings.EqualFold(atual.Host, antigo.Host) {
		return c, false, nil
	}
	novo, err := ValidarServidor(ServidorNovo)
	if err != nil {
		return c, false, err
	}
	if !saudavel(novo) {
		return c, false, nil
	}
	c.Servidor = ServidorNovo
	if c.Portal != "" {
		if p, err := url.Parse(c.Portal); err == nil && strings.EqualFold(p.Host, antigo.Host) {
			p.Scheme, p.Host = novo.Scheme, novo.Host
			c.Portal = p.String()
		}
	}
	if err := Salvar(caminho, c); err != nil {
		return c, false, err
	}
	return c, true, nil
}
