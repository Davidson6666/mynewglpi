package arquivo

import "os"

// EscreverAtomico writes to a temporary file in the same folder and renames it over the target,
// so a reader never sees half a file. It needs permission to create files in the folder.
func EscreverAtomico(caminho string, dados []byte) error {
	tmp := caminho + ".tmp"
	if err := os.WriteFile(tmp, dados, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, caminho); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

// RegravarNoLugar rewrites a file that already exists, in place: it needs permission over THAT FILE only, none over its folder
// (the service has that on the shortcut and nothing else on the public desktop). The new text goes over the old one and the file is then
// cut to its size, so it is never empty in between; a reader can only see a mix of the two for an instant, which for a one-line
// shortcut means a link that does not open and is asked for again.
func RegravarNoLugar(caminho string, dados []byte) error {
	f, err := os.OpenFile(caminho, os.O_WRONLY, 0)
	if err != nil {
		return err
	}
	if _, err := f.WriteAt(dados, 0); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Truncate(int64(len(dados))); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}
