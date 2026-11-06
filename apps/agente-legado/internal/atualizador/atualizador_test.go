package atualizador

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cybertec/agente-legado/internal/atualizacao"
)

// ---------- a signed release, like the release tool makes it ----------

type release struct {
	m          atualizacao.Manifesto
	texto      string
	assinatura string
	arquivo    []byte
	pub        ed25519.PublicKey
	priv       ed25519.PrivateKey
}

func novaRelease(t *testing.T, versao string) release {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return assinadaCom(t, versao, pub, priv)
}

func assinadaCom(t *testing.T, versao string, pub ed25519.PublicKey, priv ed25519.PrivateKey) release {
	t.Helper()
	arq := []byte("PROGRAMA-NOVO " + versao + strings.Repeat("#", 200))
	soma := sha256.Sum256(arq)
	m := atualizacao.Manifesto{
		EmitidoEm: "2026-10-24T12:00:00.000Z", Plataforma: atualizacao.PlataformaWindows,
		SHA256: hex.EncodeToString(soma[:]), Tamanho: int64(len(arq)), Versao: versao,
	}
	texto := m.Canonico()
	sig := ed25519.Sign(priv, []byte(atualizacao.PrefixoAssinatura+texto))
	return release{m, texto, base64.StdEncoding.EncodeToString(sig), arq, pub, priv}
}

func (r release) oferta() atualizacao.Oferta {
	return atualizacao.Oferta{Manifesto: r.texto, Assinatura: r.assinatura}
}

// ---------- a fake machine ----------

type fake struct {
	t              *testing.T
	agora          time.Time
	exe            string
	subiu          func(conteudoDoExe []byte) bool
	falhaAoParar   bool
	falhaAoIniciar bool
	chamadas       []string
	batimentoApos  *time.Time
	agendados      []string
}

func (f *fake) PararAgente() error {
	f.chamadas = append(f.chamadas, "parar")
	if f.falhaAoParar {
		return errors.New("não parou")
	}
	return nil
}
func (f *fake) IniciarAgente() error {
	f.chamadas = append(f.chamadas, "iniciar")
	if f.falhaAoIniciar {
		return errors.New("não iniciou")
	}
	b, _ := os.ReadFile(f.exe)
	if f.subiu != nil && f.subiu(b) {
		t := f.agora.Add(10 * time.Second)
		f.batimentoApos = &t
	} else {
		f.batimentoApos = nil
	}
	return nil
}
func (f *fake) BatimentoDepoisDe(t time.Time) bool {
	return f.batimentoApos != nil && !f.agora.Before(*f.batimentoApos) && f.batimentoApos.After(t)
}
func (f *fake) Agora() time.Time       { return f.agora }
func (f *fake) Dormir(d time.Duration) { f.agora = f.agora.Add(d) }
func (f *fake) ApagarOuAgendar(c string) error {
	f.agendados = append(f.agendados, c)
	return os.Remove(c)
}

type cenario struct {
	dirPreparo string
	exe        string
	r          release
	f          *fake
	opcoes     Opcoes
}

const programaAntigo = "PROGRAMA-ANTIGO 0.5.0"

func novoCenario(t *testing.T) cenario {
	t.Helper()
	base := t.TempDir()
	programa := filepath.Join(base, "Cybertec", "Agente")
	if err := os.MkdirAll(programa, 0o755); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(programa, "agente.exe")
	if err := os.WriteFile(exe, []byte(programaAntigo), 0o755); err != nil {
		t.Fatal(err)
	}
	preparo := filepath.Join(base, "dados", "atualizacao")
	if err := os.MkdirAll(preparo, 0o700); err != nil {
		t.Fatal(err)
	}
	r := novaRelease(t, "0.6.0")
	f := &fake{t: t, agora: time.Date(2026, 10, 24, 12, 0, 0, 0, time.UTC), exe: exe,
		subiu: func(b []byte) bool { return bytes.HasPrefix(b, []byte("PROGRAMA-NOVO")) }}
	return cenario{preparo, exe, r, f, Opcoes{
		PastaPreparo: preparo, ExeInstalado: exe, Chaves: []ed25519.PublicKey{r.pub}, Plataforma: atualizacao.PlataformaWindows,
		VersaoAtual: "0.5.0", EsperaMaxima: 5 * time.Minute, Passo: 2 * time.Second,
	}}
}

