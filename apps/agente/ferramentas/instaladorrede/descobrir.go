package instaladorrede

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// PortaWinRM is the HTTP port of PowerShell remoting.
const PortaWinRM = 5985

// Maquina is what the scan learns about one address. It only tries to open the TCP port: it reads nothing from the machine.
type Maquina struct {
	IP          string
	Nome        string
	PortaAberta bool
}

// Descobrir tries to open the TCP port of each address (at most `simultaneas` at a time) and, for those that answer, asks the
// network's own name service for a name. One Maquina per address, in the order given.
func Descobrir(ctx context.Context, ips []string, porta int, tempo time.Duration, simultaneas int) []Maquina {
	if simultaneas < 1 {
		simultaneas = 32
	}
	r := make([]Maquina, len(ips))
	var espera sync.WaitGroup
	vaga := make(chan struct{}, simultaneas)
	for i, ip := range ips {
		r[i] = Maquina{IP: ip}
		espera.Add(1)
		vaga <- struct{}{}
		go func() {
			defer espera.Done()
			defer func() { <-vaga }()
			if ctx.Err() != nil {
				return
			}
			d := net.Dialer{Timeout: tempo}
			c, err := d.DialContext(ctx, "tcp", net.JoinHostPort(ip, strconv.Itoa(porta)))
			if err != nil {
				return
			}
			_ = c.Close()
			r[i].PortaAberta = true
			if nomes, err := net.LookupAddr(ip); err == nil && len(nomes) > 0 {
				r[i].Nome = strings.TrimSuffix(nomes[0], ".")
			}
		}()
	}
	espera.Wait()
	return r
}

// EscreverLog writes the local record of one run: one header line and one line per machine. It never holds the password, the code or
// the administrator's name (the line says who ran the tool by the name of the technician's own Windows account).
func EscreverLog(w io.Writer, tecnico string, quando time.Time, resultados []Resultado, p Pedido) error {
	segredos := segredosDe(p)
	segredos = append(segredos, p.Credencial.Usuario)
	if _, err := fmt.Fprintf(w, "%s lote tecnico=%s maquinas=%d\n", quando.UTC().Format(time.RFC3339), limpar(tecnico, segredos), len(resultados)); err != nil {
		return err
	}
	for _, r := range resultados {
		linha := fmt.Sprintf("%s maquina=%s resultado=%s detalhe=%s\n", quando.UTC().Format(time.RFC3339), r.IP, r.Estado, limpar(strings.ReplaceAll(r.Detalhe, "\n", " "), segredos))
		if _, err := io.WriteString(w, linha); err != nil {
			return err
		}
	}
	return nil
}

// ProcessoLocal runs programs of this computer with os/exec.
type ProcessoLocal struct{}

func (ProcessoLocal) Executar(ctx context.Context, programa string, args []string, env []string, stdin string) (string, error) {
	cmd := exec.CommandContext(ctx, programa, args...)
	cmd.Env = append(cmd.Environ(), env...)
	cmd.Stdin = strings.NewReader(stdin)
	var saida bytes.Buffer
	cmd.Stdout = &saida
	cmd.Stderr = &saida
	err := cmd.Run()
	return saida.String(), err
}
