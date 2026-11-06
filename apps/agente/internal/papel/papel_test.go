package papel

import (
	"errors"
	"path/filepath"
	"testing"
)

// The command that runs INSIDE the session of the user (2026-11-06): `agente.exe papel-de-parede aplicar <arquivo> <estilo>`. Anyone can
// run it by hand, so it only accepts what the executor would give it: a file with the exact name this system makes, inside the folder of the
// wallpapers, and one of the five styles. It changes the wallpaper of whoever runs it, and nothing else.

var pasta = filepath.Join(`C:\ProgramData`, "Cybertec", "Papel")

func arquivoBom() string { return filepath.Join(pasta, "papel-0123abcd.jpg") }

func TestValidarAceitaOArquivoDaPastaComONomeCertoEOEstiloDaLista(t *testing.T) {
	for _, nome := range []string{"papel-0123abcd.jpg", "papel-ffffffff.png", "papel-00000000.jpg"} {
		for _, estilo := range []string{"preencher", "ajustar", "esticar", "lado_a_lado", "centralizar"} {
			if err := Validar(filepath.Join(pasta, nome), estilo, pasta); err != nil {
				t.Errorf("%s %s foi recusado: %v", nome, estilo, err)
			}
		}
	}
}

func TestValidarRecusaOQueNaoEDaPastaOuNaoTemONomeQueOSistemaFaz(t *testing.T) {
	ruins := map[string]string{
		"outra pasta":          filepath.Join(`C:\Users\maria\Pictures`, "papel-0123abcd.jpg"),
		"subpasta":             filepath.Join(pasta, "sub", "papel-0123abcd.jpg"),
		"pasta acima":          filepath.Join(pasta, "..", "papel-0123abcd.jpg"),
		"com ..":               pasta + `\..\Papel\papel-0123abcd.jpg`,
		"nome fora do padrão":  filepath.Join(pasta, "praia.jpg"),
		"extensão fora":        filepath.Join(pasta, "papel-0123abcd.gif"),
		"soma maiúscula":       filepath.Join(pasta, "papel-0123ABCD.jpg"),
		"soma curta":           filepath.Join(pasta, "papel-0123abc.jpg"),
		"nome com espaço":      filepath.Join(pasta, "papel-0123abcd.jpg "),
		"vazio":                "",
		"só a pasta":           pasta,
		"caminho de rede":      `\\servidor\compartilhado\papel-0123abcd.jpg`,
		"fluxo alternativo":    filepath.Join(pasta, "papel-0123abcd.jpg:segredo"),
		"outra pasta parecida": `C:\ProgramData\Cybertec\Papel2\papel-0123abcd.jpg`,
		"prefixo da pasta":     `C:\ProgramData\Cybertec\PapelX\papel-0123abcd.jpg`,
	}
	for nome, arquivo := range ruins {
		if err := Validar(arquivo, "preencher", pasta); err == nil {
			t.Errorf("%s: %q devia ser recusado", nome, arquivo)
		}
	}
	for _, estilo := range []string{"", "girar", "Preencher", "10", "preencher;calc"} {
		if err := Validar(arquivoBom(), estilo, pasta); err == nil {
			t.Errorf("o estilo %q devia ser recusado", estilo)
		}
	}
}

func TestExecutarSaiComUmCodigoPorMotivo(t *testing.T) {
	chamou := 0
	ok := func(arquivo, estilo string) error {
		chamou++
		if arquivo != arquivoBom() || estilo != "ajustar" {
			t.Errorf("aplicou %q %q", arquivo, estilo)
		}
		return nil
	}
	if got := Executar([]string{"aplicar", arquivoBom(), "ajustar"}, pasta, ok); got != SaiOK || chamou != 1 {
		t.Errorf("certo: saída %d, chamou %d", got, chamou)
	}
	chamou = 0
	nunca := func(string, string) error { chamou++; return nil }
	for nome, args := range map[string][]string{
		"sem argumentos":     nil,
		"só o verbo":         {"aplicar"},
		"argumento a mais":   {"aplicar", arquivoBom(), "ajustar", "extra"},
		"outro verbo":        {"remover", arquivoBom(), "ajustar"},
		"verbo em maiúscula": {"APLICAR", arquivoBom(), "ajustar"},
	} {
		if got := Executar(args, pasta, nunca); got != SaiArgumentos {
			t.Errorf("%s: saída %d, esperava %d", nome, got, SaiArgumentos)
		}
	}
	for nome, args := range map[string][]string{
		"arquivo fora da pasta": {"aplicar", `C:\Windows\System32\config\SAM`, "ajustar"},
		"estilo fora da lista":  {"aplicar", arquivoBom(), "girar"},
	} {
		if got := Executar(args, pasta, nunca); got != SaiArquivo {
			t.Errorf("%s: saída %d, esperava %d", nome, got, SaiArquivo)
		}
	}
	if chamou != 0 {
		t.Errorf("o Windows foi chamado %d vezes com argumento ruim", chamou)
	}
	falha := func(string, string) error { return errors.New("SystemParametersInfo falhou") }
	if got := Executar([]string{"aplicar", arquivoBom(), "ajustar"}, pasta, falha); got != SaiFalhou {
		t.Errorf("falha do Windows: saída %d, esperava %d", got, SaiFalhou)
	}
}

func TestOsCodigosDeSaidaSaoDistintos(t *testing.T) {
	vistos := map[int]bool{}
	for _, c := range []int{SaiOK, SaiArgumentos, SaiArquivo, SaiFalhou} {
		if vistos[c] {
			t.Errorf("o código %d se repete", c)
		}
		vistos[c] = true
	}
	if SaiOK != 0 {
		t.Error("0 tem que ser sucesso")
	}
}
