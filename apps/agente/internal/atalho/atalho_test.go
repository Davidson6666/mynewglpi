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
	c, err := Conteudo("https://chamados.exemplo.com.br", maquina, "")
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

func TestConteudoComIconeApontaParaOArquivoDoIcone(t *testing.T) {
	icone := `C:\Program Files\Cybertec\Agente\` + NomeDoIcone
	c, err := Conteudo("https://chamados.exemplo.com.br", maquina, icone)
	if err != nil {
		t.Fatal(err)
	}
	quer := "[InternetShortcut]\r\nURL=https://chamados.exemplo.com.br/meus-chamados/novo?maquina=" + maquina +
		"\r\nIconFile=" + icone + "\r\nIconIndex=0\r\n"
	if c != quer {
		t.Errorf("conteúdo: %q", c)
	}
}

func TestIconeQueNaoServeNaoVaiParaOAtalho(t *testing.T) {
	for _, ruim := range []string{
		"cybertec.ico", `\\servidor\pasta\cybertec.ico`, `C:\Programas\icone.png`, `C:\x\a.ico` + "\r\nURL=https://mal.exemplo",
		`C:\x\a"b.ico`, `C:\x\*.ico`, "C:\\x\\a\x00.ico", `C:\x\a.ico\..\b.ico` + "\n",
	} {
		if _, err := Conteudo("https://chamados.exemplo.com.br", maquina, ruim); err == nil {
			t.Errorf("%q devia ser recusado", ruim)
		}
	}
}

// The icon carried inside agente.exe is a real .ico: the header says "icon, N images", the 256 one is a PNG, the others bitmaps, and the sizes include the
// small one of the desktop (32) and the large one (256).
func TestIconeEmbutidoEUmIcoComBitmapsEPNGDe256(t *testing.T) {
	b := Icone
	if len(b) < 22 || b[0] != 0 || b[1] != 0 || b[2] != 1 || b[3] != 0 {
		t.Fatalf("cabeçalho de .ico inválido: % x", b[:min(len(b), 6)])
	}
	n := int(b[4]) | int(b[5])<<8
	if n < 4 {
		t.Fatalf("poucas imagens: %d", n)
	}
	tamanhos := map[int]bool{}
	for i := 0; i < n; i++ {
		e := 6 + 16*i
		larg := int(b[e])
		if larg == 0 {
			larg = 256
		}
		tamanhos[larg] = true
		tam := int(b[e+8]) | int(b[e+9])<<8 | int(b[e+10])<<16 | int(b[e+11])<<24
		off := int(b[e+12]) | int(b[e+13])<<8 | int(b[e+14])<<16 | int(b[e+15])<<24
		if off+tam > len(b) || tam < 40 {
			t.Fatalf("imagem %d fora do arquivo", i)
		}
		// 256 is a PNG; the small ones are the classic bitmap (header of 40 bytes, 32 bits, height twice the width), read by every program.
		if larg == 256 {
			if string(b[off+1:off+4]) != "PNG" {
				t.Fatalf("a imagem de 256 devia ser PNG")
			}
		} else if b[off] != 40 || int(b[e+6]) != 32 || int(b[off+8])|int(b[off+9])<<8 != 2*larg {
			t.Fatalf("a imagem de %d devia ser um bitmap de 32 bits com máscara", larg)
		}
	}
	if !tamanhos[32] || !tamanhos[256] {
		t.Errorf("tamanhos %v: faltam o de 32 e o de 256", tamanhos)
	}
}

func TestAtalhoDoComputadorLevaOLinkDoServidorOuSoAPaginaDeEntrada(t *testing.T) {
	icone := `C:\Program Files\Cybertec\Agente\` + NomeDoIcone
	link := "https://glpi.exemplo.com.br/pc#token=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde"
	c, err := ConteudoComLink(link, icone)
	if err != nil {
		t.Fatal(err)
	}
	quer := "[InternetShortcut]\r\nURL=" + link + "\r\nIconFile=" + icone + "\r\nIconIndex=0\r\n"
	if c != quer {
		t.Errorf("conteúdo: %q", c)
	}
	ehNosso, temLink := TemLink(c)
	if !ehNosso || !temLink {
		t.Errorf("devia reconhecer o atalho com link: %v %v", ehNosso, temLink)
	}
	// Until the service puts a link in it, the shortcut holds only the entry page: no secret.
	e, err := EnderecoDoPc("https://glpi.exemplo.com.br/")
	if err != nil || e != "https://glpi.exemplo.com.br/pc" {
		t.Fatalf("endereço de entrada: %q %v", e, err)
	}
	sem, _ := ConteudoComLink(e, "")
	if ehNosso, temLink := TemLink(sem); !ehNosso || temLink {
		t.Errorf("sem link: %v %v", ehNosso, temLink)
	}
	if strings.Contains(sem, "IconFile") {
		t.Error("sem ícone, sem a linha do ícone")
	}
	// The old shortcut (sign-in portal, with the machine id) is not the shortcut of the computer: the service must leave it alone.
	antigo, _ := Conteudo("https://glpi.exemplo.com.br", maquina, "")
	if ehNosso, _ := TemLink(antigo); ehNosso {
		t.Error("o atalho antigo com conta não é o atalho do computador")
	}
	// A file that is not a shortcut of ours is not touched.
	if ehNosso, _ := TemLink("MZ\x90\x00 isto é um programa"); ehNosso {
		t.Error("não é um atalho: não pode ser tratado como nosso")
	}
}

func TestAtalhoDoComputadorRecusaEnderecoEIconeQueNaoServem(t *testing.T) {
	for _, ruim := range []string{
		"", "http://glpi.exemplo.com.br/pc#token=x", "https://glpi.exemplo.com.br/outro#token=x", "https://glpi.exemplo.com.br/pc?a=1#token=x",
		"https://usuario:senha@chamados.exemplo.com.br/pc", "javascript:alert(1)", "https://glpi.exemplo.com.br/pc#token=x\r\nURL=https://mal.exemplo",
	} {
		if _, err := ConteudoComLink(ruim, ""); err == nil {
			t.Errorf("%q devia ser recusado", ruim)
		}
	}
	if _, err := ConteudoComLink("https://glpi.exemplo.com.br/pc", "cybertec.ico"); err == nil {
		t.Error("ícone sem caminho completo devia ser recusado")
	}
}
