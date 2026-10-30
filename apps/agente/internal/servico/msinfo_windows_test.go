//go:build windows

package servico

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

const idDoNfo = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"

func TestCaminhoDoNfoSoAceitaAPastaNfoComNomeUUID(t *testing.T) {
	pasta := t.TempDir()
	bom := filepath.Join(pasta, "nfo", idDoNfo+".nfo")
	if err := caminhoDoNfoValido(bom); err != nil {
		t.Errorf("o caminho do agente foi recusado: %v", err)
	}
	ruins := []string{
		"",
		"nfo\\" + idDoNfo + ".nfo",           // relative
		filepath.Join(pasta, idDoNfo+".nfo"), // not in the nfo folder
		filepath.Join(pasta, "nfo", "x.nfo"), // not a UUID
		filepath.Join(pasta, "nfo", idDoNfo+".txt"),       // not .nfo
		filepath.Join(pasta, "outra", idDoNfo+".nfo"),     // another folder
		filepath.Join(pasta, "nfo", "..", idDoNfo+".nfo"), // not clean
		filepath.Join(pasta, "nfo", "sub", idDoNfo+".nfo"),
	}
	for _, r := range ruins {
		if caminhoDoNfoValido(r) == nil {
			t.Errorf("devia recusar %q", r)
		}
	}
}

func TestGerarNfoComPrazoCurtoDaErroENaoDeixaArquivo(t *testing.T) {
	caminho := filepath.Join(t.TempDir(), "nfo", idDoNfo+".nfo")
	_, err := GerarNfoEm(context.Background(), caminho, 2*time.Second)
	if err == nil {
		t.Fatal("em 2 s o msinfo32 não termina: devia dar erro")
	}
	if _, e := os.Stat(caminho); e == nil {
		t.Error("o arquivo parcial tem de ser apagado")
	}
}

func TestGerarNfoRecusaCaminhoForaDaPastaNfoSemRodarNada(t *testing.T) {
	if _, err := GerarNfoEm(context.Background(), filepath.Join(t.TempDir(), "x.nfo"), time.Second); err == nil {
		t.Error("devia recusar")
	}
}

func TestEsperarOArquivoPararDevolveOTamanhoFinal(t *testing.T) {
	caminho := filepath.Join(t.TempDir(), "a.nfo")
	if err := os.WriteFile(caminho, []byte("abc"), 0o600); err != nil {
		t.Fatal(err)
	}
	n, err := esperarOArquivoParar(context.Background(), caminho, 10*time.Millisecond)
	if err != nil || n != 3 {
		t.Errorf("n=%d err=%v", n, err)
	}
}

func TestEsperarOArquivoPararRespeitaOPrazo(t *testing.T) {
	ctx, cancelar := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancelar()
	if _, err := esperarOArquivoParar(ctx, filepath.Join(t.TempDir(), "nunca.nfo"), 10*time.Millisecond); err == nil {
		t.Error("sem arquivo devia dar erro de prazo")
	}
}
