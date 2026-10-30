package nucleo

import (
	"bytes"
	"compress/gzip"
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/servidor"
)

const conteudoDoNfo = "<?xml version=\"1.0\"?>\n<MsInfo>programas, processos e variaveis: dados que nunca vao para o diario</MsInfo>\n"

// rodarNfo runs the action cycle with a fake server and a fake executor, and a .nfo file that the "executor" already made.
func rodarNfo(t *testing.T, srv *servidorDeAcoesFalso, ex *executorFalso, comArquivo bool) (*ambiente, string) {
	t.Helper()
	pasta := t.TempDir()
	caminho := filepath.Join(pasta, "nfo", idAcao+".nfo")
	if comArquivo {
		if err := os.MkdirAll(filepath.Dir(caminho), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(caminho, []byte(conteudoDoNfo), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	a, ctx := novoAmbiente(t, novoServidor(), t.TempDir(), 1_000_000)
	ctx, cancelar := context.WithCancel(ctx)
	t.Cleanup(cancelar)
	srv.cancelar = cancelar
	a.ag.Acoes = ConfigAcoes{
		Ativa: true, Servidor: srv, Iniciar: ex.iniciar, LerResultado: ex.ler,
		CaminhoDoNfo: func(id string) (string, error) { return acoes.CaminhoDoNfo(pasta, id) },
	}
	feito := make(chan struct{})
	go func() {
		a.ag.cicloAcoes(ctx, tokenA)
		close(feito)
	}()
	select {
	case <-feito:
	case <-time.After(15 * time.Second):
		t.Fatal("o ciclo de ações não terminou")
	}
	return a, caminho
}

func pedidoNfo() []servidor.RespostaAcoes {
	return umaAcao(acoes.Pedido{ID: idAcao, Acao: acoes.GerarNfo})
}

func geradoOK() *acoes.Resultado {
	return &acoes.Resultado{Resultado: acoes.ResultadoOK, Codigo: "gerado", Numeros: map[string]int64{"bytes": int64(len(conteudoDoNfo))}}
}

func descompactar(t *testing.T, gz []byte) string {
	t.Helper()
	r, err := gzip.NewReader(bytes.NewReader(gz))
	if err != nil {
		t.Fatalf("o envio não é gzip: %v", err)
	}
	b, err := io.ReadAll(r)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func existe(caminho string) bool { _, err := os.Stat(caminho); return err == nil }

func TestNfoFelizGeraCompactaEnviaEApagaOsDoisArquivos(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: pedidoNfo()}
	ex := &executorFalso{resultado: geradoOK()}
	a, caminho := rodarNfo(t, srv, ex, true)
	if len(srv.enviados) != 1 || descompactar(t, srv.enviados[0]) != conteudoDoNfo {
		t.Fatalf("o servidor devia receber o gzip do arquivo, recebeu %d envios", len(srv.enviados))
	}
	if len(srv.relatos) != 1 {
		t.Fatalf("relatos: %+v", srv.relatos)
	}
	r := srv.relatos[0]
	if r.Resultado != acoes.ResultadoOK || r.Codigo != "enviado" || r.Numeros["bytes"] != int64(len(conteudoDoNfo)) || r.Numeros["bytesCompactados"] <= 0 {
		t.Errorf("relato: %+v", r)
	}
	if existe(caminho) || existe(caminho+".gz") {
		t.Error("o .nfo e o .gz têm de ser apagados da máquina depois do envio")
	}
	for _, proibido := range []string{conteudoDoNfo[:20], "dados que nunca", caminho, filepath.Dir(caminho)} {
		if strings.Contains(a.log.String(), proibido) {
			t.Errorf("o diário não pode ter o conteúdo nem o caminho (%q): %s", proibido, a.log.String())
		}
	}
}

func TestNfoJaEnviadoPeloServidorContaComoEnviado(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: pedidoNfo(), errEnvio: []error{servidor.ErrNfoJaEnviado}}
	_, caminho := rodarNfo(t, srv, &executorFalso{resultado: geradoOK()}, true)
	if len(srv.relatos) != 1 || srv.relatos[0].Resultado != acoes.ResultadoOK || srv.relatos[0].Codigo != "enviado" {
		t.Errorf("relatos: %+v", srv.relatos)
	}
	if existe(caminho) {
		t.Error("o arquivo tem de sair da máquina")
	}
}

func TestNfoTentaTresVezesEDepoisFalhaApagandoOArquivo(t *testing.T) {
	falha := &servidor.ErroServidor{Status: 503}
	srv := &servidorDeAcoesFalso{roteiro: pedidoNfo(), errEnvio: []error{falha, falha, falha, falha}}
	_, caminho := rodarNfo(t, srv, &executorFalso{resultado: geradoOK()}, true)
	if len(srv.enviados) != 3 {
		t.Errorf("devia tentar 3 vezes, tentou %d", len(srv.enviados))
	}
	if len(srv.relatos) != 1 || srv.relatos[0].Resultado != acoes.ResultadoFalhou || srv.relatos[0].Codigo != "envio" {
		t.Errorf("relatos: %+v", srv.relatos)
	}
	if existe(caminho) || existe(caminho+".gz") {
		t.Error("ao desistir, o arquivo tem de ser apagado da máquina")
	}
}

func TestNfoRecusaFinalDoServidorNaoTentaDeNovo(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: pedidoNfo(), errEnvio: []error{&servidor.ErroRecusado{Status: 404}}}
	_, caminho := rodarNfo(t, srv, &executorFalso{resultado: geradoOK()}, true)
	if len(srv.enviados) != 1 {
		t.Errorf("uma recusa final não se repete: %d envios", len(srv.enviados))
	}
	if len(srv.relatos) != 1 || srv.relatos[0].Codigo != "envio" || existe(caminho) {
		t.Errorf("relatos: %+v", srv.relatos)
	}
}

func TestNfoQuandoOExecutorFalhaNadaEEnviadoEOQueSobrouSai(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: pedidoNfo()}
	ex := &executorFalso{resultado: &acoes.Resultado{Resultado: acoes.ResultadoFalhou, Codigo: "msinfo"}}
	_, caminho := rodarNfo(t, srv, ex, true) // a partial file was left behind
	if len(srv.enviados) != 0 {
		t.Error("sem arquivo gerado não há envio")
	}
	if len(srv.relatos) != 1 || srv.relatos[0].Codigo != "msinfo" {
		t.Errorf("relatos: %+v", srv.relatos)
	}
	if existe(caminho) {
		t.Error("o arquivo parcial tem de ser apagado")
	}
}

