package nucleo

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"cybertec/agente-legado/internal/versao"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"cybertec/agente-legado/internal/atualizacao"
	"cybertec/agente-legado/internal/servidor"
)

// ---------- a signed release and a fake update server ----------

type releaseT struct {
	m       atualizacao.Manifesto
	texto   string
	assin   string
	arquivo []byte
	pub     ed25519.PublicKey
	priv    ed25519.PrivateKey
}

func novaReleaseT(t *testing.T, versao string) releaseT {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	arq := []byte("PROGRAMA " + versao + strings.Repeat("=", 300))
	soma := sha256.Sum256(arq)
	m := atualizacao.Manifesto{EmitidoEm: "2026-10-22T10:00:00.000Z", Plataforma: atualizacao.PlataformaWindows,
		SHA256: hex.EncodeToString(soma[:]), Tamanho: int64(len(arq)), Versao: versao}
	texto := m.Canonico()
	sig := ed25519.Sign(priv, []byte(atualizacao.PrefixoAssinatura+texto))
	return releaseT{m, texto, base64.StdEncoding.EncodeToString(sig), arq, pub, priv}
}

type relato struct{ origem, alvo, resultado, motivo string }

type atualizacaoFalsa struct {
	mu          sync.Mutex
	oferta      *servidor.OfertaAtualizacao
	erroOferta  error
	arquivo     []byte
	erroArquivo error
	consultas   int
	downloads   int
	relatos     []relato
	erroRelato  error
	// dica is the version the heartbeat would announce (2026-11-06); dicas, when set, gives one value per cycle (the last repeats).
	dica     string
	dicas    []string
	chamadas int
}

func (s *atualizacaoFalsa) DicaDeAtualizacao() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.dicas) > 0 {
		i := s.chamadas
		if i >= len(s.dicas) {
			i = len(s.dicas) - 1
		}
		s.chamadas++
		return s.dicas[i]
	}
	return s.dica
}

func (s *atualizacaoFalsa) Atualizacao(_ context.Context, _, _, _ string) (servidor.OfertaAtualizacao, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.consultas++
	if s.erroOferta != nil {
		return servidor.OfertaAtualizacao{}, s.erroOferta
	}
	if s.oferta == nil {
		return servidor.OfertaAtualizacao{}, servidor.ErroSemOferta
	}
	return *s.oferta, nil
}

func (s *atualizacaoFalsa) BaixarArquivo(_ context.Context, _, _, _, _ string, limite int64, consumir func(io.Reader) error) error {
	s.mu.Lock()
	s.downloads++
	erro, arq := s.erroArquivo, s.arquivo
	s.mu.Unlock()
	if erro != nil {
		return erro
	}
	return consumir(io.LimitReader(bytes.NewReader(arq), limite+1))
}

func (s *atualizacaoFalsa) RelatarAtualizacao(_ context.Context, _, _, origem, alvo, resultado, motivo string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.erroRelato != nil {
		return s.erroRelato
	}
	s.relatos = append(s.relatos, relato{origem, alvo, resultado, motivo})
	return nil
}

type ambienteAtualizacao struct {
	*ambiente
	ctx         context.Context
	up          *atualizacaoFalsa
	r           releaseT
	iniciados   int
	erroIniciar error
}

// novoAmbienteAtualizacao builds a registered agent (version 0.2.0) with the self-update on and a valid offer for 0.3.0.
func novoAmbienteAtualizacao(t *testing.T, ciclos int) *ambienteAtualizacao {
	t.Helper()
	a, ctx := registrado(t, novoServidor(), t.TempDir(), ciclos)
	r := novaReleaseT(t, "0.3.0")
	up := &atualizacaoFalsa{oferta: &servidor.OfertaAtualizacao{Manifesto: r.texto, Assinatura: r.assin}, arquivo: r.arquivo}
	x := &ambienteAtualizacao{ambiente: a, ctx: ctx, up: up, r: r}
	a.ag.Atualizacao = ConfigAtualizacao{
		Ativa: true, Servidor: up, Chaves: []ed25519.PublicKey{r.pub}, Plataforma: atualizacao.PlataformaWindows,
		IniciarAtualizador: func() error { x.iniciados++; return x.erroIniciar },
	}
	return x
}

