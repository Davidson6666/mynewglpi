package nucleo

import (
	"errors"
	"os"
	"strings"
	"testing"

	"cybertec/agente/internal/pessoas"
	"cybertec/agente/internal/servidor"
)

// agenteRegistrado makes an agent that is enrolled and already works with the fake server.
func agenteRegistrado(t *testing.T, srv *servidorFalso, batimentos int) (*ambiente, func()) {
	t.Helper()
	a, ctx := novoAmbiente(t, srv, t.TempDir(), batimentos)
	if err := a.ag.Registrar(ctx, codigoBom); err != nil {
		t.Fatal(err)
	}
	return a, func() { _ = a.ag.Executar(ctx) }
}

func TestAListaDePessoasVaiUmaVezSoEFicaMarcadaComoEnviada(t *testing.T) {
	srv := novoServidor()
	a, rodar := agenteRegistrado(t, srv, 5)
	lista := []pessoas.Pessoa{{Nome: "Maria da Silva", Setor: "Financeiro"}, {Nome: "João Souza"}}
	if err := pessoas.Salvar(a.caminhos.Pessoas, lista); err != nil {
		t.Fatal(err)
	}
	rodar()
	if len(srv.pessoasRecebidas) != 1 {
		t.Fatalf("o servidor recebeu %d vezes (devia ser uma só, mesmo com vários batimentos)", len(srv.pessoasRecebidas))
	}
	if got := srv.pessoasRecebidas[0]; len(got) != 2 || got[0] != lista[0] || got[1] != lista[1] {
		t.Errorf("recebeu %+v", got)
	}
	if a.estado(t).PessoasEnviadas != pessoas.Impressao(lista) {
		t.Errorf("a impressão da lista não ficou no estado: %q", a.estado(t).PessoasEnviadas)
	}
	if !strings.Contains(a.log.String(), "pessoas_ok") {
		t.Error("o diário devia dizer pessoas_ok")
	}
	// The diary and the state never carry a name.
	if strings.Contains(a.log.String(), "Maria") {
		t.Error("um nome foi para o diário")
	}
}

func TestSemArquivoDePessoasNadaVaiParaOServidor(t *testing.T) {
	srv := novoServidor()
	_, rodar := agenteRegistrado(t, srv, 3)
	rodar()
	if len(srv.pessoasRecebidas) != 0 {
		t.Errorf("o servidor recebeu %d vezes sem ninguém ter informado", len(srv.pessoasRecebidas))
	}
}

func TestUmaListaVaziaTambemEhEnviadaUmaVez(t *testing.T) {
	srv := novoServidor()
	a, rodar := agenteRegistrado(t, srv, 4)
	if err := pessoas.Salvar(a.caminhos.Pessoas, nil); err != nil {
		t.Fatal(err)
	}
	rodar()
	if len(srv.pessoasRecebidas) != 1 || len(srv.pessoasRecebidas[0]) != 0 {
		t.Errorf("recebido: %+v", srv.pessoasRecebidas)
	}
}

func TestFalhaDeRedeTentaDeNovoNoProximoBatimento(t *testing.T) {
	srv := novoServidor()
	srv.respostasPessoas = []error{&servidor.ErroRede{Causa: errors.New("sem rede")}, nil}
	a, rodar := agenteRegistrado(t, srv, 5)
	lista := []pessoas.Pessoa{{Nome: "Maria da Silva"}}
	if err := pessoas.Salvar(a.caminhos.Pessoas, lista); err != nil {
		t.Fatal(err)
	}
	rodar()
	if len(srv.pessoasRecebidas) != 2 {
		t.Fatalf("devia tentar duas vezes (falhou, deu certo): %d", len(srv.pessoasRecebidas))
	}
	if a.estado(t).PessoasEnviadas != pessoas.Impressao(lista) {
		t.Error("depois do sucesso a lista devia estar marcada como enviada")
	}
	if !strings.Contains(a.log.String(), "pessoas_falhou") {
		t.Error("o diário devia dizer pessoas_falhou")
	}
}

func TestRespostaFinalDoServidorParaDeTentarComEssaLista(t *testing.T) {
	for _, status := range []int{409, 422} {
		srv := novoServidor()
		srv.respostasPessoas = []error{&servidor.ErroRecusado{Status: status, Mensagem: "x"}}
		a, rodar := agenteRegistrado(t, srv, 5)
		lista := []pessoas.Pessoa{{Nome: "Maria da Silva"}}
		if err := pessoas.Salvar(a.caminhos.Pessoas, lista); err != nil {
			t.Fatal(err)
		}
		rodar()
		if len(srv.pessoasRecebidas) != 1 {
			t.Errorf("%d: tentou %d vezes (a resposta é final para esta lista)", status, len(srv.pessoasRecebidas))
		}
		if a.estado(t).PessoasEnviadas != pessoas.Impressao(lista) {
			t.Errorf("%d: devia marcar a lista para não insistir", status)
		}
		if !strings.Contains(a.log.String(), "pessoas_recusadas") {
			t.Errorf("%d: o diário devia dizer pessoas_recusadas", status)
		}
	}
}

func TestUmaListaNovaVaiDeNovoMesmoDepoisDeUmaEnviadaEUmaReinicializacao(t *testing.T) {
	srv := novoServidor()
	pasta := t.TempDir()
	a, ctx := novoAmbiente(t, srv, pasta, 3)
	if err := a.ag.Registrar(ctx, codigoBom); err != nil {
		t.Fatal(err)
	}
	if err := pessoas.Salvar(a.caminhos.Pessoas, []pessoas.Pessoa{{Nome: "Primeira Lista"}}); err != nil {
		t.Fatal(err)
	}
	_ = a.ag.Executar(ctx)
	if len(srv.pessoasRecebidas) != 1 {
		t.Fatalf("primeira: %d", len(srv.pessoasRecebidas))
	}
	// A new run of the same agent (a restart): the first list is remembered as sent, so it does not go again; the second one does.
	if err := pessoas.Salvar(a.caminhos.Pessoas, []pessoas.Pessoa{{Nome: "Segunda Lista"}}); err != nil {
		t.Fatal(err)
	}
	b, ctx2 := novoAmbiente(t, srv, pasta, 3)
	_ = b.ag.Executar(ctx2)
	if len(srv.pessoasRecebidas) != 2 || srv.pessoasRecebidas[1][0].Nome != "Segunda Lista" {
		t.Errorf("recebido: %+v", srv.pessoasRecebidas)
	}
	// And a restart with the SAME list sends nothing more.
	c, ctx3 := novoAmbiente(t, srv, pasta, 3)
	_ = c.ag.Executar(ctx3)
	if len(srv.pessoasRecebidas) != 2 {
		t.Errorf("a mesma lista foi enviada de novo: %d", len(srv.pessoasRecebidas))
	}
}

func TestArquivoDePessoasInvalidoNaoEhEnviadoEFicaNoDiario(t *testing.T) {
	srv := novoServidor()
	a, rodar := agenteRegistrado(t, srv, 3)
	if err := os.WriteFile(a.caminhos.Pessoas, []byte(`{"pessoas":[{"nome":"A"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	rodar()
	if len(srv.pessoasRecebidas) != 0 {
		t.Errorf("enviou uma lista que o servidor recusaria: %+v", srv.pessoasRecebidas)
	}
	if !strings.Contains(a.log.String(), "pessoas_arquivo_invalido") {
		t.Error("o diário devia dizer pessoas_arquivo_invalido")
	}
}
