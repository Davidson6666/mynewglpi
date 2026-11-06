package regras

import (
	"sort"
	"strings"
	"testing"
)

// Rules of the offline queue (step 4, D6 of docs/etapa-5.md). The queue keeps inventories on disk, encrypted: it
// must not be able to talk to the network, run programs, read the machine or touch the token.

// A new import in the queue is a decision to be looked at, not a detail: the list is closed.
func TestAFilaSoImportaOQueSabeUsar(t *testing.T) {
	permitidos := map[string]bool{
		"crypto/aes": true, "crypto/cipher": true, "crypto/rand": true, "encoding/json": true, "errors": true,
		"fmt": true, "os": true, "time": true,
		"cybertec/agente-legado/internal/arquivo": true, "cybertec/agente-legado/internal/segredo": true,
	}
	achou := false
	for _, a := range codigoDeProducao(t) {
		if !strings.HasPrefix(a.caminho, "internal/fila/") {
			continue
		}
		achou = true
		for _, imp := range importacoes(a) {
			if !permitidos[imp] {
				t.Errorf("%s importa %q, que não está na lista da fila (sem rede, sem programa externo, sem leitura da máquina)", a.caminho, imp)
			}
		}
	}
	if !achou {
		t.Fatal("não achei o pacote da fila: o teste não está lendo o código certo")
	}
}

// Only the core uses the queue (and the program's entry point does not even need it).
func TestSoONucleoUsaAFila(t *testing.T) {
	var usam []string
	for _, a := range codigoDeProducao(t) {
		if strings.HasPrefix(a.caminho, "internal/fila/") {
			continue
		}
		for _, imp := range importacoes(a) {
			if imp == "cybertec/agente-legado/internal/fila" {
				usam = append(usam, a.caminho)
			}
		}
	}
	sort.Strings(usam)
	for _, caminho := range usam {
		if !strings.HasPrefix(caminho, "internal/nucleo/") {
			t.Errorf("%s importa a fila: só o núcleo pode", caminho)
		}
	}
	if len(usam) == 0 {
		t.Error("o núcleo deveria usar a fila")
	}
}

// The token has its own file (segredo.ArquivoToken). The queue code never names it, never reads the token file
// and never builds an authorization header.
func TestAFilaNuncaToca(t *testing.T) {
	proibidos := []string{"token", "Token", "Bearer", "authorization", "Authorization", "impressao", "ArquivoToken"}
	for _, a := range codigoDeProducao(t) {
		if !strings.HasPrefix(a.caminho, "internal/fila/") {
			continue
		}
		codigo := semComentarios(a)
		for _, p := range proibidos {
			if strings.Contains(codigo, p) {
				t.Errorf("%s menciona %q: a fila não guarda nem lê o token", a.caminho, p)
			}
		}
	}
}

// The queue and its key are written only through the atomic writer (a power cut never leaves half a file),
// and with owner-only permission (that is what the atomic writer does).
func TestAFilaSoGravaPeloEscritorAtomico(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		if !strings.HasPrefix(a.caminho, "internal/fila/") {
			continue
		}
		codigo := semComentarios(a)
		for _, p := range []string{"os.WriteFile", "os.Create", "os.OpenFile", "os.Rename"} {
			if strings.Contains(codigo, p) {
				t.Errorf("%s usa %s: gravar só com arquivo.EscreverAtomico", a.caminho, p)
			}
		}
		if !strings.Contains(codigo, "arquivo.EscreverAtomico") {
			t.Errorf("%s não grava pelo escritor atomico", a.caminho)
		}
	}
}