func TestNfoSemOArquivoNaPastaFalhaSemEnviar(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: pedidoNfo()}
	rodarNfo(t, srv, &executorFalso{resultado: geradoOK()}, false)
	if len(srv.enviados) != 0 || len(srv.relatos) != 1 || srv.relatos[0].Resultado != acoes.ResultadoFalhou {
		t.Errorf("enviados %d, relatos %+v", len(srv.enviados), srv.relatos)
	}
}

func TestOutraAcaoNaoPassaPeloEnvio(t *testing.T) {
	srv := &servidorDeAcoesFalso{roteiro: umaAcao(acoes.Pedido{ID: idAcao, Acao: acoes.RedeDNS})}
	rodarNfo(t, srv, &executorFalso{resultado: ok()}, true)
	if len(srv.enviados) != 0 || len(srv.relatos) != 1 || srv.relatos[0].Codigo != "ok" {
		t.Errorf("enviados %d, relatos %+v", len(srv.enviados), srv.relatos)
	}
}

func TestOPrazoDoExecutorEMaiorSoParaOMsinfo(t *testing.T) {
	if prazoDoExecutor(acoes.GerarNfo) != 13*time.Minute {
		t.Errorf("gerar_nfo: %v", prazoDoExecutor(acoes.GerarNfo))
	}
	for _, a := range []string{acoes.RedeDNS, acoes.Reiniciar, acoes.LimparTemporarios} {
		if prazoDoExecutor(a) != 3*time.Minute {
			t.Errorf("%s: %v", a, prazoDoExecutor(a))
		}
	}
	// The executor gives up at 12 minutes (servico.LimiteDoMsinfo); the agent waits 13 so that the executor's own limit always wins.
	// The server calls an action lost at 15 minutes, so the wait itself must leave room for the sending.
	if prazoDoExecutor(acoes.GerarNfo) >= 14*time.Minute {
		t.Error("a espera do agente tem de ficar abaixo dos 14 minutos, para sobrar margem até os 15 do servidor")
	}
}
