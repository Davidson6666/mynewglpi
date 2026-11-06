package atualizacao

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// release is a signed release made here, the way the release tool makes it.
type release struct {
	manifesto  Manifesto
	texto      string
	assinatura string
	arquivo    []byte
	publica    ed25519.PublicKey
	privada    ed25519.PrivateKey
}

func novaRelease(t *testing.T, versao string) release {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	arq := []byte("programa de teste " + versao + strings.Repeat("-", 100))
	soma := sha256.Sum256(arq)
	m := Manifesto{
		EmitidoEm:  "2026-10-24T12:00:00.000Z",
		Plataforma: PlataformaWindows,
		SHA256:     hex.EncodeToString(soma[:]),
		Tamanho:    int64(len(arq)),
		Versao:     versao,
	}
	texto := m.Canonico()
	sig := ed25519.Sign(priv, []byte(PrefixoAssinatura+texto))
	return release{m, texto, base64.StdEncoding.EncodeToString(sig), arq, pub, priv}
}

func (r release) oferta() Oferta { return Oferta{Manifesto: r.texto, Assinatura: r.assinatura} }

func (r release) verificador(atual string) Verificador {
	return Verificador{Chaves: []ed25519.PublicKey{r.publica}, Plataforma: PlataformaWindows, VersaoAtual: atual}
}

func TestVersaoComparaPorNumeroENaoPorTexto(t *testing.T) {
	casos := []struct {
		a, b string
		quer int
	}{
		{"0.5.0", "0.6.0", -1}, {"0.10.0", "0.9.0", 1}, {"1.0.0", "1.0.0", 0}, {"0.0.9", "0.1.0", -1}, {"2.0.0", "1.9.9", 1},
	}
	for _, c := range casos {
		a, ok1 := ParseVersao(c.a)
		b, ok2 := ParseVersao(c.b)
		if !ok1 || !ok2 || a.Comparar(b) != c.quer {
			t.Errorf("%s x %s: esperado %d", c.a, c.b, c.quer)
		}
	}
	for _, ruim := range []string{"", "1", "1.2", "1.2.3.4", "1.2.3-rc1", "01.2.3", "a.b.c", "1.2.3 ", "-1.0.0", "1.2.99999"} {
		if _, ok := ParseVersao(ruim); ok {
			t.Errorf("%q não é uma versão do agente", ruim)
		}
	}
}

func TestManifestoSoAceitaOTextoCanonico(t *testing.T) {
	r := novaRelease(t, "0.6.0")
	if _, err := Analisar(r.texto); err != nil {
		t.Fatalf("o manifesto bom foi recusado: %v", err)
	}
	ruins := map[string]string{
		"vazio":            "",
		"não é json":       "abc",
		"chave a mais":     strings.Replace(r.texto, `"versao"`, `"extra":1,"versao"`, 1),
		"espaço a mais":    strings.Replace(r.texto, `,"plataforma"`, `, "plataforma"`, 1),
		"outra ordem":      `{"versao":"0.6.0","tamanho":1,"sha256":"` + r.manifesto.SHA256 + `","plataforma":"` + PlataformaWindows + `","emitidoEm":"2026-10-24T12:00:00.000Z"}`,
		"chave repetida":   strings.Replace(r.texto, `"versao":"0.6.0"`, `"versao":"0.6.0","versao":"0.9.0"`, 1),
		"duas coisas":      r.texto + r.texto,
		"lixo no fim":      r.texto + "x",
		"versão com texto": strings.Replace(r.texto, `0.6.0`, `0.6.0-rc1`, 1),
		"hash curto":       strings.Replace(r.texto, r.manifesto.SHA256, "abc", 1),
		"hash maiúsculo":   strings.Replace(r.texto, r.manifesto.SHA256, strings.ToUpper(r.manifesto.SHA256), 1),
		"plataforma":       strings.Replace(r.texto, PlataformaWindows, "linux-amd64", 1),
		"tamanho zero":     strings.Replace(r.texto, `"tamanho":`+itoa(r.manifesto.Tamanho), `"tamanho":0`, 1),
		"tamanho enorme":   strings.Replace(r.texto, `"tamanho":`+itoa(r.manifesto.Tamanho), `"tamanho":99999999999`, 1),
		"tamanho texto":    strings.Replace(r.texto, `"tamanho":`+itoa(r.manifesto.Tamanho), `"tamanho":"10"`, 1),
		"data errada":      strings.Replace(r.texto, "2026-10-24T12:00:00.000Z", "ontem", 1),
		"grande demais":    r.texto + strings.Repeat(" ", 2000),
	}
	for nome, texto := range ruins {
		if _, err := Analisar(texto); err == nil {
			t.Errorf("%s: o manifesto foi aceito: %s", nome, texto)
		}
	}
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }

func TestOfertaBoaPassaEMostraOManifesto(t *testing.T) {
	r := novaRelease(t, "0.6.0")
	m, motivo := r.verificador("0.5.0").Oferta(r.oferta())
	if motivo != MotivoNenhum || m != r.manifesto {
		t.Fatalf("motivo=%q m=%+v", motivo, m)
	}
}