// preparar stages an offer the way the agent does.
func (c cenario) preparar(t *testing.T, oferta atualizacao.Oferta, arquivo []byte) {
	t.Helper()
	must := func(err error) {
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.WriteFile(filepath.Join(c.dirPreparo, atualizacao.NomeManifesto), []byte(oferta.Manifesto), 0o600))
	must(os.WriteFile(filepath.Join(c.dirPreparo, atualizacao.NomeAssinatura), []byte(oferta.Assinatura), 0o600))
	must(os.WriteFile(filepath.Join(c.dirPreparo, atualizacao.NomeArquivo), arquivo, 0o600))
}

func (c cenario) exeConteudo(t *testing.T) string {
	t.Helper()
	b, err := os.ReadFile(c.exe)
	if err != nil {
		t.Fatalf("o programa instalado sumiu: %v", err)
	}
	return string(b)
}

func (c cenario) resultado(t *testing.T) atualizacao.Resultado {
	t.Helper()
	r, ok := atualizacao.LerResultado(c.dirPreparo)
	if !ok {
		t.Fatal("o atualizador não deixou resultado")
	}
	return r
}

// ---------- the happy path ----------

func TestTrocaPassaQuandoOProgramaNovoFalaComOServidor(t *testing.T) {
	c := novoCenario(t)
	c.preparar(t, c.r.oferta(), c.r.arquivo)
	r, houve := Trocar(c.opcoes, c.f)
	if !houve || r.Resultado != "aplicada" || r.Motivo != "ok" || r.VersaoOrigem != "0.5.0" || r.VersaoAlvo != "0.6.0" {
		t.Fatalf("%+v houve=%v", r, houve)
	}
	if string(c.r.arquivo) != c.exeConteudo(t) {
		t.Fatal("o programa instalado não é o novo")
	}
	if got := strings.Join(c.f.chamadas, ","); got != "parar,iniciar" {
		t.Errorf("chamadas: %s", got)
	}
	if _, err := os.Stat(c.exe + ".antigo"); !os.IsNotExist(err) {
		t.Error("o programa antigo devia ter sido apagado depois da prova")
	}
	if c.resultado(t) != r {
		t.Error("o resultado gravado difere do devolvido")
	}
	for _, n := range []string{atualizacao.NomeManifesto, atualizacao.NomeAssinatura, atualizacao.NomeArquivo} {
		if _, err := os.Stat(filepath.Join(c.dirPreparo, n)); !os.IsNotExist(err) {
			t.Errorf("sobrou %s na pasta de preparo", n)
		}
	}
}

// ---------- every check is repeated, and a refusal leaves the old program in place ----------

