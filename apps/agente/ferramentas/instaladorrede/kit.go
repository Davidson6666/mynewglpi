package instaladorrede

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
)

// arquivosDoKit is the closed list of what travels to the other machines: the agent and its silent installer. Nothing else in the
// folder (the code file "chave.txt", documents, anything a person left there) is ever copied.
var arquivosDoKit = []string{"agente.exe", "instalar.ps1"}

var somaNoRoteiro = regexp.MustCompile(`(?m)^\$SomaEsperada\s*=\s*'([0-9a-fA-F]{64})'`)

// Kit is a folder of the agent that was checked and can be sent.
type Kit struct {
	Pasta    string
	Arquivos []string
}

// ConferirKit checks the folder before anything leaves this computer: the agent.exe must be the one the installer script expects
// (same SHA-256), and the script must have the silent mode (otherwise a remote run would wait forever for a question).
func ConferirKit(pasta string) (Kit, error) {
	exe, err := os.ReadFile(filepath.Join(pasta, "agente.exe"))
	if err != nil {
		return Kit{}, fmt.Errorf("não achei o agente.exe em %s: %w", pasta, err)
	}
	roteiro, err := os.ReadFile(filepath.Join(pasta, "instalar.ps1"))
	if err != nil {
		return Kit{}, fmt.Errorf("não achei o instalar.ps1 em %s: %w", pasta, err)
	}
	m := somaNoRoteiro.FindSubmatch(roteiro)
	if m == nil {
		return Kit{}, errors.New("o instalar.ps1 não traz a soma de conferência do agente")
	}
	soma := sha256.Sum256(exe)
	if hex.EncodeToString(soma[:]) != string(lowerASCII(m[1])) {
		return Kit{}, errors.New("a soma de conferência do agente.exe não bate com a do instalar.ps1: não vou enviar este kit")
	}
	if !regexp.MustCompile(`(?i)\[switch\]\s*\$Silencioso`).Match(roteiro) {
		return Kit{}, errors.New("o instalar.ps1 deste kit não tem o modo silencioso: use o kit mais novo")
	}
	return Kit{Pasta: pasta, Arquivos: append([]string(nil), arquivosDoKit...)}, nil
}

func lowerASCII(b []byte) []byte {
	out := make([]byte, len(b))
	for i, c := range b {
		if c >= 'A' && c <= 'F' {
			c += 'a' - 'A'
		}
		out[i] = c
	}
	return out
}
