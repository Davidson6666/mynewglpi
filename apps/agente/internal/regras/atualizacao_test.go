package regras

import (
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The privileged half of the self-update (the updater) is small on purpose and cannot talk to the network, to the server client
// or to the rest of the agent: it reads a staged offer, checks it, swaps the program. Anything it imports is a risk that runs
// as an administrator.
func TestOAtualizadorSoImportaOQueSabeUsar(t *testing.T) {
	permitidos := map[string]bool{
		"cybertec/agente/internal/atualizacao": true,
		"crypto/ed25519":                       true,
		"os":                                   true,
		"path/filepath":                        true,
		"time":                                 true,
	}
	achou := false
	for _, a := range codigoDeProducao(t) {
		if !strings.HasPrefix(a.caminho, "internal/atualizador/") {
			continue
		}
		achou = true
		for _, imp := range importacoes(a) {
			if !permitidos[imp] {
				t.Errorf("%s importa %q: o atualizador roda como administrador e só usa o que está na lista", a.caminho, imp)
			}
		}
	}
	if !achou {
		t.Fatal("não achei o pacote do atualizador")
	}
}

// The verification code has no operating system and no network in it: it is the part that every other piece trusts.
func TestAVerificacaoDaAtualizacaoNaoTemSistemaNemRede(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		if !strings.HasPrefix(a.caminho, "internal/atualizacao/") {
			continue
		}
		for _, imp := range importacoes(a) {
			if strings.HasPrefix(imp, "net") || strings.HasPrefix(imp, "golang.org/") || imp == "os/exec" || imp == "syscall" {
				t.Errorf("%s importa %q", a.caminho, imp)
			}
			if strings.HasPrefix(imp, "cybertec/") && imp != "cybertec/agente/internal/arquivo" {
				t.Errorf("%s importa %q: a verificação não depende do resto do agente", a.caminho, imp)
			}
		}
	}
}

// Only the agent's core and the service asks for, downloads or reports a version; the chaves (public keys) live in ONE file.
func TestAsChavesDeAssinaturaVivemEmUmArquivoSo(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		if a.caminho == "internal/atualizacao/chaves.go" {
			continue
		}
		if strings.Contains(semComentarios(a), "chavesBase64") {
			t.Errorf("%s mexe na lista de chaves: ela só existe em internal/atualizacao/chaves.go", a.caminho)
		}
	}
}

// The agent never writes where the program is: the swap is the updater's alone.
func TestSoOAtualizadorTrocaOProgramaInstalado(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		if a.caminho == "internal/atualizador/atualizador.go" || strings.HasPrefix(a.caminho, "internal/servico/") || a.caminho == "cmd/agente/instalacao_windows.go" {
			continue
		}
		c := semComentarios(a)
		if strings.Contains(c, "agente.exe") && (strings.Contains(c, "os.Rename") || strings.Contains(c, "os.Remove")) {
			t.Errorf("%s mexe no agente.exe: só o instalador/desinstalador e o atualizador podem", a.caminho)
		}
	}
}

// A key of the test kit must never reach a release: the release build script does not set it, and nothing but the kit script does.
func TestChaveDeTesteSoEntraPeloKitDaVM(t *testing.T) {
	raizDoRepositorio := filepath.Join(raiz, "..", "..")
	var achouNoKit bool
	err := filepath.WalkDir(raizDoRepositorio, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			switch d.Name() {
			case "node_modules", ".git", "dist":
				return fs.SkipDir
			}
			return nil
		}
		ext := strings.ToLower(filepath.Ext(p))
		if ext != ".mjs" && ext != ".ps1" && ext != ".json" && ext != ".sh" && ext != ".yml" && ext != ".yaml" {
			return nil
		}
		b, rerr := os.ReadFile(p)
		if rerr != nil || !strings.Contains(string(b), "chavesDeTeste") {
			return nil
		}
		rel, _ := filepath.Rel(raizDoRepositorio, p)
		if filepath.ToSlash(rel) == "apps/agente/teste-vm/montar-kit.ps1" {
			achouNoKit = true
			return nil
		}
		t.Errorf("%s usa chavesDeTeste: só o script do kit da VM pode", filepath.ToSlash(rel))
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if !achouNoKit {
		t.Log("o kit da VM ainda não usa chavesDeTeste")
	}
}
