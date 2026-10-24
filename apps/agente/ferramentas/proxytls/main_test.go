package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func lerArquivo(t *testing.T, pasta, nome string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(pasta, nome))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func precisaConfirmar(err error) *PrecisaConfirmar {
	var p *PrecisaConfirmar
	if errors.As(err, &p) {
		return p
	}
	return nil
}

func TestPrimeiraEmissaoNaoPedeConfirmacaoMasAnuncia(t *testing.T) {
	pasta := t.TempDir()
	_, avisos, err := prepararCertificado(pasta, []string{"192.168.18.19"}, time.Now(), false)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(strings.Join(avisos, "|"), "Primeira emissão") {
		t.Fatalf("a primeira emissão tem que ser anunciada: %v", avisos)
	}
	for _, f := range []string{"ca.pem", "ca-key.pem", arquivoServer, arquivoChaveS} {
		lerArquivo(t, pasta, f)
	}
}

func TestSegundaPartidaReaproveitaOCertificadoSemEmitirNada(t *testing.T) {
	pasta := t.TempDir()
	nomes := []string{"192.168.18.19"}
	if _, _, err := prepararCertificado(pasta, nomes, time.Now(), false); err != nil {
		t.Fatal(err)
	}
	antes := lerArquivo(t, pasta, arquivoServer)
	_, avisos, err := prepararCertificado(pasta, nomes, time.Now(), false)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(antes, lerArquivo(t, pasta, arquivoServer)) || !strings.Contains(strings.Join(avisos, "|"), "reaproveitado") {
		t.Fatalf("nada podia ser emitido de novo: %v", avisos)
	}
}

// The rule: when the address changes the tool stops, says why, writes the notice and changes NOTHING until it is confirmed.
func TestEnderecoNovoPara_EAvisa_SoContinuaComConfirmacao(t *testing.T) {
	pasta := t.TempDir()
	if _, _, err := prepararCertificado(pasta, []string{"192.168.18.19"}, time.Now(), false); err != nil {
		t.Fatal(err)
	}
	certAntes, chaveAntes, caAntes := lerArquivo(t, pasta, arquivoServer), lerArquivo(t, pasta, arquivoChaveS), lerArquivo(t, pasta, "ca.pem")

	_, _, err := prepararCertificado(pasta, []string{"10.0.0.7"}, time.Now(), false)
	p := precisaConfirmar(err)
	if p == nil || !strings.Contains(p.Error(), "10.0.0.7") || !strings.Contains(p.Error(), "--confirmo-reemitir") {
		t.Fatalf("tinha que parar e explicar: %v", err)
	}
	if !bytes.Equal(certAntes, lerArquivo(t, pasta, arquivoServer)) || !bytes.Equal(chaveAntes, lerArquivo(t, pasta, arquivoChaveS)) || !bytes.Equal(caAntes, lerArquivo(t, pasta, "ca.pem")) {
		t.Fatal("parado, nada pode ter sido emitido ou trocado")
	}
	if !strings.Contains(string(lerArquivo(t, pasta, arquivoAviso)), "10.0.0.7") {
		t.Fatal("o aviso tem que ficar escrito na pasta")
	}

	_, avisos, err := prepararCertificado(pasta, []string{"10.0.0.7"}, time.Now(), true)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(certAntes, lerArquivo(t, pasta, arquivoServer)) || !strings.Contains(strings.Join(avisos, "|"), "CONFIRMADO") {
		t.Fatalf("confirmado, tinha que emitir de novo e dizer: %v", avisos)
	}
	if !bytes.Equal(caAntes, lerArquivo(t, pasta, "ca.pem")) {
		t.Fatal("a autoridade não muda só porque o endereço mudou")
	}
	if _, err := os.Stat(filepath.Join(pasta, arquivoAviso)); err == nil {
		t.Fatal("o aviso antigo tem que sair depois da confirmação")
	}
}

func TestCertificadoPertoDeVencerPedeConfirmacao(t *testing.T) {
	pasta := t.TempDir()
	nomes := []string{"192.168.18.19"}
	agora := time.Now()
	if _, _, err := prepararCertificado(pasta, nomes, agora, false); err != nil {
		t.Fatal(err)
	}
	// Seven days later the server certificate (7 days) is dead but the authority (30 days) is not.
	_, _, err := prepararCertificado(pasta, nomes, agora.AddDate(0, 0, 7), false)
	if p := precisaConfirmar(err); p == nil || !strings.Contains(p.Error(), "venceu") {
		t.Fatalf("err=%v", err)
	}
}

func TestAutoridadeVencidaOuSemElaPedeConfirmacaoENaoCriaOutraSozinho(t *testing.T) {
	pasta := t.TempDir()
	nomes := []string{"192.168.18.19"}
	agora := time.Now()
	if _, _, err := prepararCertificado(pasta, nomes, agora, false); err != nil {
		t.Fatal(err)
	}
	caAntes := lerArquivo(t, pasta, "ca.pem")
	_, _, err := prepararCertificado(pasta, nomes, agora.AddDate(0, 0, 31), false)
	if p := precisaConfirmar(err); p == nil || !strings.Contains(p.Error(), "autoridade") {
		t.Fatalf("err=%v", err)
	}
	if !bytes.Equal(caAntes, lerArquivo(t, pasta, "ca.pem")) {
		t.Fatal("sem confirmação a autoridade não pode ser trocada")
	}
	// The authority is gone but a server certificate is left: also a stop.
	if err := os.Remove(filepath.Join(pasta, "ca.pem")); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(pasta, "ca-key.pem")); err != nil {
		t.Fatal(err)
	}
	_, _, err = prepararCertificado(pasta, nomes, agora, false)
	if p := precisaConfirmar(err); p == nil || !strings.Contains(p.Error(), "não existe a autoridade") {
		t.Fatalf("err=%v", err)
	}
	if existe(filepath.Join(pasta, "ca.pem")) {
		t.Fatal("sem confirmação nenhuma autoridade nova pode nascer")
	}
	// Confirmed: a new authority is created and announced.
	_, avisos, err := prepararCertificado(pasta, nomes, agora, true)
	if err != nil || !strings.Contains(strings.Join(avisos, "|"), "nova autoridade") {
		t.Fatalf("err=%v avisos=%v", err, avisos)
	}
}

func TestCertificadoGuardadoQuebradoPedeConfirmacao(t *testing.T) {
	pasta := t.TempDir()
	nomes := []string{"192.168.18.19"}
	if _, _, err := prepararCertificado(pasta, nomes, time.Now(), false); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pasta, arquivoServer), []byte("lixo"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, _, err := prepararCertificado(pasta, nomes, time.Now(), false)
	if p := precisaConfirmar(err); p == nil || !strings.Contains(p.Error(), "não pôde ser lido") {
		t.Fatalf("err=%v", err)
	}
}
