package servidor

import (
	"net/url"
	"regexp"
	"strings"
)

// The request itself (LinkPc) is in servidor.go, the only file of the agent that talks to the network; what is checked here needs none.

// formatoDoCodigoDoLink is the secret after "#token=": random letters, digits, "-" and "_" (the server makes 43).
var formatoDoCodigoDoLink = regexp.MustCompile(`^token=[A-Za-z0-9_-]{20,200}$`)

// ValidarLinkPc accepts only https://<host>/pc#token=<secret> with a host in the list. Anything else (another site, a path, a query, a
// user, a different fragment) is an answer outside the contract: the agent never sends a person to an address it did not expect.
func ValidarLinkPc(bruto string, hostsPermitidos ...string) error {
	u, err := url.Parse(bruto)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.Path != "/pc" || u.RawQuery != "" || u.Opaque != "" {
		return &ErroResposta{Motivo: "link fora do contrato"}
	}
	if !formatoDoCodigoDoLink.MatchString(u.Fragment) || strings.ContainsAny(bruto, " \r\n\t") {
		return &ErroResposta{Motivo: "link fora do contrato"}
	}
	for _, h := range hostsPermitidos {
		if h != "" && strings.EqualFold(h, u.Host) {
			return nil
		}
	}
	return &ErroResposta{Motivo: "link para um endereço desconhecido"}
}
