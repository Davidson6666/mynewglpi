package atalho

import (
	"strings"
	"testing"
)

const maquina = "1c337c5b-789d-4b2f-8bfe-784851aba397"

func TestEnderecoAbreOFormularioDeChamadoComAMaquina(t *testing.T) {
	for portal, quer := range map[string]string{
		"https://chamados.exemplo.com.br":     "https://chamados.exemplo.com.br/meus-chamados/novo?maquina=" + maquina,
		"https://chamados.exemplo.com.br/":    "https://chamados.exemplo.com.br/meus-chamados/novo?maquina=" + maquina,
		"https://192.168.1.98:8443":           "https://192.168.1.98:8443/meus-chamados/novo?maquina=" + maquina,
		"http://localhost:5173":               "http://localhost:5173/meus-chamados/novo?maquina=" + maquina,
		"  https://chamados.exemplo.com.br  ": "https://chamados.exemplo.com.br/meus-chamados/novo?maquina=" + maquina,
	} {
		got, err := Endereco(portal, maquina)
		if err != nil || got != quer {
			t.Errorf("%q: %q %v", portal, got, err)
		}
	}
}

func TestPortalQueNaoServeNaoVaiParaOAtalho(t *testing.T) {
	for _, ruim := range []string{
		"", "chamados.exemplo.com.br", "http://chamados.exemplo.com.br", "ftp://x", "javascript:alert(1)", "file:///C:/x",
		"https://usuario:senha@chamados.exemplo.com.br", "https://chamados.exemplo.com.br/outro", "https://chamados.exemplo.com.br/?a=1",
		"https://chamados.exemplo.com.br/#x", "https://", "//chamados.exemplo.com.br", "http://localhost.evil.com",
		"https://chamados.exemplo.com.br\r\nURL=https://mal.exemplo",
	} {
		if _, err := Endereco(ruim, maquina); err == nil {
			t.Errorf("%q devia ser recusado", ruim)
		}
	}
}

func TestMaquinaQueNaoEUmCodigoNaoVaiParaOAtalho(t *testing.T) {
	for _, ruim := range []string{"", "x", maquina + "&x=1", maquina + "\r\nURL=https://mal", "../" + maquina, strings.ToUpper(maquina), "1c337c5b-789d-4b2f-8bfe-784851aba39"} {
		if _, err := Endereco("https://chamados.exemplo.com.br", ruim); err == nil {
			t.Errorf("%q devia ser recusado", ruim)
		}
	}
}

func TestConteudoEhUmAtalhoDeInternetSemMaisNada(t *testing.T) {
	c, err := Conteudo("https://chamados.exemplo.com.br", maquina)
	if err != nil {
		t.Fatal(err)
	}
	quer := "[InternetShortcut]\r\nURL=https://chamados.exemplo.com.br/meus-chamados/novo?maquina=" + maquina + "\r\nIconIndex=0\r\n"
	if c != quer {
		t.Errorf("conteúdo: %q", c)
	}
	if strings.Count(c, "URL=") != 1 {
		t.Error("o atalho só pode ter uma linha de endereço")
	}
}