// One test for each way an offer can be refused. The order of the checks is part of the contract: nothing in the manifest is
// believed before the signature is.
func TestCadaVerificacaoRecusaComOSeuMotivo(t *testing.T) {
	r := novaRelease(t, "0.6.0")
	outra := novaRelease(t, "0.6.0")

	adulterada := r.oferta()
	adulterada.Manifesto = strings.Replace(adulterada.Manifesto, "0.6.0", "0.9.0", 1)
	semAssinatura := r.oferta()
	semAssinatura.Assinatura = ""
	assinaturaCurta := r.oferta()
	assinaturaCurta.Assinatura = base64.StdEncoding.EncodeToString([]byte("curta"))
	assinaturaLixo := r.oferta()
	assinaturaLixo.Assinatura = "isto não é base64!!"

	// Signed by the right key, but for another purpose (no prefix): must not pass.
	semPrefixo := Oferta{Manifesto: r.texto, Assinatura: base64.StdEncoding.EncodeToString(ed25519.Sign(r.privada, []byte(r.texto)))}

	// A manifest for another platform, validly signed.
	textoOutroSO := strings.Replace(r.texto, PlataformaWindows, "linux-amd64", 1)

	casos := []struct {
		nome     string
		v        Verificador
		o        Oferta
		esperado Motivo
	}{
		{"sem chave embutida", Verificador{Plataforma: PlataformaWindows, VersaoAtual: "0.5.0"}, r.oferta(), MotivoSemChave},
		{"manifesto adulterado", r.verificador("0.5.0"), adulterada, MotivoAssinaturaInvalida},
		{"sem assinatura", r.verificador("0.5.0"), semAssinatura, MotivoAssinaturaInvalida},
		{"assinatura curta", r.verificador("0.5.0"), assinaturaCurta, MotivoAssinaturaInvalida},
		{"assinatura que não é base64", r.verificador("0.5.0"), assinaturaLixo, MotivoAssinaturaInvalida},
		{"assinada por outra chave", outra.verificador("0.5.0"), r.oferta(), MotivoAssinaturaInvalida},
		{"assinatura sem o prefixo de contexto", r.verificador("0.5.0"), semPrefixo, MotivoAssinaturaInvalida},
		{"manifesto que não é o canônico", r.verificador("0.5.0"), Oferta{Manifesto: " " + r.texto, Assinatura: r.assinatura}, MotivoManifestoInvalido},
		{"mesma versão", r.verificador("0.6.0"), r.oferta(), MotivoVersaoNaoMaior},
		{"versão mais antiga (sem volta atrás)", r.verificador("0.7.0"), r.oferta(), MotivoVersaoNaoMaior},
		{"versão do programa ilegível", r.verificador("dev"), r.oferta(), MotivoVersaoNaoMaior},
	}
	for _, c := range casos {
		if _, motivo := c.v.Oferta(c.o); motivo != c.esperado {
			t.Errorf("%s: motivo %q, esperado %q", c.nome, motivo, c.esperado)
		}
	}

	// Another platform: signed correctly, refused by the platform check (the manifest itself only knows windows, so this is
	// refused as an invalid manifest, which is also a refusal; and a program of another platform refuses ours).
	if _, motivo := r.verificador("0.5.0").Oferta(Oferta{Manifesto: textoOutroSO, Assinatura: r.assinatura}); motivo == MotivoNenhum {
		t.Error("um manifesto de outra plataforma foi aceito")
	}
	v := r.verificador("0.5.0")
	v.Plataforma = "linux-amd64"
	if _, motivo := v.Oferta(r.oferta()); motivo != MotivoPlataformaDiferente {
		t.Errorf("um programa de outra plataforma tem que recusar: %q", motivo)
	}
}

func TestDuasChavesQualquerUmaServe(t *testing.T) {
	r := novaRelease(t, "0.6.0")
	outra, _, _ := ed25519.GenerateKey(rand.Reader)
	v := Verificador{Chaves: []ed25519.PublicKey{outra, r.publica}, Plataforma: PlataformaWindows, VersaoAtual: "0.5.0"}
	if _, motivo := v.Oferta(r.oferta()); motivo != MotivoNenhum {
		t.Fatalf("a segunda chave tinha que servir: %q", motivo)
	}
	v.Chaves = []ed25519.PublicKey{outra, make([]byte, 5)} // a malformed key never validates anything
	if _, motivo := v.Oferta(r.oferta()); motivo != MotivoAssinaturaInvalida {
		t.Fatalf("%q", motivo)
	}
}

