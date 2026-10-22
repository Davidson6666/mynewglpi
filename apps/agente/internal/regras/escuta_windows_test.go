//go:build windows

package regras

import (
	"encoding/json"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

func caminhoDoGo(t *testing.T) string {
	t.Helper()
	if p, err := exec.LookPath("go"); err == nil {
		return p
	}
	p := filepath.Join(runtime.GOROOT(), "bin", "go.exe")
	if _, err := os.Stat(p); err != nil {
		t.Skip("não achei o compilador do Go para montar o programa")
	}
	return p
}

// linhasDoProcesso returns the netstat lines (TCP and UDP, IPv4 and IPv6) that belong to a PID.
func linhasDoProcesso(t *testing.T, pid int) []string {
	t.Helper()
	saida, err := exec.Command("netstat", "-ano").Output()
	if err != nil {
		t.Fatalf("netstat: %v", err)
	}
	var r []string
	for _, l := range strings.Split(string(saida), "\n") {
		campos := strings.Fields(l)
		if len(campos) >= 4 && (campos[0] == "TCP" || campos[0] == "UDP") && campos[len(campos)-1] == strconv.Itoa(pid) {
			r = append(r, strings.TrimSpace(l))
		}
	}
	return r
}

// The REAL program, started as a separate process, opens no port: no TCP in LISTENING and no UDP
// socket. It is idle (no token), which is also how a service waiting for its enrollment behaves.
func TestOProgramaRealNaoEscutaEmNenhumaPorta(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "agente.exe")
	build := exec.Command(caminhoDoGo(t), "build", "-trimpath", "-o", exe, "./cmd/agente")
	build.Dir = raiz
	build.Env = append(os.Environ(), "CGO_ENABLED=0", "GOTOOLCHAIN=local")
	if saida, err := build.CombinedOutput(); err != nil {
		t.Fatalf("montar: %v\n%s", err, saida)
	}
	pasta := filepath.Join(dir, "dados")
	cmd := exec.Command(exe, "executar", "--pasta", pasta, "--servidor", "https://127.0.0.1:9")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _, _ = cmd.Process.Wait() })

	// Wait for the agent to get to its idle state, then look at its sockets.
	var situacao string
	for i := 0; i < 40 && situacao == ""; i++ {
		time.Sleep(250 * time.Millisecond)
		if bruto, err := os.ReadFile(filepath.Join(pasta, "estado.json")); err == nil {
			var e struct {
				Situacao string `json:"situacao"`
			}
			_ = json.Unmarshal(bruto, &e)
			situacao = e.Situacao
		}
	}
	if situacao != "aguardando_registro" {
		t.Fatalf("o agente deveria estar aguardando registro, situação = %q", situacao)
	}
	time.Sleep(1500 * time.Millisecond)
	linhas := linhasDoProcesso(t, cmd.Process.Pid)
	for _, l := range linhas {
		t.Errorf("o processo do agente tem um socket: %s", l)
	}
	if len(linhas) == 0 {
		t.Logf("netstat: nenhum socket (TCP ou UDP) do PID %d", cmd.Process.Pid)
	}
}

// Positive control: the detector above does see a socket when there is one. Without this, "no
// socket found" could just mean that the parsing of netstat is wrong.
func TestODetectorDeSocketsEnxergaUmaPortaAberta(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	linhas := linhasDoProcesso(t, os.Getpid())
	achou := false
	for _, x := range linhas {
		if strings.Contains(x, "LISTENING") && strings.Contains(x, l.Addr().String()) {
			achou = true
		}
	}
	if !achou {
		t.Fatalf("o detector não viu a porta %s aberta por este processo: %v", l.Addr(), linhas)
	}
}
