package falha

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestCodigoTemOPassoEOnumeroDoSistema(t *testing.T) {
	casos := map[string]struct {
		err   error
		texto string
		cod   string
	}{
		"com número do sistema": {De("gravar_endereco", "gravar o endereço do servidor", fmt.Errorf("open arquivo: %w", syscall.Errno(5))), "gravar o endereço do servidor", "gravar_endereco-5"},
		"sem número":            {De("nao_subiu", "iniciar o serviço", errors.New("demorou")), "iniciar o serviço", "nao_subiu"},
		"embrulhado depois":     {fmt.Errorf("fora: %w", De("copiar", "copiar o programa", syscall.Errno(32))), "copiar o programa", "copiar-32"},
		"não é um passo":        {errors.New("qualquer coisa"), "", "geral"},
		"aviso":                 {&Aviso{"já plano"}, "", "geral"},
	}
	for nome, c := range casos {
		if got := Codigo(c.err); got != c.cod {
			t.Errorf("%s: código %q, esperado %q", nome, got, c.cod)
		}
		if got := Texto(c.err); got != c.texto {
			t.Errorf("%s: texto %q, esperado %q", nome, got, c.texto)
		}
	}
}

func TestDeNilContinuaNil(t *testing.T) {
	if De("x", "y", nil) != nil {
		t.Fatal("nil tem que continuar nil")
	}
}

func TestOErroDoPassoGuardaODetalheParaOLog(t *testing.T) {
	e := De("a", "fazer a", errors.New("detalhe técnico"))
	if e.Error() != "fazer a: detalhe técnico" || !errors.Is(e, errors.Unwrap(e)) {
		t.Fatalf("%v", e)
	}
}

func TestAnotarAcrescentaLinhasComHoraSemQuebrar(t *testing.T) {
	caminho := filepath.Join(t.TempDir(), NomeDoRegistro)
	Anotar(caminho, "primeira\nlinha", time.Date(2026, 10, 24, 12, 0, 0, 0, time.UTC))
	Anotar(caminho, "segunda", time.Date(2026, 10, 24, 12, 0, 1, 0, time.UTC))
	b, err := os.ReadFile(caminho)
	if err != nil {
		t.Fatal(err)
	}
	linhas := strings.Split(strings.TrimSpace(string(b)), "\n")
	if len(linhas) != 2 || !strings.HasPrefix(linhas[0], "2026-10-24T12:00:00Z primeira linha") || !strings.HasSuffix(linhas[1], "segunda") {
		t.Fatalf("%q", linhas)
	}
}

func TestAnotarEmPastaQueNaoExisteNaoQuebra(t *testing.T) {
	Anotar(filepath.Join(t.TempDir(), "nao", "existe", NomeDoRegistro), "x", time.Now())
}