func TestCopiarConferindoPegaTamanhoEHash(t *testing.T) {
	r := novaRelease(t, "0.6.0")
	var saida bytes.Buffer
	if motivo, err := CopiarConferindo(r.manifesto, bytes.NewReader(r.arquivo), &saida); err != nil || motivo != MotivoNenhum || !bytes.Equal(saida.Bytes(), r.arquivo) {
		t.Fatalf("motivo=%q err=%v", motivo, err)
	}

	maior := append(append([]byte{}, r.arquivo...), bytes.Repeat([]byte("x"), 5000)...)
	saida.Reset()
	if motivo, _ := CopiarConferindo(r.manifesto, bytes.NewReader(maior), &saida); motivo != MotivoTamanhoDiferente {
		t.Errorf("maior que o anunciado: %q", motivo)
	}
	if int64(saida.Len()) > r.manifesto.Tamanho+1 {
		t.Errorf("leu além do anunciado: %d bytes (o anunciado era %d)", saida.Len(), r.manifesto.Tamanho)
	}
	saida.Reset()
	if motivo, _ := CopiarConferindo(r.manifesto, bytes.NewReader(r.arquivo[:len(r.arquivo)-1]), &saida); motivo != MotivoTamanhoDiferente {
		t.Errorf("menor que o anunciado: %q", motivo)
	}
	trocado := append([]byte{}, r.arquivo...)
	trocado[3] ^= 1
	saida.Reset()
	if motivo, _ := CopiarConferindo(r.manifesto, bytes.NewReader(trocado), &saida); motivo != MotivoHashDiferente {
		t.Errorf("mesmo tamanho, outro conteúdo: %q", motivo)
	}
}

func TestSemChavesEmbutidasNadaEAceito(t *testing.T) {
	if n := len(ChavesEmbutidas()); n != len(chavesBase64) {
		t.Fatalf("as chaves embutidas e as lidas divergem: %d x %d", n, len(chavesBase64))
	}
	if len(chavesBase64) == 0 {
		// Fail closed: with no key a build refuses every offer.
		r := novaRelease(t, "0.6.0")
		v := Verificador{Chaves: ChavesEmbutidas(), Plataforma: PlataformaWindows, VersaoAtual: "0.5.0"}
		if _, motivo := v.Oferta(r.oferta()); motivo != MotivoSemChave {
			t.Fatalf("%q", motivo)
		}
	}
}

// The release made by the TypeScript tool (apps/api/src/agente/fixture-go.ts) has to be accepted by the Go code: the two
// languages agree on the signed text and on the signature.
func TestAReleaseFeitaPeloTypeScriptEAceita(t *testing.T) {
	ler := func(nome string) []byte {
		b, err := os.ReadFile(filepath.Join("testdata", nome))
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	pub, err := base64.StdEncoding.DecodeString(string(ler("chave_publica.b64")))
	if err != nil {
		t.Fatal(err)
	}
	// The fixture was made by the TypeScript tool for the legacy agent (pnpm fixture-go --legado): platform windows-legado-386.
	v := Verificador{Chaves: []ed25519.PublicKey{pub}, Plataforma: "windows-legado-386", VersaoAtual: "0.5.0"}
	o := Oferta{Manifesto: string(ler("manifesto.json")), Assinatura: string(ler("manifesto.sig"))}
	m, motivo := v.Oferta(o)
	if motivo != MotivoNenhum {
		t.Fatalf("a release do TypeScript foi recusada: %q", motivo)
	}
	if m.Canonico() != o.Manifesto {
		t.Fatal("o Go e o TypeScript montam textos diferentes")
	}
	var saida bytes.Buffer
	if motivo, err := CopiarConferindo(m, bytes.NewReader(ler("arquivo.bin")), &saida); motivo != MotivoNenhum || err != nil {
		t.Fatalf("o arquivo da fixture não confere: %q %v", motivo, err)
	}
	// And with one byte of the text changed, the signature stops matching.
	o.Manifesto = strings.Replace(o.Manifesto, "0.6.0", "0.6.1", 1)
	if _, motivo := v.Oferta(o); motivo != MotivoAssinaturaInvalida {
		t.Fatalf("%q", motivo)
	}
}

// A manifest made for ANOTHER platform of the family (the regular agent, or the legacy build of the other word size), correctly signed, is
// a well-formed manifest that is not for this program: the answer is "different platform", and never "accepted".
func TestManifestoDeOutraPlataformaDaFamiliaEhPlataformaDiferente(t *testing.T) {
	r := novaRelease(t, "0.6.0")
	for _, outra := range []string{"windows-amd64", "windows-legado-amd64", "windows-legado-386"} {
		if outra == PlataformaWindows {
			continue
		}
		m := r.manifesto
		m.Plataforma = outra
		texto := m.Canonico()
		sig := base64.StdEncoding.EncodeToString(ed25519.Sign(r.privada, []byte(PrefixoAssinatura+texto)))
		if _, motivo := r.verificador("0.5.0").Oferta(Oferta{Manifesto: texto, Assinatura: sig}); motivo != MotivoPlataformaDiferente {
			t.Errorf("manifesto de %s: motivo %q, esperava %q", outra, motivo, MotivoPlataformaDiferente)
		}
	}
	// A platform outside the family is not even a manifest.
	if _, err := Analisar(strings.Replace(r.texto, PlataformaWindows, "windows-xp", 1)); err == nil {
		t.Error("uma plataforma fora da lista conhecida foi aceita")
	}
}