func TestCadaRecusaDoAtualizadorDeixaOProgramaAntigoRodando(t *testing.T) {
	outra := novaRelease(t, "0.6.0") // signed by a key this program does not trust
	adulterado := append([]byte{}, outra.arquivo...)

	casos := []struct {
		nome   string
		mexe   func(c *cenario) (atualizacao.Oferta, []byte)
		motivo string
		alvo   string
	}{
		{"assinada por outra chave", func(c *cenario) (atualizacao.Oferta, []byte) { return outra.oferta(), outra.arquivo }, "assinatura_invalida", "0.6.0"},
		{"manifesto adulterado depois de assinado", func(c *cenario) (atualizacao.Oferta, []byte) {
			o := c.r.oferta()
			o.Manifesto = strings.Replace(o.Manifesto, "0.6.0", "0.9.0", 1)
			return o, c.r.arquivo
		}, "assinatura_invalida", "0.9.0"},
		{"manifesto que não é o canônico", func(c *cenario) (atualizacao.Oferta, []byte) {
			o := c.r.oferta()
			o.Manifesto = " " + o.Manifesto
			return o, c.r.arquivo
		}, "manifesto_invalido", "0.5.0"},
		{"mesma versão", func(c *cenario) (atualizacao.Oferta, []byte) {
			c.opcoes.VersaoAtual = "0.6.0"
			return c.r.oferta(), c.r.arquivo
		}, "versao_nao_maior", "0.6.0"},
		{"versão mais antiga (sem volta atrás)", func(c *cenario) (atualizacao.Oferta, []byte) {
			c.opcoes.VersaoAtual = "0.7.0"
			return c.r.oferta(), c.r.arquivo
		}, "versao_nao_maior", "0.6.0"},
		{"outra plataforma", func(c *cenario) (atualizacao.Oferta, []byte) {
			c.opcoes.Plataforma = "linux-amd64"
			return c.r.oferta(), c.r.arquivo
		}, "plataforma_diferente", "0.6.0"},
		{"arquivo trocado depois de verificado (mesmo tamanho)", func(c *cenario) (atualizacao.Oferta, []byte) {
			ruim := append([]byte{}, c.r.arquivo...)
			ruim[0] ^= 1
			return c.r.oferta(), ruim
		}, "hash_diferente", "0.6.0"},
		{"arquivo maior que o anunciado", func(c *cenario) (atualizacao.Oferta, []byte) {
			return c.r.oferta(), append(append([]byte{}, c.r.arquivo...), 'x')
		}, "preparo_falhou", "0.6.0"},
		{"arquivo menor que o anunciado", func(c *cenario) (atualizacao.Oferta, []byte) {
			return c.r.oferta(), c.r.arquivo[:len(c.r.arquivo)-1]
		}, "tamanho_diferente", "0.6.0"},
		{"nenhuma chave embutida", func(c *cenario) (atualizacao.Oferta, []byte) {
			c.opcoes.Chaves = nil
			return c.r.oferta(), c.r.arquivo
		}, "sem_chave_configurada", "0.6.0"},
	}
	_ = adulterado
	for _, k := range casos {
		c := novoCenario(t)
		oferta, arquivo := k.mexe(&c)
		c.preparar(t, oferta, arquivo)
		r, houve := Trocar(c.opcoes, c.f)
		if !houve || r.Resultado != "recusada" || r.Motivo != k.motivo {
			t.Errorf("%s: %+v houve=%v (esperado recusada/%s)", k.nome, r, houve, k.motivo)
			continue
		}
		if k.alvo != "" && r.VersaoAlvo != k.alvo {
			t.Errorf("%s: alvo %s, esperado %s", k.nome, r.VersaoAlvo, k.alvo)
		}
		if got := c.exeConteudo(t); got != programaAntigo {
			t.Errorf("%s: o programa instalado mudou (%q)", k.nome, got)
		}
		if len(c.f.chamadas) != 0 {
			t.Errorf("%s: mexeu no serviço (%v) antes de provar a versão", k.nome, c.f.chamadas)
		}
		if _, err := os.Stat(c.exe + ".novo"); !os.IsNotExist(err) {
			t.Errorf("%s: sobrou arquivo de preparo na pasta do programa", k.nome)
		}
		if _, err := os.Stat(c.exe + ".antigo"); !os.IsNotExist(err) {
			t.Errorf("%s: sobrou .antigo", k.nome)
		}
	}
}

func TestSemOfertaNaoFazNadaENaoGravaResultado(t *testing.T) {
	c := novoCenario(t)
	r, houve := Trocar(c.opcoes, c.f)
	if houve || r != (atualizacao.Resultado{}) || len(c.f.chamadas) != 0 {
		t.Fatalf("houve=%v r=%+v chamadas=%v", houve, r, c.f.chamadas)
	}
	if _, ok := atualizacao.LerResultado(c.dirPreparo); ok {
		t.Fatal("não havia o que relatar")
	}
}

func TestOfertaComLinkNaPastaDePreparoEIgnorada(t *testing.T) {
	c := novoCenario(t)
	alvo := filepath.Join(t.TempDir(), "fora.txt")
	_ = os.WriteFile(alvo, []byte(c.r.texto), 0o600)
	if err := os.Symlink(alvo, filepath.Join(c.dirPreparo, atualizacao.NomeManifesto)); err != nil {
		t.Skip("sem direito de criar link neste sistema")
	}
	_ = os.WriteFile(filepath.Join(c.dirPreparo, atualizacao.NomeAssinatura), []byte(c.r.assinatura), 0o600)
	_ = os.WriteFile(filepath.Join(c.dirPreparo, atualizacao.NomeArquivo), c.r.arquivo, 0o600)
	if _, houve := Trocar(c.opcoes, c.f); houve {
		t.Fatal("um link no lugar do manifesto não pode valer como oferta")
	}
	if c.exeConteudo(t) != programaAntigo {
		t.Fatal("o programa instalado mudou")
	}
}

// ---------- the swap itself ----------

