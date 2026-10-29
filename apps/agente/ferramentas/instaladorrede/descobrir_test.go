package instaladorrede

import (
	"bytes"
	"context"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestDescobrirMarcaSoQuemTemAPortaAberta(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			c.Close()
		}
	}()
	porta := l.Addr().(*net.TCPAddr).Port
	// 127.0.0.2 answers on Windows loopback too, but nothing listens there on this port.
	r := Descobrir(context.Background(), []string{"127.0.0.1", "127.0.0.2"}, porta, 300*time.Millisecond, 4)
	if len(r) != 2 {
		t.Fatalf("um resultado por endereço: %d", len(r))
	}
	if !r[0].PortaAberta {
		t.Error("127.0.0.1 tem a porta aberta")
	}
	if r[1].PortaAberta {
		t.Error("127.0.0.2 não escuta nesta porta")
	}
}

func TestDescobrirRespeitaOCancelamento(t *testing.T) {
	ctx, cancelar := context.WithCancel(context.Background())
	cancelar()
	r := Descobrir(ctx, []string{"10.255.255.1", "10.255.255.2"}, 5985, time.Second, 2)
	for _, m := range r {
		if m.PortaAberta {
			t.Error("cancelado não pode achar nada")
		}
	}
}

func TestLogLocalGuardaQuemQuandoOndeEOResultadoSemSegredo(t *testing.T) {
	var b bytes.Buffer
	p := pedidoBase()
	res := []Resultado{
		{IP: "10.0.0.1", Estado: EstadoInstalada, Detalhe: "instalada"},
		{IP: "10.0.0.2", Estado: EstadoFalhou, Detalhe: "acesso negado para " + p.Credencial.Senha},
	}
	agora := time.Date(2026, 10, 29, 14, 30, 0, 0, time.UTC)
	if err := EscreverLog(&b, "tecnico.david", agora, res, p); err != nil {
		t.Fatal(err)
	}
	log := b.String()
	for _, esperado := range []string{"2026-10-29T14:30:00Z", "tecnico.david", "10.0.0.1", "instalada", "10.0.0.2", "falhou"} {
		if !strings.Contains(log, esperado) {
			t.Errorf("o log devia ter %q: %s", esperado, log)
		}
	}
	for _, segredo := range []string{p.Credencial.Senha, p.Codigo, "AAAA-BBBB", p.Credencial.Usuario} {
		if strings.Contains(log, segredo) {
			t.Errorf("o log guardou %q", segredo)
		}
	}
	// One line per machine, plus one header of the run.
	if n := strings.Count(strings.TrimSpace(log), "\n") + 1; n != 3 {
		t.Errorf("esperava 3 linhas, veio %d: %s", n, log)
	}
}

func TestProcessoRealRodaProgramaLeEnvEStdin(t *testing.T) {
	out, err := ProcessoLocal{}.Executar(context.Background(), "powershell.exe",
		[]string{"-NoProfile", "-NonInteractive", "-Command", "-"},
		[]string{"CYBERTEC_TESTE=valor-" + strconv.Itoa(42)}, "Write-Output $env:CYBERTEC_TESTE\r\n")
	if err != nil {
		t.Skipf("PowerShell não disponível aqui: %v", err)
	}
	if !strings.Contains(out, "valor-42") {
		t.Errorf("o ambiente do filho não chegou: %q", out)
	}
}