func (x *ambienteAtualizacao) rodar(t *testing.T) {
	t.Helper()
	if err := x.ag.Executar(x.ctx); err != nil {
		t.Fatal(err)
	}
}

func (x *ambienteAtualizacao) preparados(t *testing.T) []string {
	t.Helper()
	itens, err := os.ReadDir(filepath.Join(x.caminhos.Pasta, "atualizacao"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	var n []string
	for _, i := range itens {
		n = append(n, i.Name())
	}
	return n
}

// ---------- tests ----------

func TestAtualizacaoDesligadaNuncaPergunta(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 4)
	x.ag.Atualizacao.Ativa = false
	x.rodar(t)
	if x.up.consultas != 0 || x.iniciados != 0 {
		t.Fatalf("consultas=%d iniciados=%d: com o interruptor desligado o agente não pergunta nada", x.up.consultas, x.iniciados)
	}
}

func TestSemOfertaPerguntaDeNovoSoDepoisDeUmaHora(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 5)
	x.up.oferta = nil
	x.rodar(t)
	if x.up.consultas != 1 {
		t.Fatalf("perguntou %d vezes em ciclos seguidos, esperado 1", x.up.consultas)
	}
	at := x.estado(t).Atualizacao
	if at == nil || at.ProximaConsultaEm == nil {
		t.Fatal("faltou marcar a próxima consulta")
	}
	if d := at.ProximaConsultaEm.Sub(time.Date(2026, 10, 22, 12, 0, 0, 0, time.UTC)); d != time.Hour {
		t.Errorf("próxima consulta em %v, esperado 1h", d)
	}
	if len(x.up.relatos) != 0 {
		t.Error("sem oferta não há o que relatar")
	}
}

func TestOfertaBoaVaiParaAPastaDePreparoEIniciaOAtualizadorUmaVezSo(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 6)
	x.rodar(t)
	if x.iniciados != 1 || x.up.downloads != 1 {
		t.Fatalf("iniciados=%d downloads=%d", x.iniciados, x.up.downloads)
	}
	if got := strings.Join(x.preparados(t), ","); got != "agente.novo,manifesto.json,manifesto.sig" {
		t.Fatalf("pasta de preparo: %s", got)
	}
	o, err := atualizacao.LerOferta(filepath.Join(x.caminhos.Pasta, "atualizacao"))
	if err != nil || o.Manifesto != x.r.texto || o.Assinatura != x.r.assin {
		t.Fatalf("a oferta preparada não é a recebida: %+v %v", o, err)
	}
	at := x.estado(t).Atualizacao
	if at == nil || at.EmCursoVersao != "0.3.0" || at.EmCursoDesde == nil {
		t.Fatalf("estado: %+v", at)
	}
	if len(x.up.relatos) != 0 {
		t.Error("o agente só relata o fim da troca (quem relata é o resultado do atualizador)")
	}
	if !strings.Contains(x.log.String(), "atualizacao_iniciada") {
		t.Error("o diário tem que registrar o início")
	}
}

