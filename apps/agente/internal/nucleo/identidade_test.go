package nucleo

import (
	"strings"
	"testing"
)

const maquinaDeTeste = "1c337c5b-789d-4b2f-8bfe-784851aba397"

func TestOAgentePerguntaQuemEUmaVezEGuardaOCodigoDaMaquina(t *testing.T) {
	srv := novoServidor()
	srv.maquinaID = maquinaDeTeste
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 4)
	if err := a.ag.Registrar(ctx, codigoBom); err != nil {
		t.Fatal(err)
	}
	_ = a.ag.Executar(ctx)
	if got := a.estado(t).MaquinaID; got != maquinaDeTeste {
		t.Errorf("MaquinaID guardado: %q", got)
	}
	if srv.identidades != 1 {
		t.Errorf("perguntou %d vezes (devia ser uma só, mesmo com vários batimentos)", srv.identidades)
	}
	if !strings.Contains(a.log.String(), "identidade_ok") {
		t.Error("o diário devia dizer identidade_ok")
	}
}

func TestIdentidadeForaDoFormatoNaoEhGuardadaETentaDeNovoNoProximoBatimento(t *testing.T) {
	srv := novoServidor()
	srv.maquinaID = "isto-nao-e-um-uuid"
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 4)
	if err := a.ag.Registrar(ctx, codigoBom); err != nil {
		t.Fatal(err)
	}
	_ = a.ag.Executar(ctx)
	if got := a.estado(t).MaquinaID; got != "" {
		t.Errorf("guardou %q", got)
	}
	if srv.identidades < 2 {
		t.Errorf("devia tentar de novo a cada batimento enquanto não souber: %d", srv.identidades)
	}
}
