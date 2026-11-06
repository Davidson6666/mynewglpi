package nucleo

import (
	"bytes"
	"errors"
	"os"
	"strings"
	"testing"

	"cybertec/agente-legado/internal/servidor"
)

const codigoImplantacao = "IMPL-ABCD-EFGH-JKMN-PQRS"

func TestNormalizarCodigoDistingueInstalacaoDeImplantacao(t *testing.T) {
	bons := map[string]string{
		"ABCD-EFGH-JKMN-PQRS":        "ABCDEFGHJKMNPQRS",
		"impl-abcd-efgh-jkmn-pqrs":   "IMPLABCDEFGHJKMNPQRS",
		" IMPL ABCD EFGH JKMN PQRS ": "IMPLABCDEFGHJKMNPQRS",
		"IMPLABCDEFGHJKMNPQRS":       "IMPLABCDEFGHJKMNPQRS",
	}
	for bruto, esperado := range bons {
		got, err := NormalizarCodigo(bruto)
		if err != nil || got != esperado {
			t.Errorf("%q: %q %v", bruto, got, err)
		}
		if EhCodigoImplantacao(got) != strings.HasPrefix(esperado, "IMPL") {
			t.Errorf("%q: classificação errada", bruto)
		}
	}
	for _, ruim := range []string{"IMPL", "IMPL-ABCD", "IMPL-ABCD-EFGH-JKMN-PQR0", "IMPL-ABCD-EFGH-JKMN-PQRS-TT"} {
		if _, err := NormalizarCodigo(ruim); !errors.Is(err, ErrCodigoImplantacaoInvalido) {
			t.Errorf("%q: esperava ErrCodigoImplantacaoInvalido, veio %v", ruim, err)
		}
	}
}

func TestImplantarEnviaONomeDoComputadorEGuardaOEstadoPendente(t *testing.T) {
	srv := novoServidor()
	srv.implantaPendente = true
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 99)
	a.ag.NomeDoComputador = func() (string, error) { return "  PC-RECEPCAO\x00\x07 ", nil }
	if err := a.ag.Registrar(ctx, codigoImplantacao); err != nil {
		t.Fatal(err)
	}
	if len(srv.implantacoes) != 1 || srv.implantacoes[0].codigo != "ABCDEFGHJKMNPQRS" || srv.implantacoes[0].nome != "PC-RECEPCAO" {
		t.Fatalf("o que o servidor viu: %+v", srv.implantacoes)
	}
	if regs, _ := srv.contagens(); regs != 0 {
		t.Errorf("um código de implantação não pode passar pela rota de instalação (%d)", regs)
	}
	e := a.estado(t)
	if !e.Registrado || e.Registro == nil || e.Registro.Resultado != "ok" || !e.Registro.Pendente {
		t.Errorf("estado: %+v", e)
	}
	bruto, _ := os.ReadFile(a.caminhos.Token)
	if bytes.Contains(bruto, []byte(tokenA)) {
		t.Fatal("o token está em texto puro no disco")
	}
	estadoBruto, _ := os.ReadFile(a.caminhos.Estado)
	for _, segredoDeTeste := range []string{tokenA, "ABCDEFGHJKMNPQRS", codigoImplantacao} {
		if strings.Contains(a.log.String(), segredoDeTeste) || bytes.Contains(estadoBruto, []byte(segredoDeTeste)) {
			t.Errorf("o segredo %q apareceu no log ou no estado", segredoDeTeste)
		}
	}
}

func TestImplantarSemPendenciaNaoMarcaPendente(t *testing.T) {
	a, ctx := novoAmbiente(t, novoServidor(), t.TempDir(), 99)
	if err := a.ag.Registrar(ctx, codigoImplantacao); err != nil {
		t.Fatal(err)
	}
	if e := a.estado(t); e.Registro == nil || e.Registro.Pendente {
		t.Errorf("estado: %+v", e)
	}
}

func TestImplantarCortaONomeLongoEUsaOHostnameDoSistemaSemNomeFalso(t *testing.T) {
	srv := novoServidor()
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 99)
	a.ag.NomeDoComputador = func() (string, error) { return strings.Repeat("é", 500), nil }
	if err := a.ag.Registrar(ctx, codigoImplantacao); err != nil {
		t.Fatal(err)
	}
	if n := []rune(srv.implantacoes[0].nome); len(n) != 120 {
		t.Errorf("o nome tem %d letras", len(n))
	}
	// Without the replacement, the host name of the system goes out (whatever it is, never empty on a working machine).
	srv2 := novoServidor()
	b, ctx2 := novoAmbiente(t, srv2, t.TempDir(), 99)
	if err := b.ag.Registrar(ctx2, codigoImplantacao); err != nil {
		t.Fatal(err)
	}
	if srv2.implantacoes[0].nome == "" {
		t.Error("o nome do computador saiu vazio")
	}
}

func TestImplantarCodigoEsgotadoEhRegistradoESemNovaTentativa(t *testing.T) {
	srv := novoServidor()
	srv.codigoEsgotado = true
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 99)
	err := a.ag.Registrar(ctx, codigoImplantacao)
	if !errors.Is(err, servidor.ErrCodigoEsgotado) {
		t.Fatalf("esperava ErrCodigoEsgotado, veio %v", err)
	}
	if len(srv.implantacoes) != 1 {
		t.Errorf("houve %d tentativas", len(srv.implantacoes))
	}
	if e := a.estado(t); e.Registro == nil || e.Registro.Resultado != "esgotado" || e.Registrado {
		t.Errorf("estado: %+v", e)
	}
}

func TestImplantarCodigoRecusadoDeixaOTokenExistenteIntacto(t *testing.T) {
	srv := novoServidor()
	a, ctx := novoAmbiente(t, srv, t.TempDir(), 99)
	if err := a.ag.Registrar(ctx, codigoBom); err != nil {
		t.Fatal(err)
	}
	antes, _ := os.ReadFile(a.caminhos.Token)
	srv.codigosUsados["IMPL:ABCDEFGHJKMNPQRS"] = true
	var recusado *servidor.ErroRecusado
	if err := a.ag.Registrar(ctx, codigoImplantacao); !errors.As(err, &recusado) {
		t.Fatalf("esperava recusa, veio %v", err)
	}
	depois, _ := os.ReadFile(a.caminhos.Token)
	if !bytes.Equal(antes, depois) {
		t.Error("o token existente foi alterado")
	}
	if e := a.estado(t); e.Registro == nil || e.Registro.Resultado != "recusado" || !e.Registrado {
		t.Errorf("estado: %+v", e)
	}
}
