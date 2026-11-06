package atualizacao

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"runtime"
	"strings"
)

// PlataformaWindows is the platform of THIS program: windows-legado-amd64 or windows-legado-386 (the legacy agent, one build per word
// size). The server only offers it the update of that platform.
var PlataformaWindows = "windows-legado-" + runtime.GOARCH // the same value as versao.Plataforma() (pinned in internal/nucleo)

// plataformasConhecidas are the platforms of the whole family. A manifest of another one of these is well formed but not for this
// program (the verifier answers "different platform"); anything outside the list is not a manifest.
var plataformasConhecidas = map[string]bool{"windows-amd64": true, "windows-legado-amd64": true, "windows-legado-386": true}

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
	if !plataformasConhecidas[m.Plataforma] || !formatoSHA256.MatchString(m.SHA256) || !formatoEmitido.MatchString(m.EmitidoEm) ||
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
