package nucleo

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/servidor"
)

// The wallpaper (2026-11-06): the core downloads and CHECKS the picture before the executor is started, and the executor only starts when
// the picture is exactly what the server announced (size, SHA-256 and format).

var jpegDeTeste = append([]byte{0xFF, 0xD8, 0xFF, 0xE0}, []byte(strings.Repeat("imagem-de-teste-", 20))...)

func somaDe(b []byte) string { s := sha256.Sum256(b); return hex.EncodeToString(s[:]) }

func pedidoDePapel(conteudo []byte) acoes.Pedido {
	return acoes.Pedido{ID: idAcao, Acao: acoes.PapelDeParedeAplicar, Estilo: "preencher", ImagemSHA256: somaDe(conteudo), ImagemTamanho: int64(len(conteudo))}
}

// imagemFalsa is what the server sends for the picture of an action.
type imagemFalsa struct {
	conteudo []byte
	erro     error
	baixou   int
	ids      []string
}

func (i *imagemFalsa) baixar(_ context.Context, _, _, id string, limite int64, consumir func(io.Reader) error) error {
	i.baixou++
	i.ids = append(i.ids, id)
	if i.erro != nil {
		return i.erro
	}
	b := i.conteudo
	if int64(len(b)) > limite+1 {
		b = b[:limite+1]
	}
	return consumir(strings.NewReader(string(b)))
}

type servidorComImagem struct {
	*servidorDeAcoesFalso
	imagem *imagemFalsa
}

func (s *servidorComImagem) ImagemDaAcao(ctx context.Context, token, imp, id string, limite int64, consumir func(io.Reader) error) error {
	return s.imagem.baixar(ctx, token, imp, id, limite, consumir)
}

// rodarPapel runs the action loop with a folder for the pictures; `aoIniciar` sees the folder at the moment the executor starts.
func rodarPapel(t *testing.T, p acoes.Pedido, img *imagemFalsa, ex *executorFalso, aoIniciar func(pasta string)) (*servidorComImagem, string) {
	t.Helper()
	pasta := t.TempDir()
	base := &servidorDeAcoesFalso{roteiro: umaAcao(p)}
	srv := &servidorComImagem{servidorDeAcoesFalso: base, imagem: img}
	a, ctx := novoAmbiente(t, novoServidor(), t.TempDir(), 1_000_000)
	ctx, cancelar := context.WithCancel(ctx)
	t.Cleanup(cancelar)
	base.cancelar = cancelar
	iniciar := ex.iniciar
	a.ag.Acoes = ConfigAcoes{
		Ativa: true, Servidor: srv,
		Iniciar: func(args []string) error {
			if aoIniciar != nil {
				aoIniciar(pasta)
			}
			return iniciar(args)
		},
		LerResultado:  ex.ler,
		PastaDePapeis: func() string { return pasta },
	}
	feito := make(chan struct{})
	go func() {
		a.ag.cicloAcoes(ctx, tokenA)
		close(feito)
	}()
	select {
	case <-feito:
	case <-time.After(10 * time.Second):
		t.Fatal("o ciclo de ações não terminou")
	}
	return srv, pasta
}

func TestAImagemIntegraVaiParaOExecutorEOArquivoSomeDepois(t *testing.T) {
	img := &imagemFalsa{conteudo: jpegDeTeste}
	ex := &executorFalso{resultado: &acoes.Resultado{Resultado: acoes.ResultadoOK, Codigo: "trocado"}}
	var viuOArquivo bool
	srv, pasta := rodarPapel(t, pedidoDePapel(jpegDeTeste), img, ex, func(pasta string) {
		b, err := os.ReadFile(filepath.Join(pasta, idAcao+".img"))
		viuOArquivo = err == nil && string(b) == string(jpegDeTeste)
	})
	if !viuOArquivo {
		t.Error("quando o executor começou, a imagem conferida tinha que estar na pasta, com o nome do id da ação")
	}
	quer := idAcao + " papel_de_parede_aplicar 0 preencher " + somaDe(jpegDeTeste) + " " + strconv.Itoa(len(jpegDeTeste))
	if len(ex.iniciou) != 1 || strings.Join(ex.iniciou[0], " ") != quer {
		t.Fatalf("o executor recebeu %v", ex.iniciou)
	}
	if len(img.ids) != 1 || img.ids[0] != idAcao {
		t.Errorf("a imagem foi pedida por %v", img.ids)
	}
	if len(srv.relatos) != 1 || srv.relatos[0].Codigo != "trocado" {
		t.Errorf("relato: %+v", srv.relatos)
	}
	if sobrou, _ := filepath.Glob(filepath.Join(pasta, "*")); len(sobrou) != 0 {
		t.Errorf("a pasta devia ficar vazia depois da ação, sobrou %v", sobrou)
	}
}

