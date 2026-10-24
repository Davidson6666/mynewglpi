package atualizacao

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// PlataformaWindows is the only platform with an agent today.
const PlataformaWindows = "windows-amd64"

// LimiteArquivoBytes is the biggest agent file accepted (the same limit as the server's contract).
const LimiteArquivoBytes = 64 << 20

// PrefixoAssinatura goes before the manifest text in what is signed, so that a signature made for another use never passes for
// this one. The release tool uses the same line (packages/shared: PREFIXO_ASSINATURA_MANIFESTO).
const PrefixoAssinatura = "cybertec-agente-manifesto-v1\n"

// Manifesto is what the release tool signed.
type Manifesto struct {
	EmitidoEm  string `json:"emitidoEm"`
	Plataforma string `json:"plataforma"`
	SHA256     string `json:"sha256"`
	Tamanho    int64  `json:"tamanho"`
	Versao     string `json:"versao"`
}

var (
	formatoSHA256  = regexp.MustCompile(`^[0-9a-f]{64}$`)
	formatoEmitido = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,9})?Z$`)
)

// Canonico is the exact text that is signed: keys in alphabetical order, no spaces. Every field is checked against a safe
// alphabet by Analisar, so nothing needs escaping, and the text can be compared byte for byte with what arrived.
func (m Manifesto) Canonico() string {
	return fmt.Sprintf(`{"emitidoEm":%q,"plataforma":%q,"sha256":%q,"tamanho":%d,"versao":%q}`,
		m.EmitidoEm, m.Plataforma, m.SHA256, m.Tamanho, m.Versao)
}

// ErrManifestoInvalido is any manifest that is not exactly the strict, canonical one.
var ErrManifestoInvalido = errors.New("manifesto inválido")

// Analisar reads the signed text. It refuses an unknown key, a repeated key, a wrong type, a value outside its alphabet and any
// text that is not exactly the canonical form (extra spaces, another key order).
func Analisar(texto string) (Manifesto, error) {
	var m Manifesto
	if len(texto) == 0 || len(texto) > 1024 {
		return m, ErrManifestoInvalido
	}
	d := json.NewDecoder(strings.NewReader(texto))
	d.DisallowUnknownFields()
	if err := d.Decode(&m); err != nil {
		return Manifesto{}, ErrManifestoInvalido
	}
	if d.More() {
		return Manifesto{}, ErrManifestoInvalido
	}
	if m.Plataforma != PlataformaWindows || !formatoSHA256.MatchString(m.SHA256) || !formatoEmitido.MatchString(m.EmitidoEm) ||
		m.Tamanho < 1 || m.Tamanho > LimiteArquivoBytes {
		return Manifesto{}, ErrManifestoInvalido
	}
	if _, ok := ParseVersao(m.Versao); !ok {
		return Manifesto{}, ErrManifestoInvalido
	}
	if m.Canonico() != texto {
		return Manifesto{}, ErrManifestoInvalido
	}
	return m, nil
}
