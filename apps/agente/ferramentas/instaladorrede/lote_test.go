package instaladorrede

import (
	"context"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// instaladorFalso is the remote side in tests: it answers per IP, counts how many run at the same time and keeps what it received.
type instaladorFalso struct {
	mu         sync.Mutex
	respostas  map[string]error
	detalhes   map[string]string
	recebido   []Pedido
	atual, max int32
	espera     time.Duration
}

func (f *instaladorFalso) Instalar(ctx context.Context, p Pedido) (string, error) {
	n := atomic.AddInt32(&f.atual, 1)
	for {
		m := atomic.LoadInt32(&f.max)
		if n <= m || atomic.CompareAndSwapInt32(&f.max, m, n) {
			break
		}
	}
	defer atomic.AddInt32(&f.atual, -1)
	f.mu.Lock()
	f.recebido = append(f.recebido, p)
	f.mu.Unlock()
	if f.espera > 0 {
		select {
		case <-time.After(f.espera):
		case <-ctx.Done():
			return "", ctx.Err()
		}
	}
	return f.detalhes[p.IP], f.respostas[p.IP]
}

func pedidoBase() Pedido {
	return Pedido{Credencial: Credencial{Usuario: "admin-local", Senha: "S3nh@-Do-Admin"}, Codigo: "IMPL-AAAA-BBBB-CCCC-DDDD"}
}

func TestLoteDevolveUmResultadoPorMaquinaNaOrdemPedida(t *testing.T) {
	f := &instaladorFalso{
		respostas: map[string]error{"10.0.0.2": errors.New("acesso negado")},
		detalhes:  map[string]string{"10.0.0.1": "instalado"},
	}
	ips := []string{"10.0.0.1", "10.0.0.2", "10.0.0.3"}
	r := Rodar(context.Background(), ips, f, pedidoBase(), Opcoes{Simultaneas: 2})
	if len(r) != 3 {
		t.Fatalf("esperava 3 resultados, veio %d", len(r))
	}
	for i, ip := range ips {
		if r[i].IP != ip {
			t.Errorf("posição %d: %s, esperava %s", i, r[i].IP, ip)
		}
	}
	if r[0].Estado != EstadoInstalada || r[1].Estado != EstadoFalhou || r[2].Estado != EstadoInstalada {
		t.Errorf("estados: %v %v %v", r[0].Estado, r[1].Estado, r[2].Estado)
	}
	if !strings.Contains(r[1].Detalhe, "acesso negado") {
		t.Errorf("o motivo da falha tem de aparecer: %q", r[1].Detalhe)
	}
}

func TestLoteRespeitaOLimiteDeSimultaneas(t *testing.T) {
	f := &instaladorFalso{espera: 30 * time.Millisecond}
	var ips []string
	for i := 1; i <= 12; i++ {
		ips = append(ips, "10.0.1."+itoa(i))
	}
	Rodar(context.Background(), ips, f, pedidoBase(), Opcoes{Simultaneas: 3})
	if f.max > 3 {
		t.Errorf("rodaram %d ao mesmo tempo, o limite era 3", f.max)
	}
	if f.max < 2 {
		t.Errorf("devia usar a concorrência pedida, usou %d", f.max)
	}
}

func itoa(n int) string {
	s := ""
	for n > 0 {
		s = string(rune('0'+n%10)) + s
		n /= 10
	}
	return s
}

func TestLoteNuncaDeixaSenhaNemCodigoNoRelatorio(t *testing.T) {
	p := pedidoBase()
	f := &instaladorFalso{
		respostas: map[string]error{"10.0.0.9": errors.New("falhou com a senha " + p.Credencial.Senha + " e o código " + p.Codigo)},
		detalhes:  map[string]string{"10.0.0.8": "ok, código " + p.Codigo},
	}
	r := Rodar(context.Background(), []string{"10.0.0.8", "10.0.0.9"}, f, p, Opcoes{})
	for _, x := range r {
		for _, segredo := range []string{p.Credencial.Senha, p.Codigo, "AAAA-BBBB"} {
			if strings.Contains(x.Detalhe, segredo) {
				t.Errorf("o relatório de %s mostra um segredo (%q): %q", x.IP, segredo, x.Detalhe)
			}
		}
	}
}

func TestLoteCancelamentoMarcaOQueNaoRodou(t *testing.T) {
	f := &instaladorFalso{espera: 200 * time.Millisecond}
	ctx, cancelar := context.WithCancel(context.Background())
	go func() { time.Sleep(40 * time.Millisecond); cancelar() }()
	ips := []string{"10.0.2.1", "10.0.2.2", "10.0.2.3", "10.0.2.4", "10.0.2.5", "10.0.2.6"}
	r := Rodar(ctx, ips, f, pedidoBase(), Opcoes{Simultaneas: 1})
	if len(r) != len(ips) {
		t.Fatalf("cada máquina precisa de um resultado: %d", len(r))
	}
	naoRodou := 0
	for _, x := range r {
		if x.Estado == EstadoNaoExecutada {
			naoRodou++
		}
	}
	if naoRodou == 0 {
		t.Error("o que ficou na fila depois do cancelamento deve vir como não executada")
	}
	if r[len(r)-1].Estado == EstadoInstalada {
		t.Error("a última não pode ter sido instalada depois de cancelar")
	}
}

func TestLoteTiraEnderecosRepetidos(t *testing.T) {
	f := &instaladorFalso{}
	r := Rodar(context.Background(), []string{"10.0.3.1", "10.0.3.1", "10.0.3.2"}, f, pedidoBase(), Opcoes{})
	if len(r) != 2 || len(f.recebido) != 2 {
		t.Errorf("repetido não se instala duas vezes: %d resultados, %d chamadas", len(r), len(f.recebido))
	}
}

func TestLoteCadaMaquinaTemTempoLimite(t *testing.T) {
	f := &instaladorFalso{espera: 2 * time.Second}
	r := Rodar(context.Background(), []string{"10.0.4.1"}, f, pedidoBase(), Opcoes{TempoPorMaquina: 50 * time.Millisecond})
	if r[0].Estado != EstadoFalhou || !strings.Contains(strings.ToLower(r[0].Detalhe), "tempo") {
		t.Errorf("devia falhar por tempo: %v %q", r[0].Estado, r[0].Detalhe)
	}
}