func TestImagemDiferenteDoAnunciadoNaoChegaAoExecutor(t *testing.T) {
	outra := append([]byte{0xFF, 0xD8, 0xFF, 0xE0}, []byte(strings.Repeat("outra-imagem-", 20))...)
	texto := []byte(strings.Repeat("isto não é uma imagem ", 10))
	casos := map[string]struct {
		anunciada []byte
		enviada   []byte
	}{
		"soma diferente":                 {jpegDeTeste, outra},
		"mais bytes que o anunciado":     {jpegDeTeste, append(append([]byte(nil), jpegDeTeste...), 'x')},
		"menos bytes que o anunciado":    {jpegDeTeste, jpegDeTeste[:len(jpegDeTeste)-1]},
		"formato falso com a soma certa": {texto, texto},
	}
	for nome, c := range casos {
		img := &imagemFalsa{conteudo: c.enviada}
		ex := &executorFalso{resultado: &acoes.Resultado{Resultado: acoes.ResultadoOK, Codigo: "trocado"}}
		srv, pasta := rodarPapel(t, pedidoDePapel(c.anunciada), img, ex, nil)
		if len(ex.iniciou) != 0 {
			t.Errorf("%s: o executor foi iniciado com %v", nome, ex.iniciou)
		}
		if len(srv.relatos) != 1 || srv.relatos[0].Resultado != acoes.ResultadoRecusada || srv.relatos[0].Codigo != "imagem_invalida" {
			t.Errorf("%s: relato %+v", nome, srv.relatos)
		}
		if sobrou, _ := filepath.Glob(filepath.Join(pasta, "*")); len(sobrou) != 0 {
			t.Errorf("%s: sobrou arquivo %v", nome, sobrou)
		}
	}
}

func TestQuedaNoDownloadDaImagemFalhaSemIniciarOExecutor(t *testing.T) {
	for nome, err := range map[string]error{
		"rede": errors.New("conexão caiu"), "404": &servidor.ErroRecusado{Status: 404},
	} {
		img := &imagemFalsa{conteudo: jpegDeTeste, erro: err}
		ex := &executorFalso{resultado: &acoes.Resultado{Resultado: acoes.ResultadoOK, Codigo: "trocado"}}
		srv, pasta := rodarPapel(t, pedidoDePapel(jpegDeTeste), img, ex, nil)
		if len(ex.iniciou) != 0 {
			t.Errorf("%s: executor iniciado", nome)
		}
		if len(srv.relatos) != 1 || srv.relatos[0].Resultado != acoes.ResultadoFalhou || srv.relatos[0].Codigo != "imagem_invalida" {
			t.Errorf("%s: relato %+v", nome, srv.relatos)
		}
		if sobrou, _ := filepath.Glob(filepath.Join(pasta, "*")); len(sobrou) != 0 {
			t.Errorf("%s: sobrou arquivo %v", nome, sobrou)
		}
	}
}

func TestLerOPapelNaoBaixaNadaEVaiComTresPalavras(t *testing.T) {
	img := &imagemFalsa{conteudo: jpegDeTeste}
	ex := &executorFalso{resultado: &acoes.Resultado{Resultado: acoes.ResultadoOK, Codigo: "lido", Detalhes: []string{"Tipo: imagem"}}}
	srv, _ := rodarPapel(t, acoes.Pedido{ID: idAcao, Acao: acoes.PapelDeParedeLer}, img, ex, nil)
	if img.baixou != 0 {
		t.Errorf("a leitura baixou %d imagens", img.baixou)
	}
	if len(ex.iniciou) != 1 || strings.Join(ex.iniciou[0], " ") != idAcao+" papel_de_parede_ler 0" {
		t.Errorf("o executor recebeu %v", ex.iniciou)
	}
	if len(srv.relatos) != 1 || len(srv.relatos[0].Detalhes) != 1 {
		t.Errorf("relato: %+v", srv.relatos)
	}
}

func TestPedidoDePapelForaDoFormatoNaoBaixaNada(t *testing.T) {
	ruim := pedidoDePapel(jpegDeTeste)
	ruim.Estilo = "girar"
	img := &imagemFalsa{conteudo: jpegDeTeste}
	ex := &executorFalso{resultado: &acoes.Resultado{Resultado: acoes.ResultadoOK, Codigo: "trocado"}}
	srv, _ := rodarPapel(t, ruim, img, ex, nil)
	if img.baixou != 0 || len(ex.iniciou) != 0 {
		t.Errorf("baixou %d, executor %v", img.baixou, ex.iniciou)
	}
	if len(srv.relatos) != 1 || srv.relatos[0].Resultado != acoes.ResultadoRecusada {
		t.Errorf("relato: %+v", srv.relatos)
	}
}
