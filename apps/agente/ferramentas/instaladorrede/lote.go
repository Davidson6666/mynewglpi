package instaladorrede

import (
	"context"
	"errors"
	"sort"
	"strings"
	"sync"
	"time"
)

// Credencial is the administrator account typed by the technician for ONE run. It lives in memory only: never in a file, never in a log.
type Credencial struct {
	Usuario string
	Senha   string
}

// Pedido is what one remote installation needs.
type Pedido struct {
	IP         string
	Credencial Credencial
	// Codigo is the deployment code (IMPL-...) of the customer.
	Codigo string
}

// Instalador runs the silent installation on one machine. The real one talks WinRM; tests use a fake.
type Instalador interface {
	Instalar(ctx context.Context, p Pedido) (detalhe string, err error)
}

type Estado string

const (
	EstadoInstalada    Estado = "instalada"
	EstadoFalhou       Estado = "falhou"
	EstadoNaoExecutada Estado = "nao_executada"
)

// Resultado is one line of the report. Detalhe never holds the password nor the code.
type Resultado struct {
	IP      string
	Estado  Estado
	Detalhe string
}

type Opcoes struct {
	// Simultaneas is how many machines are installed at the same time (default 4).
	Simultaneas int
	// TempoPorMaquina is the limit for one machine (default 10 minutes).
	TempoPorMaquina time.Duration
}

func (o Opcoes) simultaneas() int {
	if o.Simultaneas > 0 {
		return o.Simultaneas
	}
	return 4
}

func (o Opcoes) tempo() time.Duration {
	if o.TempoPorMaquina > 0 {
		return o.TempoPorMaquina
	}
	return 10 * time.Minute
}

// segredosDe lists every form in which the password and the code could show up in a text, longest first so that a long form is
// removed whole before a shorter piece of it.
func segredosDe(p Pedido) []string {
	var l []string
	add := func(s string) {
		if len(s) >= 4 {
			l = append(l, s)
		}
	}
	add(p.Credencial.Senha)
	add(p.Codigo)
	semTracos := strings.NewReplacer("-", "", " ", "").Replace(p.Codigo)
	add(semTracos)
	add(strings.TrimPrefix(strings.ToUpper(semTracos), "IMPL"))
	sort.Slice(l, func(i, j int) bool { return len(l[i]) > len(l[j]) })
	return l
}

func limpar(texto string, segredos []string) string {
	for _, s := range segredos {
		texto = strings.ReplaceAll(texto, s, "[oculto]")
	}
	return texto
}

// Rodar installs on every address (repeated ones once), at most Simultaneas at a time, and returns one Resultado per address in the
// order asked. What was still waiting when ctx ended comes back as EstadoNaoExecutada.
func Rodar(ctx context.Context, ips []string, inst Instalador, base Pedido, op Opcoes) []Resultado {
	vistos := map[string]bool{}
	var unicos []string
	for _, ip := range ips {
		if !vistos[ip] {
			vistos[ip] = true
			unicos = append(unicos, ip)
		}
	}
	resultados := make([]Resultado, len(unicos))
	segredos := segredosDe(base)
	fila := make(chan int)
	var espera sync.WaitGroup
	for w := 0; w < op.simultaneas(); w++ {
		espera.Add(1)
		go func() {
			defer espera.Done()
			for i := range fila {
				resultados[i] = uma(ctx, unicos[i], inst, base, op, segredos)
			}
		}()
	}
	for i := range unicos {
		fila <- i
	}
	close(fila)
	espera.Wait()
	return resultados
}

func uma(ctx context.Context, ip string, inst Instalador, base Pedido, op Opcoes, segredos []string) Resultado {
	if ctx.Err() != nil {
		return Resultado{IP: ip, Estado: EstadoNaoExecutada, Detalhe: "cancelado antes de começar"}
	}
	p := base
	p.IP = ip
	cx, parar := context.WithTimeout(ctx, op.tempo())
	defer parar()
	detalhe, err := inst.Instalar(cx, p)
	if err != nil {
		texto := err.Error()
		switch {
		case ctx.Err() != nil:
			texto = "cancelado durante a instalação"
		case errors.Is(err, context.DeadlineExceeded) || cx.Err() != nil:
			texto = "tempo esgotado (" + op.tempo().String() + ")"
		}
		return Resultado{IP: ip, Estado: EstadoFalhou, Detalhe: limpar(texto, segredos)}
	}
	return Resultado{IP: ip, Estado: EstadoInstalada, Detalhe: limpar(detalhe, segredos)}
}
