// Package atalho makes the desktop shortcut "Abrir chamado Cybertec" (stage 5, step 9): an internet shortcut (.url, plain text) that
// opens the customer portal with THIS machine already chosen in the ticket form. Only the pure rules are here: the address and the
// text of the file. Writing the file is internal/servico (administrator). The file holds an address and the id of the machine, and
// nothing secret: the portal still asks the person to sign in and only accepts a machine of that person's own company.
package atalho

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

// NomeDoArquivo is the name of the shortcut on the desktop.
const NomeDoArquivo = "Abrir chamado Cybertec.url"

var formatoMaquina = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// ErroPortal is an address of the portal that the agent refuses to put in a shortcut.
var ErroPortal = errors.New("endereço do portal inválido")

// ErroMaquina is a machine id that is not a UUID.
var ErroMaquina = errors.New("código da máquina inválido")

// ValidarPortal accepts an address like https://host or https://host:port, nothing else: no user, path, query or fragment. Plain
// http is accepted ONLY for localhost (a development machine); anything else must be https.
func ValidarPortal(bruto string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(bruto))
	if err != nil {
		return nil, fmt.Errorf("%w: não foi possível ler o endereço", ErroPortal)
	}
	local := u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1"
	if u.Scheme != "https" && !(u.Scheme == "http" && local) {
		return nil, fmt.Errorf("%w: use https://", ErroPortal)
	}
	if u.Hostname() == "" || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" || u.Opaque != "" {
		return nil, fmt.Errorf("%w: informe só o endereço do site, sem usuário, caminho nem parâmetros", ErroPortal)
	}
	return &url.URL{Scheme: u.Scheme, Host: u.Host}, nil
}

// Endereco is the address the shortcut opens: the ticket form of the portal with this machine chosen.
func Endereco(portal, maquinaID string) (string, error) {
	base, err := ValidarPortal(portal)
	if err != nil {
		return "", err
	}
	if !formatoMaquina.MatchString(maquinaID) {
		return "", ErroMaquina
	}
	return base.JoinPath("meus-chamados", "novo").String() + "?maquina=" + maquinaID, nil
}

// Conteudo is the text of the .url file (Windows reads it as an internet shortcut).
func Conteudo(portal, maquinaID string) (string, error) {
	e, err := Endereco(portal, maquinaID)
	if err != nil {
		return "", err
	}
	return "[InternetShortcut]\r\nURL=" + e + "\r\nIconIndex=0\r\n", nil
}