func TestProgramaNovoQueNaoFalaComOServidorFazOAntigoVoltar(t *testing.T) {
	c := novoCenario(t)
	c.f.subiu = func([]byte) bool { return false } // the new program never delivers a heartbeat
	c.preparar(t, c.r.oferta(), c.r.arquivo)
	r, _ := Trocar(c.opcoes, c.f)
	if r.Resultado != "revertida" || r.Motivo != "nao_subiu_a_tempo" {
		t.Fatalf("%+v", r)
	}
	if got := c.exeConteudo(t); got != programaAntigo {
		t.Fatalf("o programa antigo não voltou: %q", got)
	}
	if got := strings.Join(c.f.chamadas, ","); got != "parar,iniciar,parar,iniciar" {
		t.Errorf("chamadas: %s (esperado: para, sobe o novo, para, sobe o antigo)", got)
	}
	if _, err := os.Stat(c.exe + ".antigo"); !os.IsNotExist(err) {
		t.Error("sobrou .antigo depois de voltar")
	}
	// The wait is bounded by the limit and not a minute more than that (virtual clock).
	if gasto := c.f.agora.Sub(time.Date(2026, 10, 24, 12, 0, 0, 0, time.UTC)); gasto < 5*time.Minute || gasto > 5*time.Minute+10*time.Second {
		t.Errorf("esperou %v, esperado cerca de 5 minutos", gasto)
	}
}

func TestProgramaNovoQueSobeTardeDemaisContaComoQueNaoSubiu(t *testing.T) {
	c := novoCenario(t)
	c.f.subiu = func([]byte) bool { return true }
	// The heartbeat only arrives after the limit.
	original := c.f.agora
	c.preparar(t, c.r.oferta(), c.r.arquivo)
	f := &atrasado{fake: c.f, atraso: 6 * time.Minute, inicio: original}
	r, _ := Trocar(c.opcoes, f)
	if r.Resultado != "revertida" || c.exeConteudo(t) != programaAntigo {
		t.Fatalf("%+v exe=%q", r, c.exeConteudo(t))
	}
}

type atrasado struct {
	*fake
	atraso time.Duration
	inicio time.Time
}

func (a *atrasado) IniciarAgente() error {
	_ = a.fake.IniciarAgente()
	if a.fake.batimentoApos != nil {
		t := a.fake.agora.Add(a.atraso)
		a.fake.batimentoApos = &t
	}
	return nil
}

func TestFalhaAoPararOServicoNaoTrocaNada(t *testing.T) {
	c := novoCenario(t)
	c.f.falhaAoParar = true
	c.preparar(t, c.r.oferta(), c.r.arquivo)
	r, _ := Trocar(c.opcoes, c.f)
	if r.Resultado != "recusada" || r.Motivo != "troca_falhou" || c.exeConteudo(t) != programaAntigo {
		t.Fatalf("%+v exe=%q", r, c.exeConteudo(t))
	}
	if _, err := os.Stat(c.exe + ".novo"); !os.IsNotExist(err) {
		t.Error("sobrou o .novo")
	}
}

func TestFalhaAoIniciarOProgramaNovoVoltaOAntigo(t *testing.T) {
	c := novoCenario(t)
	c.f.falhaAoIniciar = true
	c.preparar(t, c.r.oferta(), c.r.arquivo)
	r, _ := Trocar(c.opcoes, c.f)
	if r.Resultado != "revertida" || c.exeConteudo(t) != programaAntigo {
		t.Fatalf("%+v exe=%q", r, c.exeConteudo(t))
	}
}

func TestSobraDeUmaTrocaAnteriorEApagadaNoInicio(t *testing.T) {
	c := novoCenario(t)
	_ = os.WriteFile(c.exe+".antigo", []byte("resto de outra troca"), 0o755)
	_ = os.WriteFile(c.exe+".novo", []byte("resto"), 0o755)
	Trocar(c.opcoes, c.f) // there is no offer: only the cleaning happens
	for _, s := range []string{".antigo", ".novo"} {
		if _, err := os.Stat(c.exe + s); !os.IsNotExist(err) {
			t.Errorf("sobrou %s", s)
		}
	}
}

func TestOAtualizadorNaoApagaPastaNemLinkNoLugarDoAntigo(t *testing.T) {
	c := novoCenario(t)
	if err := os.Mkdir(c.exe+".antigo", 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(c.exe+".antigo", "importante.txt"), []byte("x"), 0o644)
	Trocar(c.opcoes, c.f)
	if _, err := os.Stat(filepath.Join(c.exe+".antigo", "importante.txt")); err != nil {
		t.Fatal("o atualizador apagou o conteúdo de uma pasta que não era dele")
	}
}
