package nucleo

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"cybertec/agente/internal/servidor"
)

const (
	linkNovo     = "https://glpi.exemplo.com.br/pc#token=NovoNovoNovoNovoNovoNovoNovoNovo0123456789"
	atalhoVazio  = "[InternetShortcut]\r\nURL=https://glpi.exemplo.com.br/pc\r\nIconIndex=0\r\n"
	atalhoCaduco = "[InternetShortcut]\r\nURL=https://glpi.exemplo.com.br/pc#token=VelhoVelhoVelhoVelhoVelhoVelhoVelho0123\r\nIconIndex=0\r\n"
	atalhoAntigo = "[InternetShortcut]\r\nURL=https://glpi.exemplo.com.br/meus-chamados/novo?maquina=1c337c5b-789d-4b2f-8bfe-784851aba397\r\nIconIndex=0\r\n"
)

type servidorDeLink struct {
	mu          sync.Mutex
	pedidos     int
	tokens      []string
	impressoes  []string
	hostsExtras [][]string
	erro        error
}

func (s *servidorDeLink) LinkPc(_ context.Context, token, impressao string, hostsExtras ...string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pedidos++
	s.tokens = append(s.tokens, token)
	s.impressoes = append(s.impressoes, impressao)
	s.hostsExtras = append(s.hostsExtras, hostsExtras)
	if s.erro != nil {
		return "", s.erro
	}
	return linkNovo, nil
}

func (s *servidorDeLink) quantos() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pedidos
}

// atalhoDeTeste puts a shortcut file on a temporary "desktop" and wires the agent to it.
func atalhoDeTeste(t *testing.T, conteudo string, idade time.Duration) (*ambiente, *servidorDeLink, string) {
	t.Helper()
	a, _ := novoAmbiente(t, novoServidor(), t.TempDir(), 1000)
	pasta := t.TempDir()
	caminho := filepath.Join(pasta, "Abrir chamado Cybertec.url")
	if conteudo != "" {
		if err := os.WriteFile(caminho, []byte(conteudo), 0o600); err != nil {
			t.Fatal(err)
		}
		antes := time.Now().Add(-idade)
		if err := os.Chtimes(caminho, antes, antes); err != nil {
			t.Fatal(err)
		}
	}
	icone := filepath.Join(pasta, "cybertec.ico")
	if err := os.WriteFile(icone, []byte("ico"), 0o600); err != nil {
		t.Fatal(err)
	}
	srv := &servidorDeLink{}
	a.ag.AtalhoPc = ConfigAtalhoPc{
		Servidor:        srv,
		HostsExtras:     []string{"portal.exemplo.com.br"},
		CaminhoDoAtalho: func() (string, error) { return caminho, nil },
		CaminhoDoIcone:  func() string { return icone },
	}
	return a, srv, caminho
}

