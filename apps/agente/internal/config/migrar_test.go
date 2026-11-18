package config

import (
	"net/url"
	"path/filepath"
	"testing"
)

// Server move (2026-11-18): the agents installed with the production kit talk to the Render address. The system now lives behind
// chamados.cybertecinformatica.com.br. The agent moves itself, with the address written HERE (never sent by a server), and only
// when the new address answers its health check.

func gravar(t *testing.T, c Config) string {
	t.Helper()
	caminho := filepath.Join(t.TempDir(), "config.json")
	if err := Salvar(caminho, c); err != nil {
		t.Fatal(err)
	}
	return caminho
}

func TestMigrarServidorTrocaOEnderecoAntigoQuandoONovoResponde(t *testing.T) {
	caminho := gravar(t, Config{Servidor: ServidorAntigo, AtualizacaoAutomatica: true, AcoesRemotas: true})
	var perguntou string
	c, migrou, err := MigrarServidor(caminho, func(base *url.URL) bool {
		perguntou = base.String()
		return true
	})
	if err != nil || !migrou {
		t.Fatalf("migrou=%v err=%v", migrou, err)
	}
	if perguntou != ServidorNovo {
		t.Fatalf("a sonda deveria ir só ao endereço novo fixo, foi a %q", perguntou)
	}
	if c.Servidor != ServidorNovo || !c.AtualizacaoAutomatica || !c.AcoesRemotas {
		t.Fatalf("a configuração devolvida perdeu algo: %+v", c)
	}
	// And it is on the disk: a restart keeps the new address and the switches.
	lida, err := Carregar(caminho)
	if err != nil || lida.Servidor != ServidorNovo || !lida.AtualizacaoAutomatica || !lida.AcoesRemotas {
		t.Fatalf("no disco: %+v %v", lida, err)
	}
}

func TestMigrarServidorMantemOAntigoQuandoONovoNaoResponde(t *testing.T) {
	caminho := gravar(t, Config{Servidor: ServidorAntigo})
	c, migrou, err := MigrarServidor(caminho, func(*url.URL) bool { return false })
	if err != nil || migrou {
		t.Fatalf("migrou=%v err=%v", migrou, err)
	}
	if c.Servidor != ServidorAntigo {
		t.Fatalf("devolveu %q", c.Servidor)
	}
	if lida, _ := Carregar(caminho); lida.Servidor != ServidorAntigo {
		t.Fatalf("o arquivo mudou sem o novo responder: %q", lida.Servidor)
	}
}

func TestMigrarServidorNaoMexeEmOutroEndereco(t *testing.T) {
	// A customer with its own server (or the test VM) is never moved, and the probe is not even made.
	caminho := gravar(t, Config{Servidor: "https://outro.exemplo.com.br"})
	chamou := false
	c, migrou, err := MigrarServidor(caminho, func(*url.URL) bool { chamou = true; return true })
	if err != nil || migrou || chamou {
		t.Fatalf("migrou=%v chamou=%v err=%v", migrou, chamou, err)
	}
	if c.Servidor != "https://outro.exemplo.com.br" {
		t.Fatalf("devolveu %q", c.Servidor)
	}
}

func TestMigrarServidorJaNoNovoNaoFazNada(t *testing.T) {
	caminho := gravar(t, Config{Servidor: ServidorNovo})
	chamou := false
	_, migrou, err := MigrarServidor(caminho, func(*url.URL) bool { chamou = true; return true })
	if err != nil || migrou || chamou {
		t.Fatalf("migrou=%v chamou=%v err=%v", migrou, chamou, err)
	}
}

func TestMigrarServidorTrocaOPortalQuandoERaOAntigo(t *testing.T) {
	caminho := gravar(t, Config{Servidor: ServidorAntigo, Portal: ServidorAntigo})
	c, migrou, err := MigrarServidor(caminho, func(*url.URL) bool { return true })
	if err != nil || !migrou {
		t.Fatalf("migrou=%v err=%v", migrou, err)
	}
	if c.Portal != ServidorNovo {
		t.Fatalf("o atalho continuaria apontando para a Render: %q", c.Portal)
	}
	// A portal address that is something else stays as it is.
	outro := gravar(t, Config{Servidor: ServidorAntigo, Portal: "https://portal.exemplo.com.br"})
	c, _, _ = MigrarServidor(outro, func(*url.URL) bool { return true })
	if c.Portal != "https://portal.exemplo.com.br" {
		t.Fatalf("mexeu num portal que não era o antigo: %q", c.Portal)
	}
}

func TestMigrarServidorSemArquivoDevolveOErro(t *testing.T) {
	_, migrou, err := MigrarServidor(filepath.Join(t.TempDir(), "nao-existe.json"), func(*url.URL) bool { return true })
	if err == nil || migrou {
		t.Fatalf("migrou=%v err=%v", migrou, err)
	}
}

// The addresses are part of the program: a test pins them so that a typo in a refactor is caught before it ships.
func TestOsEnderecosDaMigracaoSaoValidos(t *testing.T) {
	for _, a := range []string{ServidorAntigo, ServidorNovo} {
		if _, err := ValidarServidor(a); err != nil {
			t.Errorf("%q: %v", a, err)
		}
	}
	if ServidorAntigo != "https://glpi-web-oy72.onrender.com" || ServidorNovo != "https://chamados.cybertecinformatica.com.br" {
		t.Fatalf("endereços mudaram: %q → %q", ServidorAntigo, ServidorNovo)
	}
}
