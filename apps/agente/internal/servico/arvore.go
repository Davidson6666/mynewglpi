package servico

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// ResultadoArvore says what happened to the program folder (A13 of docs/go-live.md).
type ResultadoArvore struct {
	// Apagada: the whole folder is gone now.
	Apagada bool
	// Agendados are the paths (files first, then folders from the deepest to the root) that could not be deleted now,
	// typically because the running program is the one doing the removal, and were marked for deletion at the next
	// restart of Windows.
	Agendados []string
	// Falhas are the paths that could neither be deleted nor scheduled.
	Falhas []string
}

// ApagarArvore deletes everything under `pasta` and then `pasta` itself. What cannot be deleted right now (a file in use:
// the running agente.exe cannot delete itself) is passed to `agendar`, which marks it for deletion at the next restart.
// The order matters for that restart: Windows runs the marks in the order they were made, and a folder can only go when
// it is empty, so the files come first, then the folders from the deepest up to `pasta`.
//
// Safety: it refuses an empty path, a drive root and any folder that does not end in Cybertec\Agente (the removal must
// never be pointed at something else by a bug or a wrong environment), it never follows a link out of the folder (a link
// is removed as a link) and it never touches anything outside `pasta`.
func ApagarArvore(pasta string, apagar func(string) error, agendar func(string) error) (ResultadoArvore, error) {
	var r ResultadoArvore
	if err := validarPastaDoPrograma(pasta); err != nil {
		return r, err
	}
	pasta = filepath.Clean(pasta)
	info, err := os.Lstat(pasta)
	if errors.Is(err, fs.ErrNotExist) {
		r.Apagada = true
		return r, nil
	}
	if err != nil {
		return r, err
	}
	if !info.IsDir() {
		return r, fmt.Errorf("%s não é uma pasta", pasta)
	}

	var arquivos, pastas []string
	err = filepath.WalkDir(pasta, func(p string, d fs.DirEntry, erro error) error {
		if erro != nil {
			// A folder that cannot even be read: try to remove it as it is, the rest goes on.
			if d != nil && d.IsDir() {
				pastas = append(pastas, p)
			}
			return nil
		}
		if d.IsDir() && d.Type()&fs.ModeSymlink == 0 {
			pastas = append(pastas, p)
			return nil
		}
		arquivos = append(arquivos, p) // files and links (a link is removed as a link, never followed)
		return nil
	})
	if err != nil {
		return r, err
	}
	// Deepest folders first, the root last.
	sort.Slice(pastas, func(i, j int) bool {
		di, dj := strings.Count(pastas[i], string(filepath.Separator)), strings.Count(pastas[j], string(filepath.Separator))
		if di != dj {
			return di > dj
		}
		return pastas[i] < pastas[j]
	})

	var restantes []string
	for _, a := range arquivos {
		if err := apagar(a); err != nil && !errors.Is(err, fs.ErrNotExist) {
			restantes = append(restantes, a)
		}
	}
	for _, d := range pastas {
		if err := apagar(d); err != nil && !errors.Is(err, fs.ErrNotExist) {
			restantes = append(restantes, d)
		}
	}
	if len(restantes) == 0 {
		r.Apagada = true
		return r, nil
	}
	for _, p := range restantes {
		if err := agendar(p); err != nil {
			r.Falhas = append(r.Falhas, p)
		} else {
			r.Agendados = append(r.Agendados, p)
		}
	}
	return r, nil
}

// RemoverPaiSeVazio removes the parent folder of the agent's folder (the "Cybertec" folder) when it is called exactly
// "Cybertec" and is empty: nothing else is ever touched, and a folder with anything else in it is left alone (os.Remove
// refuses a folder that is not empty). When the agent's own folder is only marked for the restart, the parent is marked
// too, after it (Windows can only delete it then, if nothing else is in it; otherwise the mark does nothing).
func RemoverPaiSeVazio(pasta string, agendar func(string) error, aindaCheia bool) (removido, agendado bool) {
	pai := filepath.Dir(filepath.Clean(pasta))
	if !strings.EqualFold(filepath.Base(pai), "Cybertec") || filepath.Dir(pai) == pai {
		return false, false
	}
	if aindaCheia {
		return false, agendar != nil && agendar(pai) == nil
	}
	return os.Remove(pai) == nil, false
}

// validarPastaDoPrograma is the guard against pointing the removal at the wrong folder.
func validarPastaDoPrograma(pasta string) error {
	limpa := filepath.Clean(pasta)
	if pasta == "" || limpa == "." || limpa == string(filepath.Separator) || filepath.Dir(limpa) == limpa {
		return errors.New("pasta do programa inválida")
	}
	partes := strings.Split(limpa, string(filepath.Separator))
	n := len(partes)
	if n < 3 || !strings.EqualFold(partes[n-1], "Agente") || !strings.EqualFold(partes[n-2], "Cybertec") {
		return fmt.Errorf("recusei apagar %q: não é a pasta do agente (…\\Cybertec\\Agente)", pasta)
	}
	return nil
}

// ApagarPastaDoProgramaDeVerdade removes the program folder with the real file system: what is in use is marked for
// the next restart through `agendar`.
func ApagarPastaDoProgramaDeVerdade(pasta string, agendar func(string) error) (ResultadoArvore, error) {
	// os.Remove on Windows already deletes a read-only file (tested), so only what is really in use is left over.
	return ApagarArvore(pasta, os.Remove, agendar)
}
