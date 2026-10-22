// Package arquivo has the one file helper the agent needs.
package arquivo

import "os"

// EscreverAtomico writes to a temporary file in the same folder and renames it over the target,
// so a crash or a power cut never leaves half a file (a half-written token would lock the agent out).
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
