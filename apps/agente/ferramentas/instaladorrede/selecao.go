package instaladorrede

import (
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// ParseSelecao reads what the technician typed to pick machines from the numbered list (1 to total): "todas", "3", "1,3,5-8".
// It returns the zero-based positions, sorted and without repeats.
func ParseSelecao(texto string, total int) ([]int, error) {
	t := strings.ToLower(strings.TrimSpace(texto))
	if total < 1 {
		return nil, errors.New("não há máquinas na lista")
	}
	if t == "" {
		return nil, errors.New("digite os números das máquinas, ou \"todas\"")
	}
	if t == "todas" {
		r := make([]int, total)
		for i := range r {
			r[i] = i
		}
		return r, nil
	}
	escolhidas := map[int]bool{}
	for _, parte := range strings.Split(t, ",") {
		parte = strings.TrimSpace(parte)
		ini, fim, ok := strings.Cut(parte, "-")
		a, errA := strconv.Atoi(strings.TrimSpace(ini))
		if errA != nil {
			return nil, fmt.Errorf("%q não é um número da lista", parte)
		}
		b := a
		if ok {
			var errB error
			if b, errB = strconv.Atoi(strings.TrimSpace(fim)); errB != nil {
				return nil, fmt.Errorf("%q não é um intervalo válido", parte)
			}
		}
		if a < 1 || b > total || b < a {
			return nil, fmt.Errorf("%q fora da lista (de 1 a %d)", parte, total)
		}
		for n := a; n <= b; n++ {
			escolhidas[n-1] = true
		}
	}
	r := make([]int, 0, len(escolhidas))
	for n := range escolhidas {
		r = append(r, n)
	}
	sort.Ints(r)
	return r, nil
}

// Same alphabet as the server (no 0, O, 1, I, L): 16 characters after IMPL.
var formatoCodigo = regexp.MustCompile(`^IMPL[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{16}$`)

// CodigoParece tells whether the text looks like a deployment code (the server decides whether it is valid).
func CodigoParece(texto string) bool {
	limpo := strings.ToUpper(strings.NewReplacer("-", "", " ", "").Replace(strings.TrimSpace(texto)))
	return formatoCodigo.MatchString(limpo)
}