func TestCadaOfertaRecusadaPeloAgenteEhRelatadaENadaVaiParaOAtualizador(t *testing.T) {
	outra := novaReleaseT(t, "0.3.0")
	semAssinatura := func(x *ambienteAtualizacao) { x.up.oferta.Assinatura = "" }
	casos := []struct {
		nome   string
		mexe   func(x *ambienteAtualizacao)
		motivo string
		alvo   string
		baixa  bool // the file is downloaded before the refusal (size/hash can only be seen on the bytes)
	}{
		{"assinada por outra chave", func(x *ambienteAtualizacao) {
			x.up.oferta = &servidor.OfertaAtualizacao{Manifesto: outra.texto, Assinatura: outra.assin}
		}, "assinatura_invalida", "0.3.0", false},
		{"sem assinatura", semAssinatura, "assinatura_invalida", "0.3.0", false},
		{"manifesto adulterado", func(x *ambienteAtualizacao) {
			x.up.oferta.Manifesto = strings.Replace(x.up.oferta.Manifesto, "0.3.0", "0.9.0", 1)
		}, "assinatura_invalida", "0.9.0", false},
		{"manifesto fora do formato", func(x *ambienteAtualizacao) { x.up.oferta.Manifesto = "{}" }, "manifesto_invalido", "0.2.0", false},
		{"nenhuma chave embutida", func(x *ambienteAtualizacao) { x.ag.Atualizacao.Chaves = nil }, "sem_chave_configurada", "0.3.0", false},
		{"arquivo com o hash trocado", func(x *ambienteAtualizacao) {
			ruim := append([]byte{}, x.r.arquivo...)
			ruim[0] ^= 1
			x.up.arquivo = ruim
		}, "hash_diferente", "0.3.0", true},
		{"arquivo maior que o anunciado", func(x *ambienteAtualizacao) { x.up.arquivo = append(append([]byte{}, x.r.arquivo...), 'x') }, "tamanho_diferente", "0.3.0", true},
		{"arquivo menor que o anunciado", func(x *ambienteAtualizacao) { x.up.arquivo = x.r.arquivo[:len(x.r.arquivo)-5] }, "tamanho_diferente", "0.3.0", true},
	}
	for _, c := range casos {
		x := novoAmbienteAtualizacao(t, 5)
		c.mexe(x)
		x.rodar(t)
		if x.iniciados != 0 {
			t.Errorf("%s: o atualizador foi iniciado", c.nome)
		}
		if len(x.up.relatos) != 1 || x.up.relatos[0] != (relato{"0.2.0", c.alvo, "recusada", c.motivo}) {
			t.Errorf("%s: relatos %+v, esperado recusada/%s para %s", c.nome, x.up.relatos, c.motivo, c.alvo)
		}
		if (x.up.downloads == 1) != c.baixa {
			t.Errorf("%s: downloads=%d (baixa=%v)", c.nome, x.up.downloads, c.baixa)
		}
		if n := x.preparados(t); len(n) != 0 {
			t.Errorf("%s: sobrou na pasta de preparo: %v", c.nome, n)
		}
		at := x.estado(t).Atualizacao
		if at == nil || at.ProximaConsultaEm == nil || at.ProximaConsultaEm.Sub(time.Date(2026, 10, 22, 12, 0, 0, 0, time.UTC)) != 24*time.Hour {
			t.Errorf("%s: depois de recusar espera 24h: %+v", c.nome, at)
		}
		if x.up.consultas != 1 {
			t.Errorf("%s: voltou a perguntar dentro das 24 horas (%d consultas)", c.nome, x.up.consultas)
		}
	}
}

func TestVersaoQueNaoEMaiorNaoEhRecusaNemBaixaNada(t *testing.T) {
	for _, atual := range []string{"0.3.0", "0.4.0"} { // the same version, and an older one offered
		x := novoAmbienteAtualizacao(t, 4)
		x.ag.Versao = atual
		x.rodar(t)
		if x.up.downloads != 0 || x.iniciados != 0 || len(x.up.relatos) != 0 {
			t.Errorf("atual %s: downloads=%d iniciados=%d relatos=%v", atual, x.up.downloads, x.iniciados, x.up.relatos)
		}
		if !strings.Contains(x.log.String(), "atualizacao_versao_nao_maior") {
			t.Errorf("atual %s: o diário tem que dizer por que não atualizou", atual)
		}
	}
}

func TestFalhaDeRedeNaConsultaOuNoDownloadTentaDeNovoEmUmaHoraSemRelatar(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 4)
	x.up.erroOferta = &servidor.ErroRede{Causa: errors.New("sem rede")}
	x.rodar(t)
	if len(x.up.relatos) != 0 {
		t.Error("falha de rede não é recusa")
	}
	at := x.estado(t).Atualizacao
	if at == nil || at.ProximaConsultaEm.Sub(time.Date(2026, 10, 22, 12, 0, 0, 0, time.UTC)) != time.Hour {
		t.Errorf("estado: %+v", at)
	}

	y := novoAmbienteAtualizacao(t, 4)
	y.up.erroArquivo = &servidor.ErroServidor{Status: 502}
	y.rodar(t)
	if len(y.up.relatos) != 0 || y.iniciados != 0 || len(y.preparados(t)) != 0 {
		t.Errorf("relatos=%v iniciados=%d preparados=%v", y.up.relatos, y.iniciados, y.preparados(t))
	}
}

