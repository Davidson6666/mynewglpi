// Package atualizacao is the part of the agent's self-update that has no operating system in it (stage 5, step 6; docs/etapa-5.md,
// D7): the signed manifest, the checks that decide whether an offered version is taken, and the files that carry the decision from
// the agent (low privilege) to the updater (administrator). The updater repeats every check on its own; nothing here is trusted
// because "the agent already checked".
package atualizacao

import (
	"regexp"
	"strconv"
)

// Versao is X.Y.Z, numbers only (no pre-release or build text).
type Versao [3]int

var formatoVersao = regexp.MustCompile(`^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$`)

// ParseVersao reads a version; ok is false for anything that is not exactly X.Y.Z.
func ParseVersao(s string) (Versao, bool) {
	m := formatoVersao.FindStringSubmatch(s)
	if m == nil {
		return Versao{}, false
	}
	var v Versao
	for i := 0; i < 3; i++ {
		n, err := strconv.Atoi(m[i+1])
		if err != nil {
			return Versao{}, false
		}
		v[i] = n
	}
	return v, true
}

// Comparar returns -1, 0 or 1.
func (a Versao) Comparar(b Versao) int {
	for i := 0; i < 3; i++ {
		switch {
		case a[i] < b[i]:
			return -1
		case a[i] > b[i]:
			return 1
		}
	}
	return 0
}
