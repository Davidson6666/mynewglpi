package acoes

import (
	"os"
	"path/filepath"
	"time"
)

// LimparPasta removes, inside `raiz`, the regular files last changed before `antesDe`, and then the subfolders left empty. It
// never follows a link or a junction (anything that is not a plain file or a plain folder is left alone), never opens a file,
// never goes above `raiz` and never removes `raiz` itself. A file that cannot be removed (in use) is skipped. It returns how many
// files were removed and how many bytes they had.
func LimparPasta(raiz string, antesDe time.Time) (arquivos, bytes int64) {
	info, err := os.Lstat(raiz)
	if err != nil || !info.IsDir() {
		return 0, 0
	}
	limparDentro(raiz, antesDe, &arquivos, &bytes, 0)
	return arquivos, bytes
}

// profundidadeMaxima bounds the walk: a temporary folder deeper than this is not a normal one.
const profundidadeMaxima = 32

func limparDentro(pasta string, antesDe time.Time, arquivos, bytes *int64, nivel int) bool {
	if nivel > profundidadeMaxima {
		return false
	}
	entradas, err := os.ReadDir(pasta)
	if err != nil {
		return false
	}
	vazia := true
	for _, e := range entradas {
		caminho := filepath.Join(pasta, e.Name())
		info, err := os.Lstat(caminho)
		if err != nil {
			vazia = false
			continue
		}
		modo := info.Mode()
		switch {
		case modo.IsRegular():
			if info.ModTime().Before(antesDe) && os.Remove(caminho) == nil {
				*arquivos++
				*bytes += info.Size()
				continue
			}
			vazia = false
		case modo.IsDir() && modo&(os.ModeSymlink|os.ModeIrregular) == 0:
			if limparDentro(caminho, antesDe, arquivos, bytes, nivel+1) && info.ModTime().Before(antesDe) && os.Remove(caminho) == nil {
				continue
			}
			vazia = false
		default:
			// A link, a junction or anything else: left as it is.
			vazia = false
		}
	}
	return vazia
}