func TestSemAtualizadorOAgenteRelataERecusa(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 4)
	x.erroIniciar = errors.New("sem permissão")
	x.rodar(t)
	if len(x.up.relatos) != 1 || x.up.relatos[0].motivo != "atualizador_indisponivel" || x.up.relatos[0].resultado != "recusada" {
		t.Fatalf("relatos: %+v", x.up.relatos)
	}
	if n := x.preparados(t); len(n) != 0 {
		t.Errorf("sobrou na pasta de preparo: %v", n)
	}

	y := novoAmbienteAtualizacao(t, 4)
	y.ag.Atualizacao.IniciarAtualizador = nil
	y.rodar(t)
	if len(y.up.relatos) != 1 || y.up.relatos[0].motivo != "atualizador_indisponivel" {
		t.Fatalf("relatos: %+v", y.up.relatos)
	}
}

func TestResultadoDoAtualizadorEhRelatadoEApagadoSoDepoisQueOServidorRecebe(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 3)
	x.up.oferta = nil
	pasta := filepath.Join(x.caminhos.Pasta, "atualizacao")
	if err := atualizacao.GravarResultado(pasta, atualizacao.Resultado{VersaoOrigem: "0.1.0", VersaoAlvo: "0.2.0", Resultado: "aplicada", Motivo: "ok"}); err != nil {
		t.Fatal(err)
	}
	// The server cannot be reached for the report: the file stays for the next heartbeat.
	x.up.erroRelato = &servidor.ErroRede{Causa: errors.New("sem rede")}
	x.rodar(t)
	if _, ok := atualizacao.LerResultado(pasta); !ok {
		t.Fatal("o resultado não pode ser apagado se o servidor não recebeu")
	}

	y := novoAmbienteAtualizacao(t, 3)
	y.up.oferta = nil
	pasta = filepath.Join(y.caminhos.Pasta, "atualizacao")
	_ = atualizacao.GravarResultado(pasta, atualizacao.Resultado{VersaoOrigem: "0.1.0", VersaoAlvo: "0.2.0", Resultado: "aplicada", Motivo: "ok"})
	y.rodar(t)
	if len(y.up.relatos) != 1 || y.up.relatos[0] != (relato{"0.1.0", "0.2.0", "aplicada", "ok"}) {
		t.Fatalf("relatos: %+v", y.up.relatos)
	}
	if _, ok := atualizacao.LerResultado(pasta); ok {
		t.Error("o resultado devia ter sido apagado depois de relatado")
	}
}

func TestResultadoInvalidoNaPastaEhIgnorado(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 3)
	x.up.oferta = nil
	pasta := filepath.Join(x.caminhos.Pasta, "atualizacao")
	_ = os.MkdirAll(pasta, 0o700)
	_ = os.WriteFile(filepath.Join(pasta, atualizacao.NomeResultado), []byte(`{"versaoOrigem":"0.1.0","versaoAlvo":"0.2.0","resultado":"aplicada","motivo":"C:\\Windows\\texto"}`), 0o600)
	x.rodar(t)
	if len(x.up.relatos) != 0 {
		t.Fatalf("um resultado fora da lista fechada não pode ser relatado: %+v", x.up.relatos)
	}
}

func TestDepoisDeIniciarAtualizadorNaoPerguntaEnquantoAtrocaAcontece(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 8)
	x.rodar(t)
	if x.up.consultas != 1 || x.iniciados != 1 {
		t.Fatalf("consultas=%d iniciados=%d", x.up.consultas, x.iniciados)
	}
}

func TestOMesmoPedidoRecusadoNaoVoltaAntesDe24Horas(t *testing.T) {
	x := novoAmbienteAtualizacao(t, 6)
	ruim := append([]byte{}, x.r.arquivo...)
	ruim[1] ^= 1
	x.up.arquivo = ruim
	x.rodar(t)
	if x.up.downloads != 1 || len(x.up.relatos) != 1 {
		t.Fatalf("downloads=%d relatos=%v", x.up.downloads, x.up.relatos)
	}
}

// The platform of the manifests (internal/atualizacao, which depends on nothing) and the one announced to the server (internal/versao)
// have to be the same text: the server offers this agent only the update of the platform it announced.
func TestAPlataformaDoManifestoEADoRegistroSaoAMesma(t *testing.T) {
	if atualizacao.PlataformaWindows != versao.Plataforma() {
		t.Errorf("manifesto: %q, registro: %q", atualizacao.PlataformaWindows, versao.Plataforma())
	}
}