func lido(t *testing.T, caminho string) string {
	t.Helper()
	b, err := os.ReadFile(caminho)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func renovar(a *ambiente) string {
	var ultimo string
	a.ag.renovarAtalhoPc(context.Background(), "token-do-agente", &ultimo)
	return ultimo
}

func TestAtalhoSoComAPaginaDeEntradaGanhaOLinkComAIdentidadeDoAgente(t *testing.T) {
	a, srv, caminho := atalhoDeTeste(t, atalhoVazio, 0)
	renovar(a)
	got := lido(t, caminho)
	if !strings.Contains(got, "URL="+linkNovo+"\r\n") || !strings.Contains(got, "IconFile=") {
		t.Errorf("atalho: %q", got)
	}
	if srv.quantos() != 1 || srv.tokens[0] != "token-do-agente" || len(srv.impressoes[0]) != 64 || len(srv.hostsExtras[0]) != 1 {
		t.Errorf("pedido ao servidor: %v %v %v", srv.tokens, srv.impressoes, srv.hostsExtras)
	}
	if strings.Contains(a.log.String(), "NovoNovo") || strings.Contains(a.log.String(), "token-do-agente") {
		t.Errorf("o diário não pode ter o link nem o token: %s", a.log.String())
	}
}

func TestLinkRecenteNaoEPedidoDeNovoELinkVelhoEhRenovado(t *testing.T) {
	a, srv, caminho := atalhoDeTeste(t, atalhoCaduco, time.Minute)
	renovar(a)
	if srv.quantos() != 0 || !strings.Contains(lido(t, caminho), "VelhoVelho") {
		t.Errorf("link de 1 minuto devia ficar: pedidos=%d", srv.quantos())
	}
	// Written a while ago (the file's own time survives a restart of the service): renewed.
	velho := time.Now().Add(-(RenovarDoAtalho + time.Minute))
	if err := os.Chtimes(caminho, velho, velho); err != nil {
		t.Fatal(err)
	}
	renovar(a)
	if srv.quantos() != 1 || !strings.Contains(lido(t, caminho), "NovoNovo") {
		t.Errorf("link velho devia ser trocado: pedidos=%d %q", srv.quantos(), lido(t, caminho))
	}
}

func TestOServicoSoMexeNoAtalhoDoComputador(t *testing.T) {
	// No shortcut at all: it is never created here.
	a, srv, caminho := atalhoDeTeste(t, "", 0)
	renovar(a)
	if _, err := os.Stat(caminho); err == nil || srv.quantos() != 0 {
		t.Errorf("sem atalho, nada a fazer: pedidos=%d", srv.quantos())
	}
	// The old shortcut (sign-in portal) and any other file with that name stay exactly as they are.
	for _, conteudo := range []string{atalhoAntigo, "MZ\x90\x00 não é um atalho", "[InternetShortcut]\r\nURL=http://x/pc\r\n"} {
		a, srv, caminho := atalhoDeTeste(t, conteudo, time.Hour)
		renovar(a)
		if lido(t, caminho) != conteudo || srv.quantos() != 0 {
			t.Errorf("%q devia ficar como estava (pedidos=%d)", conteudo, srv.quantos())
		}
	}
}

func TestSeOServidorRecusaOAtalhoFicaComoEstaEODiarioDizUmaVezSo(t *testing.T) {
	a, srv, caminho := atalhoDeTeste(t, atalhoVazio, 0)
	srv.erro = &servidor.ErroRecusado{Status: 409, Mensagem: "interno-409"}
	var ultimo string
	for i := 0; i < 5; i++ {
		a.ag.renovarAtalhoPc(context.Background(), "t", &ultimo)
	}
	if lido(t, caminho) != atalhoVazio {
		t.Error("o atalho não pode mudar quando o servidor recusa")
	}
	if n := strings.Count(a.log.String(), "atalho_pc_recusado"); n != 1 {
		t.Errorf("o diário devia dizer uma vez só, disse %d: %s", n, a.log.String())
	}
	// It comes back: the link is written and the diary says so.
	srv.erro = nil
	a.ag.renovarAtalhoPc(context.Background(), "t", &ultimo)
	if !strings.Contains(lido(t, caminho), "NovoNovo") || !strings.Contains(a.log.String(), "atalho_pc_voltou") {
		t.Errorf("devia voltar a funcionar: %q / %s", lido(t, caminho), a.log.String())
	}
	srv.erro = errors.New("dial tcp: no such host")
	if err := os.Chtimes(caminho, time.Now().Add(-time.Hour), time.Now().Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	a.ag.renovarAtalhoPc(context.Background(), "t", &ultimo)
	if !strings.Contains(a.log.String(), "atalho_pc_falhou") || strings.Contains(a.log.String(), "no such host") {
		t.Errorf("o diário diz o tipo do erro, nunca o texto: %s", a.log.String())
	}
}

func TestSemConfiguracaoOCicloDoAtalhoSaiNaHora(t *testing.T) {
	a, ctx := novoAmbiente(t, novoServidor(), t.TempDir(), 1000)
	feito := make(chan struct{})
	go func() { a.ag.cicloAtalhoPc(ctx, "t"); close(feito) }()
	select {
	case <-feito:
	case <-time.After(2 * time.Second):
		t.Error("sem configuração devia sair na hora")
	}
}

func TestOCicloDoAtalhoParaComOContexto(t *testing.T) {
	a, srv, caminho := atalhoDeTeste(t, atalhoVazio, 0)
	a.ag.AtalhoPc.Periodo = 10 * time.Millisecond
	ctx, parar := context.WithCancel(context.Background())
	feito := make(chan struct{})
	go func() { a.ag.cicloAtalhoPc(ctx, "t"); close(feito) }()
	for i := 0; i < 100 && !strings.Contains(lido(t, caminho), "NovoNovo"); i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if !strings.Contains(lido(t, caminho), "NovoNovo") {
		t.Fatal("o ciclo devia ter posto o link")
	}
	parar()
	select {
	case <-feito:
	case <-time.After(3 * time.Second):
		t.Error("o ciclo não parou com o contexto")
	}
	_ = srv
}

func TestSeOServicoNaoConseguirGravarOAtalhoODiarioDizUmaVezESemCriarArquivoNaPasta(t *testing.T) {
	a, srv, caminho := atalhoDeTeste(t, atalhoVazio, 0)
	// Read-only: the service may read the file but not write it (what happened on a real machine, where the folder and the file did not
	// name its account).
	if err := os.Chmod(caminho, 0o400); err != nil {
		t.Fatal(err)
	}
	var ultimo string
	for i := 0; i < 4; i++ {
		if !a.ag.renovarAtalhoPc(context.Background(), "t", &ultimo) {
			t.Error("falha de gravação deve pedir espera maior")
		}
	}
	if n := strings.Count(a.log.String(), "atalho_pc_nao_gravou"); n != 1 {
		t.Errorf("o diário devia dizer uma vez só, disse %d: %s", n, a.log.String())
	}
	if lido(t, caminho) != atalhoVazio {
		t.Error("o atalho não pode mudar quando a gravação falha")
	}
	if _, err := os.Stat(caminho + ".tmp"); err == nil {
		t.Error("o serviço não cria arquivo na pasta da área de trabalho pública")
	}
	_ = srv
}

func TestDepoisDeUmaFalhaOCicloEsperaMaisAntesDePedirOutroLink(t *testing.T) {
	a, srv, _ := atalhoDeTeste(t, atalhoVazio, 0)
	srv.erro = &servidor.ErroRecusado{Status: 409, Mensagem: "x"}
	a.ag.AtalhoPc.Periodo = 5 * time.Millisecond
	a.ag.AtalhoPc.AposFalha = time.Hour
	ctx, parar := context.WithCancel(context.Background())
	feito := make(chan struct{})
	go func() { a.ag.cicloAtalhoPc(ctx, "t"); close(feito) }()
	time.Sleep(300 * time.Millisecond)
	parar()
	<-feito
	// Without the wait it would have asked dozens of times and eaten the server's limit of links per hour.
	if n := srv.quantos(); n != 1 {
		t.Errorf("depois de uma falha devia esperar, mas pediu %d vezes", n)
	}
}

func TestSemSucessoOuArquivoAusenteNaoViraFalha(t *testing.T) {
	a, srv, _ := atalhoDeTeste(t, "", 0)
	var ultimo string
	if a.ag.renovarAtalhoPc(context.Background(), "t", &ultimo) || ultimo != "" || srv.quantos() != 0 {
		t.Errorf("sem arquivo não é falha nem aviso: %q", ultimo)
	}
	a, _, _ = atalhoDeTeste(t, atalhoVazio, 0)
	if a.ag.renovarAtalhoPc(context.Background(), "t", &ultimo) {
		t.Error("renovar com sucesso não é falha")
	}
}
