package acoes

import (
	"errors"
	"strings"
	"testing"
)

// The wallpaper actions (David, 2026-11-06; docs/superpowers/specs/2026-11-06-papel-de-parede-design.md): the pure rules.

const shaBom = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

func pedidoDoPapel() Pedido {
	return Pedido{ID: idBom, Acao: PapelDeParedeAplicar, Estilo: "preencher", ImagemSHA256: shaBom, ImagemTamanho: 123456}
}

func TestAsAcoesDoPapelEstaoNoCatalogo(t *testing.T) {
	for _, a := range []string{PapelDeParedeAplicar, PapelDeParedeLer} {
		if !NoCatalogo(a) {
			t.Errorf("%s não está no catálogo", a)
		}
	}
	if PapelDeParedeAplicar != "papel_de_parede_aplicar" || PapelDeParedeLer != "papel_de_parede_ler" {
		t.Error("os códigos têm que ser os mesmos do servidor (packages/shared/src/acoes-remotas.ts)")
	}
}

func TestOsCincoEstilosTemOsValoresDoWindows(t *testing.T) {
	quer := map[string][2]string{
		"preencher": {"10", "0"}, "ajustar": {"6", "0"}, "esticar": {"2", "0"}, "lado_a_lado": {"0", "1"}, "centralizar": {"0", "0"},
	}
	if len(Estilos) != len(quer) {
		t.Fatalf("a lista tem %d estilos, esperava %d", len(Estilos), len(quer))
	}
	for estilo, v := range quer {
		style, tile, ok := ValoresDoEstilo(estilo)
		if !ok || style != v[0] || tile != v[1] {
			t.Errorf("%s: %q %q %v", estilo, style, tile, ok)
		}
	}
	for _, ruim := range []string{"", "girar", "Preencher", "preencher ", "10"} {
		if _, _, ok := ValoresDoEstilo(ruim); ok {
			t.Errorf("%q devia ser recusado", ruim)
		}
	}
}

func TestFormatoDaImagemSoAceitaJpegEPngDeVerdade(t *testing.T) {
	jpeg := append([]byte{0xFF, 0xD8, 0xFF, 0xE0}, []byte("resto")...)
	png := append([]byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}, []byte("resto")...)
	if ext, ok := FormatoDaImagem(jpeg); !ok || ext != "jpg" {
		t.Errorf("jpeg: %q %v", ext, ok)
	}
	if ext, ok := FormatoDaImagem(png); !ok || ext != "png" {
		t.Errorf("png: %q %v", ext, ok)
	}
	for nome, ruim := range map[string][]byte{
		"vazio": nil, "texto": []byte("isto nao e imagem"), "gif": []byte("GIF89a....."), "bmp": []byte("BM......"),
		"jpeg curto": {0xFF, 0xD8}, "png curto": {0x89, 'P', 'N', 'G'}, "exe": []byte("MZ\x90\x00"),
	} {
		if ext, ok := FormatoDaImagem(ruim); ok {
			t.Errorf("%s foi aceito como %q", nome, ext)
		}
	}
}

func TestONomeDoArquivoDaImagemSaiDaSomaEDaExtensao(t *testing.T) {
	if got := NomeDoArquivoDeImagem(shaBom, "png"); got != "papel-01234567.png" {
		t.Errorf("nome: %q", got)
	}
	if got := NomeDoArquivoDeImagem(shaBom, "jpg"); got != "papel-01234567.jpg" {
		t.Errorf("nome: %q", got)
	}
}

func TestValidarOPedidoDeAplicar(t *testing.T) {
	if _, err := Validar(pedidoDoPapel()); err != nil {
		t.Fatalf("o pedido certo foi recusado: %v", err)
	}
	ruins := map[string]func(p *Pedido){
		"sem estilo":         func(p *Pedido) { p.Estilo = "" },
		"estilo fora":        func(p *Pedido) { p.Estilo = "girar" },
		"soma curta":         func(p *Pedido) { p.ImagemSHA256 = shaBom[:63] },
		"soma maiúscula":     func(p *Pedido) { p.ImagemSHA256 = strings.ToUpper(shaBom) },
		"soma com texto":     func(p *Pedido) { p.ImagemSHA256 = strings.Repeat("g", 64) },
		"tamanho zero":       func(p *Pedido) { p.ImagemTamanho = 0 },
		"tamanho negativo":   func(p *Pedido) { p.ImagemTamanho = -1 },
		"tamanho demais":     func(p *Pedido) { p.ImagemTamanho = PapelTamanhoMaximo + 1 },
		"com alvo":           func(p *Pedido) { p.Alvo = "Spooler" },
		"com nome novo":      func(p *Pedido) { p.NomeNovo = "PC-1" },
		"com prazo de aviso": func(p *Pedido) { p.Prazo = 300 },
	}
	for nome, muda := range ruins {
		p := pedidoDoPapel()
		muda(&p)
		if _, err := Validar(p); err == nil {
			t.Errorf("%s devia ser recusado", nome)
		}
	}
	// The limits themselves are accepted.
	p := pedidoDoPapel()
	p.ImagemTamanho = PapelTamanhoMaximo
	if _, err := Validar(p); err != nil {
		t.Errorf("o tamanho máximo devia passar: %v", err)
	}
}

