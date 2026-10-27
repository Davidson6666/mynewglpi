// Package pessoas holds "who uses this computer" (stage 5, step 9): the installer asks, an administrator writes the answer to
// pessoas.json, and the service sends it to the server once. A name, a sector and an optional e-mail typed by a person, nothing collected
// from the machine.
package pessoas

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"cybertec/agente/internal/arquivo"
)

const (
	// Maximo is how many people the installer may send (the server refuses more).
	Maximo     = 5
	minNome    = 2
	maxNome    = 80
	maxSetor   = 60
	maxEmail   = 120
	maxArquivo = 16 << 10
	separador  = "|"
)

// Pessoa is one name and, optionally, a sector and an e-mail. The e-mail only prefills "Criar acesso ao portal" on the machine record: it is
// never verified and nothing is sent to it. It is left out of the JSON when empty, so a list without e-mails keeps the same fingerprint.
type Pessoa struct {
	Nome  string `json:"nome"`
	Setor string `json:"setor,omitempty"`
	Email string `json:"email,omitempty"`
}

// formatoEmail is deliberately plain (the server and the database check the same shape): a plain address shape (text, one at sign, text, a dot, text), no spaces.
var formatoEmail = regexp.MustCompile(`^[^@\s]+@[^@\s]+\.[^@\s]+$`)

// Arquivo is the content of pessoas.json.
type Arquivo struct {
	Pessoas []Pessoa `json:"pessoas"`
}

// ErrLista is returned for a list the server would refuse; the text is for the person at the keyboard.
var ErrLista = errors.New("lista de pessoas inválida")

// Limpar drops control characters and trims the ends, like the server does.
func Limpar(s string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, s))
}

// Ler turns "Nome", "Nome|Setor" or "Nome|Setor|e-mail" into a Pessoa, checking the same limits as the server (counted in letters, not
// bytes). The e-mail is written in lower case. Whatever comes after the third bar belongs to the e-mail, which then fails the check.
func Ler(bruto string) (Pessoa, error) {
	nome, resto, _ := strings.Cut(bruto, separador)
	setor, email, _ := strings.Cut(resto, separador)
	p := Pessoa{Nome: Limpar(nome), Setor: Limpar(setor), Email: strings.ToLower(Limpar(email))}
	if n := utf8.RuneCountInString(p.Nome); n < minNome || n > maxNome {
		return Pessoa{}, fmt.Errorf("%w: o nome precisa ter de %d a %d letras", ErrLista, minNome, maxNome)
	}
	if utf8.RuneCountInString(p.Setor) > maxSetor {
		return Pessoa{}, fmt.Errorf("%w: o setor pode ter até %d letras", ErrLista, maxSetor)
	}
	if p.Email != "" && (utf8.RuneCountInString(p.Email) > maxEmail || strings.Contains(p.Email, separador) || !formatoEmail.MatchString(p.Email)) {
		return Pessoa{}, fmt.Errorf("%w: o e-mail não parece um e-mail (use nome@empresa.com.br, ou deixe em branco)", ErrLista)
	}
	return p, nil
}

// LerTodas reads the list typed by the installer (at most Maximo; an empty list is allowed: nobody was named).
func LerTodas(brutas []string) ([]Pessoa, error) {
	if len(brutas) > Maximo {
		return nil, fmt.Errorf("%w: no máximo %d pessoas por vez", ErrLista, Maximo)
	}
	lista := make([]Pessoa, 0, len(brutas))
	for _, b := range brutas {
		p, err := Ler(b)
		if err != nil {
			return nil, err
		}
		lista = append(lista, p)
	}
	return lista, nil
}

// Impressao is a short fingerprint of the list, kept in estado.json so the same list is not sent twice.
func Impressao(lista []Pessoa) string {
	dados, _ := json.Marshal(lista)
	soma := sha256.Sum256(dados)
	return hex.EncodeToString(soma[:8])
}

// Salvar writes pessoas.json (atomic).
func Salvar(caminho string, lista []Pessoa) error {
	if len(lista) > Maximo {
		return ErrLista
	}
	dados, err := json.MarshalIndent(Arquivo{Pessoas: lista}, "", "  ")
	if err != nil {
		return err
	}
	return arquivo.EscreverAtomico(caminho, dados)
}

// Carregar reads pessoas.json. A missing file is not an error: it returns (nil, false, nil) (nothing to send). A file that cannot be read
// or that the server would refuse comes back as an error, and the service sends nothing.
func Carregar(caminho string) ([]Pessoa, bool, error) {
	dados, err := os.ReadFile(caminho)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	if len(dados) > maxArquivo {
		return nil, false, fmt.Errorf("%w: arquivo grande demais", ErrLista)
	}
	dados = bytes.TrimPrefix(dados, []byte{0xEF, 0xBB, 0xBF})
	var a Arquivo
	if err := json.Unmarshal(dados, &a); err != nil {
		return nil, false, fmt.Errorf("%w: ilegível", ErrLista)
	}
	if len(a.Pessoas) > Maximo {
		return nil, false, fmt.Errorf("%w: pessoas demais", ErrLista)
	}
	for _, p := range a.Pessoas {
		if _, err := Ler(p.Nome + separador + p.Setor + separador + p.Email); err != nil {
			return nil, false, err
		}
	}
	return a.Pessoas, true, nil
}
