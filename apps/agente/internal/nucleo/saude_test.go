package nucleo

import (
	"context"
	"testing"
	"time"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/diario"
	"cybertec/agente/internal/inventario"
)

// executorDeSaudeFalso leaves a fresh reading some seconds after it is started (or never, or fails to start).
type executorDeSaudeFalso struct {
	relogio   *time.Time
	inicios   [][]string
	falhar    error
	demora    time.Duration
	nunca     bool
	leitura   *inventario.SaudePrivilegiada
	gravadoEm time.Time
	iniciouEm time.Time
}

func (e *executorDeSaudeFalso) iniciar(args []string) error {
	e.inicios = append(e.inicios, args)
	if e.falhar != nil {
		return e.falhar
	}
	e.iniciouEm = *e.relogio
	return nil
}

func (e *executorDeSaudeFalso) ler() (*inventario.SaudePrivilegiada, time.Time, bool) {
	if !e.iniciouEm.IsZero() && !e.nunca && e.relogio.Sub(e.iniciouEm) >= e.demora {
		e.gravadoEm = e.iniciouEm.Add(e.demora)
		e.iniciouEm = time.Time{}
	}
	if e.gravadoEm.IsZero() {
		return nil, time.Time{}, false
	}
	return e.leitura, e.gravadoEm, true
}

func agenteDeSaude(t *testing.T) (*Agente, *executorDeSaudeFalso, *time.Time) {
	t.Helper()
	relogio := time.Date(2026, 11, 5, 8, 0, 0, 0, time.UTC)
	sim := true
	ex := &executorDeSaudeFalso{relogio: &relogio, demora: 10 * time.Second,
		leitura: &inventario.SaudePrivilegiada{Discos: []inventario.DiscoSaude{{Nome: "Disco 0", FalhaPrevista: &sim}}}}
	d, err := diario.AbrirArquivo(t.TempDir() + "/agente.log")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Fechar() })
	a := &Agente{
		Diario: d,
		Saude:  ConfigSaude{Iniciar: ex.iniciar, Ler: ex.ler},
		Agora:  func() time.Time { return relogio },
		Esperar: func(ctx context.Context, dur time.Duration) error {
			relogio = relogio.Add(dur)
			return nil
		},
	}
	return a, ex, &relogio
}

func TestSemLeituraRecenteOAgentePedeAoExecutorEEspera(t *testing.T) {
	a, ex, _ := agenteDeSaude(t)
	sp := a.saudeDoExecutor()
	if sp == nil || len(sp.Discos) != 1 {
		t.Fatalf("devia trazer a leitura nova: %+v", sp)
	}
	if len(ex.inicios) != 1 {
		t.Fatalf("devia ligar o executor uma vez, ligou %d", len(ex.inicios))
	}
	if id, ok := acoes.EhLerSaude(ex.inicios[0]); !ok || !acoes.IDValido(id) {
		t.Fatalf("argumentos: %q", ex.inicios[0])
	}
}

func TestLeituraRecenteNaoLigaOExecutor(t *testing.T) {
	a, ex, relogio := agenteDeSaude(t)
	a.saudeDoExecutor()
	*relogio = relogio.Add(19 * time.Hour)
	if sp := a.saudeDoExecutor(); sp == nil {
		t.Fatal("a leitura de 19 horas atrás ainda vale")
	}
	if len(ex.inicios) != 1 {
		t.Fatalf("leitura recente não liga o executor de novo (%d)", len(ex.inicios))
	}
	*relogio = relogio.Add(2 * time.Hour)
	a.saudeDoExecutor()
	if len(ex.inicios) != 2 {
		t.Fatalf("passadas 20 horas, devia ler de novo (%d)", len(ex.inicios))
	}
}

func TestExecutorQueNaoRespondeNaoTravaEEsperaSeisHorasParaTentarDeNovo(t *testing.T) {
	a, ex, relogio := agenteDeSaude(t)
	ex.nunca = true
	inicio := *relogio
	if sp := a.saudeDoExecutor(); sp != nil {
		t.Fatal("sem leitura, sem saúde do executor")
	}
	if espera := relogio.Sub(inicio); espera > 3*time.Minute {
		t.Fatalf("esperou demais pelo executor: %v", espera)
	}
	*relogio = relogio.Add(time.Hour)
	a.saudeDoExecutor()
	if len(ex.inicios) != 1 {
		t.Fatal("uma hora depois de uma falha não tenta de novo")
	}
	*relogio = relogio.Add(6 * time.Hour)
	a.saudeDoExecutor()
	if len(ex.inicios) != 2 {
		t.Fatal("seis horas depois tenta de novo")
	}
}

func TestExecutorQueNaoIniciaUsaALeituraAntigaAteSeteDias(t *testing.T) {
	a, ex, relogio := agenteDeSaude(t)
	a.saudeDoExecutor()
	ex.falhar = acoes.ErrPedidoInvalido
	*relogio = relogio.Add(3 * 24 * time.Hour)
	if sp := a.saudeDoExecutor(); sp == nil {
		t.Fatal("com o executor fora, a leitura de 3 dias ainda vai")
	}
	*relogio = relogio.Add(5 * 24 * time.Hour)
	if sp := a.saudeDoExecutor(); sp != nil {
		t.Fatal("leitura de mais de 7 dias não vai mais")
	}
}

func TestSemConfiguracaoDeSaudeNadaAcontece(t *testing.T) {
	a, _, _ := agenteDeSaude(t)
	a.Saude = ConfigSaude{}
	if a.saudeDoExecutor() != nil {
		t.Fatal("sem executor configurado, sem leitura")
	}
}