func TestOsCamposDoPapelSoValemParaOPapel(t *testing.T) {
	for _, acao := range []string{RedeDNS, Reiniciar, PapelDeParedeLer, GerarNfo} {
		for nome, p := range map[string]Pedido{
			"estilo":  {ID: idBom, Acao: acao, Estilo: "preencher"},
			"soma":    {ID: idBom, Acao: acao, ImagemSHA256: shaBom},
			"tamanho": {ID: idBom, Acao: acao, ImagemTamanho: 10},
		} {
			if _, err := Validar(p); err == nil {
				t.Errorf("%s com %s devia ser recusado", acao, nome)
			}
		}
	}
	if _, err := Validar(Pedido{ID: idBom, Acao: PapelDeParedeLer}); err != nil {
		t.Errorf("ler sem parâmetro devia passar: %v", err)
	}
}

func TestOExecutorRecebeOPapelEm6PalavrasFixas(t *testing.T) {
	p := pedidoDoPapel()
	args := Argumentos(p)
	if len(args) != 6 || args[0] != idBom || args[1] != PapelDeParedeAplicar || args[2] != "0" || args[3] != "preencher" || args[4] != shaBom || args[5] != "123456" {
		t.Fatalf("argumentos: %v", args)
	}
	q, err := DeArgumentos(args)
	if err != nil || q != p {
		t.Fatalf("ida e volta: %+v %v", q, err)
	}
	ler := Pedido{ID: idBom, Acao: PapelDeParedeLer}
	if got := Argumentos(ler); len(got) != 3 {
		t.Errorf("ler leva três palavras: %v", got)
	}
	if q, err := DeArgumentos(Argumentos(ler)); err != nil || q != ler {
		t.Errorf("ler ida e volta: %+v %v", q, err)
	}
	for nome, ruim := range map[string][]string{
		"cinco palavras":     {idBom, PapelDeParedeAplicar, "0", "preencher", shaBom},
		"sete palavras":      {idBom, PapelDeParedeAplicar, "0", "preencher", shaBom, "10", "extra"},
		"tamanho não número": {idBom, PapelDeParedeAplicar, "0", "preencher", shaBom, "dez"},
		"estilo fora":        {idBom, PapelDeParedeAplicar, "0", "girar", shaBom, "10"},
		"caminho no lugar":   {idBom, PapelDeParedeAplicar, "0", "preencher", `C:\x\y.jpg`, "10"},
		"ler com parâmetros": {idBom, PapelDeParedeLer, "0", "preencher", shaBom, "10"},
		"agora no papel":     {idBom, PapelDeParedeAplicar, PalavraAgora, "preencher", shaBom, "10"},
		"prazo no papel":     {idBom, PapelDeParedeAplicar, "300", "preencher", shaBom, "10"},
	} {
		if _, err := DeArgumentos(ruim); err == nil {
			t.Errorf("%s devia ser recusado", nome)
		}
	}
}

func (s *sistemaFalso) TrocarPapel(id, estilo, sha256 string) (string, error) {
	s.chamadas = append(s.chamadas, "papel:"+id+":"+estilo+":"+sha256)
	return s.codigoDoPapel, s.falha
}

func (s *sistemaFalso) LerPapel() (PapelAtual, error) {
	s.chamadas = append(s.chamadas, "ler_papel")
	return s.papelAtual, s.falha
}

func TestExecutarTrocarOPapelDizOQueAconteceu(t *testing.T) {
	casos := []struct {
		codigo    string
		falha     error
		resultado string
		quer      string
	}{
		{"trocado", nil, ResultadoOK, "trocado"},
		{"ninguem_logado", nil, ResultadoFalhou, "ninguem_logado"},
		{"imagem_invalida", nil, ResultadoRecusada, "imagem_invalida"},
		{"", errors.New(`C:\Users\maria\AppData: acesso negado`), ResultadoFalhou, "falhou_na_sessao"},
		{"algo_que_nao_existe", nil, ResultadoFalhou, "falhou_na_sessao"},
	}
	for _, c := range casos {
		s := &sistemaFalso{codigoDoPapel: c.codigo, falha: c.falha}
		r := Executar(pedidoDoPapel(), s)
		if r.Resultado != c.resultado || r.Codigo != c.quer {
			t.Errorf("%+v: %+v", c, r)
		}
		if len(s.chamadas) != 1 || s.chamadas[0] != "papel:"+idBom+":preencher:"+shaBom {
			t.Errorf("chamadas: %v", s.chamadas)
		}
		if r.Detalhes != nil {
			t.Errorf("a troca não leva lista de textos: %+v", r)
		}
	}
}

