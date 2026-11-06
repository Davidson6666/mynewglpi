package atualizacao

import (
	"crypto/ed25519"
	"encoding/base64"
	"strings"
)

// chavesBase64 are the PUBLIC keys of the release signature (32 bytes each, base64), inside the program. They are put here by
// the David when the production keys are made (`pnpm agente:chaves`, docs/etapa-5.md "Passo 6"); two of them, so that the key can
// be changed without losing the machines (a release signed by the new key is accepted by a program that already trusts it).
// Empty means that no version is ever taken (fail closed): a build without keys cannot update itself.
var chavesBase64 = []string{
	// Production keys made by the David on 2026-11-05; the private halves are kept outside the repository, with copies.
	"m9kiWdI4BHU1zxhY/wXIYD0DV+Pn80bl05oyG4yawUE=", // principal
	"8tlhXQAFvikdttHdlduJ+t8KO+uBJ5wF8qIXLNnwqJA=", // reserva
}

// chavesDeTeste is set ONLY by the build of the test kit for the virtual machine (go build -ldflags "-X
// cybertec/agente-legado/internal/atualizacao.chavesDeTeste=<chave>"), so the self-update can be tried with a key that is made for the
// test and thrown away. The release build never sets it (a rules test reads the build script), and a program that has it says so
// in `agente versao`.
var chavesDeTeste string

// ComChavesDeTeste says whether this build trusts a test key.
func ComChavesDeTeste() bool { return chavesDeTeste != "" }

// ChavesEmbutidas returns the keys of this build. A malformed entry is skipped (it can never make a bad signature pass).
func ChavesEmbutidas() []ed25519.PublicKey {
	lista := append([]string{}, chavesBase64...)
	if chavesDeTeste != "" {
		lista = append(lista, strings.Split(chavesDeTeste, ",")...)
	}
	var r []ed25519.PublicKey
	for _, c := range lista {
		b, err := base64.StdEncoding.DecodeString(strings.TrimSpace(c))
		if err == nil && len(b) == ed25519.PublicKeySize {
			r = append(r, ed25519.PublicKey(b))
		}
	}
	return r
}
