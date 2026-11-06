// Package papel is the part of the wallpaper that runs INSIDE the session of the user: `agente.exe papel-de-parede aplicar <arquivo>
// <estilo>`, started by the executor with the token of the user who is logged in (David, 2026-11-06). It changes the wallpaper of whoever
// runs it and nothing else. Anyone may run it by hand, so it only accepts what the executor gives it: a file with the exact name this
// system makes, inside the folder of the wallpapers, and one of the five styles. The pure rules are here; the call to Windows is in
// papel_windows.go.
package papel

import (
	"errors"
	"path/filepath"
	"strings"

	"cybertec/agente/internal/acoes"
)

// The exit codes of the command: one per reason, so the executor tells "the picture is not valid" from "Windows refused".
const (
	SaiOK         = 0
	SaiArgumentos = 2
	SaiArquivo    = 3
	SaiFalhou     = 4
)

// ErrArquivoInvalido is any file or style that is not exactly what the executor gives.
var ErrArquivoInvalido = errors.New("arquivo ou estilo do papel de parede inválido")

// Validar says whether the file may be applied: given in its clean form (no ".."), directly inside `pasta` (the folder of the wallpapers),
// with the name `papel-<8 hexadecimal>.jpg|png`, and the style one of the five. Compared without case, as Windows does.
func Validar(arquivo, estilo, pasta string) error {
	if _, _, ok := acoes.ValoresDoEstilo(estilo); !ok {
		return ErrArquivoInvalido
	}
	if arquivo == "" || pasta == "" || arquivo != filepath.Clean(arquivo) {
		return ErrArquivoInvalido
	}
	if !strings.EqualFold(filepath.Dir(arquivo), filepath.Clean(pasta)) {
		return ErrArquivoInvalido
	}
	if !acoes.NomeValidoDeArquivoDeImagem(filepath.Base(arquivo)) {
		return ErrArquivoInvalido
	}
	return nil
}

// Executar runs the command with the words after `papel-de-parede`: exactly `aplicar <arquivo> <estilo>`. `aplicar` is the call to Windows
// (a parameter so the rules can be tested). It returns the exit code.
func Executar(args []string, pasta string, aplicar func(arquivo, estilo string) error) int {
	if len(args) != 3 || args[0] != "aplicar" {
		return SaiArgumentos
	}
	if err := Validar(args[1], args[2], pasta); err != nil {
		return SaiArquivo
	}
	if err := aplicar(args[1], args[2]); err != nil {
		return SaiFalhou
	}
	return SaiOK
}