func TestExecutarLerOPapelNuncaTrazAPastaNemMuitoTexto(t *testing.T) {
	s := &sistemaFalso{papelAtual: PapelAtual{Tipo: "imagem", Arquivo: `C:\Users\maria\Pictures\praia.jpg`, Estilo: "preencher"}}
	r := Executar(Pedido{ID: idBom, Acao: PapelDeParedeLer}, s)
	if r.Resultado != ResultadoOK || r.Codigo != "lido" || len(s.chamadas) != 1 || s.chamadas[0] != "ler_papel" {
		t.Fatalf("%+v %v", r, s.chamadas)
	}
	todo := strings.Join(r.Detalhes, "\n")
	if !strings.Contains(todo, "Tipo: imagem") || !strings.Contains(todo, "Arquivo: praia.jpg") || !strings.Contains(todo, "Estilo: preencher a tela") {
		t.Errorf("linhas: %q", todo)
	}
	if strings.Contains(todo, "maria") || strings.Contains(todo, `\`) || strings.Contains(todo, "Pictures") {
		t.Errorf("a pasta (com o nome do usuário) vazou: %q", todo)
	}
	if len(r.Detalhes) > 5 {
		t.Errorf("mais de 5 linhas: %v", r.Detalhes)
	}
	for _, l := range r.Detalhes {
		if len([]rune(l)) > MaxTextoDeDetalhe {
			t.Errorf("linha longa: %q", l)
		}
	}
}

func TestLerOPapelDizOTipoECorSolidaSemArquivo(t *testing.T) {
	for tipo, quer := range map[string]string{
		"cor_solida": "Tipo: cor sólida", "apresentacao": "Tipo: apresentação de slides", "outro": "Tipo: outro",
	} {
		s := &sistemaFalso{papelAtual: PapelAtual{Tipo: tipo}}
		r := Executar(Pedido{ID: idBom, Acao: PapelDeParedeLer}, s)
		if len(r.Detalhes) == 0 || !strings.Contains(r.Detalhes[0], quer) {
			t.Errorf("%s: %v", tipo, r.Detalhes)
		}
		if strings.Contains(strings.Join(r.Detalhes, "\n"), "Arquivo:") {
			t.Errorf("%s: sem arquivo não há linha de arquivo: %v", tipo, r.Detalhes)
		}
	}
}

func TestLerOPapelSabeQuandoEODaCybertec(t *testing.T) {
	s := &sistemaFalso{papelAtual: PapelAtual{Tipo: "imagem", Arquivo: `C:\ProgramData\Cybertec\Papel\papel-01234567.jpg`, Estilo: "ajustar", DaCybertec: true}}
	r := Executar(Pedido{ID: idBom, Acao: PapelDeParedeLer}, s)
	if !strings.Contains(strings.Join(r.Detalhes, "\n"), "É o papel de parede aplicado pela Cybertec") {
		t.Errorf("%v", r.Detalhes)
	}
	s = &sistemaFalso{papelAtual: PapelAtual{Tipo: "imagem", Arquivo: "praia.jpg", Estilo: "ajustar"}}
	r = Executar(Pedido{ID: idBom, Acao: PapelDeParedeLer}, s)
	if !strings.Contains(strings.Join(r.Detalhes, "\n"), "É outro arquivo") {
		t.Errorf("%v", r.Detalhes)
	}
}

func TestLerOPapelSemNinguemLogadoOuComFalha(t *testing.T) {
	s := &sistemaFalso{papelAtual: PapelAtual{NinguemLogado: true}}
	if r := Executar(Pedido{ID: idBom, Acao: PapelDeParedeLer}, s); r.Resultado != ResultadoFalhou || r.Codigo != "ninguem_logado" {
		t.Errorf("%+v", r)
	}
	s = &sistemaFalso{falha: errors.New("registro: acesso negado")}
	if r := Executar(Pedido{ID: idBom, Acao: PapelDeParedeLer}, s); r.Resultado != ResultadoFalhou || r.Codigo != "falhou_na_sessao" {
		t.Errorf("%+v", r)
	}
}

func TestAPastaDeEntradaDosPapeisEFixaDentroDaPastaDeDados(t *testing.T) {
	if got := PastaDeEntradaDosPapeis(`C:\ProgramData\Cybertec\Agente`); got != `C:\ProgramData\Cybertec\Agente\papeis` && got != `C:\ProgramData\Cybertec\Agente/papeis` {
		t.Errorf("pasta: %q", got)
	}
	if got := CaminhoDaImagemDaAcao(`D:\dados`, idBom); !strings.HasSuffix(got, idBom+".img") || !strings.Contains(got, "papeis") {
		t.Errorf("caminho: %q", got)
	}
	if got := CaminhoDaImagemDaAcao(`D:\dados`, "../../x"); got != "" {
		t.Errorf("um id que não é UUID não pode virar caminho: %q", got)
	}
}
