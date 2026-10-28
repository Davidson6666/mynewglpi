// Package atalho makes the desktop shortcut "Abrir chamado Cybertec" (stage 5, step 9): an internet shortcut (.url, plain text) that
// opens the customer portal with THIS machine already chosen in the ticket form. Only the pure rules are here: the address and the
// text of the file. Writing the file is internal/servico (administrator). The file holds an address and the id of the machine, and
// nothing secret: the portal still asks the person to sign in and only accepts a machine of that person's own company.
package atalho

import (
	_ "embed"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

// NomeDoArquivo is the name of the shortcut on the desktop.
const NomeDoArquivo = "Abrir chamado Cybertec.url"

// NomeDoIcone is the name of the icon file kept in the program folder, next to agente.exe: a .url shortcut can only point to an icon
// file (the browser's own icon shows when it has none).
const NomeDoIcone = "cybertec.ico"

// Icone is the icon of the shortcut (the red "C" of the brand, 16 to 256 pixels), made by scripts/gerar-icone-atalho.mjs and carried
// inside agente.exe, so the installer needs no extra file.
//
//go:embed cybertec.ico
var Icone []byte

// formatoIcone is an absolute Windows path to an .ico file: no quotes, no control characters (a line break would add a line to the
// shortcut), no wildcards.
var formatoIcone = regexp.MustCompile(`^[A-Za-z]:\\[^"<>|*?\x00-\x1f]+\.ico$`)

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

// ErroIcone is an icon path that the agent refuses to put in a shortcut.
var ErroIcone = errors.New("caminho do ícone inválido")

// Conteudo is the text of the .url file (Windows reads it as an internet shortcut). `icone` is the full path of the .ico file; empty
// leaves the shortcut with the default icon.
func Conteudo(portal, maquinaID, icone string) (string, error) {
	e, err := Endereco(portal, maquinaID)
	if err != nil {
		return "", err
	}
	linhaIcone := ""
	if icone != "" {
		if !formatoIcone.MatchString(icone) {
			return "", ErroIcone
		}
		linhaIcone = "IconFile=" + icone + "\r\n"
	}
	return "[InternetShortcut]\r\nURL=" + e + "\r\n" + linhaIcone + "IconIndex=0\r\n", nil
}

// MarcaDoLink is what identifies the secret in the address of the shortcut of the computer.
const MarcaDoLink = "/pc#token="

// EnderecoDoPc is the address of the entry page of the portal of the computer, with NO secret: what the shortcut holds until the service
// puts a fresh link in it (and what it holds, in plain words for the person, if the service cannot).
func EnderecoDoPc(portal string) (string, error) {
	base, err := ValidarPortal(portal)
	if err != nil {
		return "", err
	}
	return base.JoinPath("pc").String(), nil
}

// ConteudoComLink is the text of the .url file of the shortcut of the computer (docs/acesso-pelo-pc.md): no sign-in and no password.
// `endereco` is either the link the server made for this computer (https://<host>/pc#token=...) or the plain entry page.
func ConteudoComLink(endereco, icone string) (string, error) {
	u, err := url.Parse(endereco)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.Path != "/pc" || u.RawQuery != "" ||
		strings.ContainsAny(endereco, "\r\n\x00") {
		return "", ErroPortal
	}
	linhaIcone := ""
	if icone != "" {
		if !formatoIcone.MatchString(icone) {
			return "", ErroIcone
		}
		linhaIcone = "IconFile=" + icone + "\r\n"
	}
	return "[InternetShortcut]\r\nURL=" + endereco + "\r\n" + linhaIcone + "IconIndex=0\r\n", nil
}

// TemLink tells whether the text of a shortcut file is the shortcut OF THE COMPUTER (its address is the entry page /pc of an https host:
// the old shortcut that opens the sign-in portal is NOT, and is never touched) and whether it already holds a link (a secret).
func TemLink(conteudo string) (ehNosso, temLink bool) {
	texto := strings.TrimPrefix(conteudo, "\ufeff")
	if !strings.HasPrefix(texto, "[InternetShortcut]") {
		return false, false
	}
	for _, linha := range strings.Split(texto, "\n") {
		linha = strings.TrimRight(linha, "\r")
		if !strings.HasPrefix(linha, "URL=") {
			continue
		}
		u, err := url.Parse(strings.TrimPrefix(linha, "URL="))
		if err != nil || u.Scheme != "https" || u.Host == "" || u.Path != "/pc" || u.RawQuery != "" {
			return false, false
		}
		return true, strings.HasPrefix(u.Fragment, "token=") && len(u.Fragment) > len("token=")
	}
	return false, false
}
