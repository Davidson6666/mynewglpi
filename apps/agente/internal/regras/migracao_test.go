package regras

import (
	"strings"
	"testing"
)

// Server move (2026-11-18, David: "sim"). The agent moves from the Render address to the store's address by itself. These tests lock
// the shape of that move: the addresses are written in ONE file of the program (never read from a server, a file, the environment or the
// command line), the move happens only through the health check, and only the service start calls it.

func TestOsEnderecosDaMigracaoFicamSoEmUmArquivo(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		if a.caminho == "internal/config/migrar.go" {
			continue
		}
		fonte := semComentarios(a)
		for _, proibido := range []string{"onrender.com", "chamados.cybertecinformatica"} {
			if strings.Contains(fonte, proibido) {
				t.Errorf("%s tem o endereço %q: os endereços da migração ficam só em internal/config/migrar.go", a.caminho, proibido)
			}
		}
	}
}

func TestAMigracaoNaoLeDeForaDoPrograma(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		if a.caminho != "internal/config/migrar.go" {
			continue
		}
		fonte := semComentarios(a)
		for _, imp := range importacoes(a) {
			if imp == "os" || imp == "flag" || imp == "os/exec" {
				t.Errorf("migrar.go importa %q: o endereço novo não pode vir do ambiente, de argumento ou de programa", imp)
			}
		}
		for _, proibido := range []string{"Getenv", "InsecureSkipVerify", "os.Args", "Header.Get", "Location"} {
			if strings.Contains(fonte, proibido) {
				t.Errorf("migrar.go usa %q: nada que o servidor mande pode mudar o endereço, e o certificado é sempre conferido", proibido)
			}
		}
		if !strings.Contains(fonte, "ValidarServidor(ServidorNovo)") {
			t.Error("o endereço novo tem de passar pela validação (só https, sem caminho)")
		}
	}
}

func TestSoOInicioDoServicoChamaAMigracao(t *testing.T) {
	chamadas := 0
	for _, a := range codigoDeProducao(t) {
		if a.caminho == "internal/config/migrar.go" {
			continue
		}
		n := strings.Count(semComentarios(a), "config.MigrarServidor(")
		if n > 0 && a.caminho != "cmd/agente/main.go" {
			t.Errorf("%s chama a migração: só cmd/agente/main.go (montar, no início do serviço) pode chamar", a.caminho)
		}
		chamadas += n
	}
	if chamadas != 1 {
		t.Fatalf("a migração tem de ser chamada exatamente uma vez (em montar), foi %d", chamadas)
	}
}

func TestAMigracaoSoUsaASondaDaSaudeNaMontagem(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		if a.caminho != "cmd/agente/main.go" {
			continue
		}
		fonte := semComentarios(a)
		if !strings.Contains(fonte, "config.MigrarServidor(caminhos.Config, novoServidorSaudavel)") {
			t.Error("a migração tem de usar a sonda da saúde antes de trocar o endereço")
		}
		if !strings.Contains(fonte, "servidor.Novo(base, versao.Atual).Saude(ctx)") {
			t.Error("a sonda tem de usar o cliente restrito de internal/servidor (Saude): é ele que confere o certificado e recusa redirecionamento")
		}
	}
}
