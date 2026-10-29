package instaladorrede

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func kitDeTeste(t *testing.T, exe string, somaNoRoteiro string, extras ...string) string {
	t.Helper()
	pasta := t.TempDir()
	h := sha256.Sum256([]byte(exe))
	if somaNoRoteiro == "" {
		somaNoRoteiro = hex.EncodeToString(h[:])
	}
	roteiro := "param([switch]$SoVerificar, [switch]$Silencioso)\r\n$Servidor = 'https://exemplo.test'\r\n$SomaEsperada = '" + somaNoRoteiro + "'\r\n"
	escrever := func(nome, conteudo string) {
		if err := os.WriteFile(filepath.Join(pasta, nome), []byte(conteudo), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	escrever("agente.exe", exe)
	escrever("instalar.ps1", roteiro)
	escrever("INSTALAR.bat", "@echo off")
	escrever("remover.ps1", "x")
	for _, e := range extras {
		escrever(e, "segredo")
	}
	return pasta
}

func TestKitConferidoTemOExeCerto(t *testing.T) {
	pasta := kitDeTeste(t, "conteudo do agente", "")
	k, err := ConferirKit(pasta)
	if err != nil {
		t.Fatal(err)
	}
	if k.Pasta != pasta {
		t.Errorf("pasta: %q", k.Pasta)
	}
}

func TestKitComSomaQueNaoBateEhRecusado(t *testing.T) {
	pasta := kitDeTeste(t, "outro conteudo", strings.Repeat("a", 64))
	if _, err := ConferirKit(pasta); err == nil || !strings.Contains(err.Error(), "soma") {
		t.Errorf("devia recusar por soma diferente: %v", err)
	}
}

func TestKitSemAgenteOuSemRoteiroEhRecusado(t *testing.T) {
	pasta := kitDeTeste(t, "x", "")
	if err := os.Remove(filepath.Join(pasta, "agente.exe")); err != nil {
		t.Fatal(err)
	}
	if _, err := ConferirKit(pasta); err == nil {
		t.Error("sem agente.exe devia dar erro")
	}
	pasta = kitDeTeste(t, "x", "")
	if err := os.Remove(filepath.Join(pasta, "instalar.ps1")); err != nil {
		t.Fatal(err)
	}
	if _, err := ConferirKit(pasta); err == nil {
		t.Error("sem instalar.ps1 devia dar erro")
	}
}

func TestKitSoLevaOsArquivosDaListaFixaENuncaAChave(t *testing.T) {
	pasta := kitDeTeste(t, "x", "", "chave.txt", "KEY.txt", "senha-do-hospital.docx")
	k, err := ConferirKit(pasta)
	if err != nil {
		t.Fatal(err)
	}
	if len(k.Arquivos) != 2 || k.Arquivos[0] != "agente.exe" || k.Arquivos[1] != "instalar.ps1" {
		t.Errorf("só o agente e o roteiro viajam: %v", k.Arquivos)
	}
	for _, a := range k.Arquivos {
		l := strings.ToLower(a)
		if strings.Contains(l, "chave") || strings.Contains(l, "key") || strings.Contains(l, "senha") {
			t.Errorf("%s não pode viajar", a)
		}
	}
}

func TestKitRoteiroSemSomaEhRecusado(t *testing.T) {
	pasta := kitDeTeste(t, "x", "")
	if err := os.WriteFile(filepath.Join(pasta, "instalar.ps1"), []byte("param()\r\nWrite-Host oi\r\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := ConferirKit(pasta); err == nil {
		t.Error("roteiro sem a soma esperada devia dar erro")
	}
}

func TestKitRoteiroSemModoSilenciosoEhRecusado(t *testing.T) {
	// Without -Silencioso the remote run would hang on the first question: better to refuse before copying anything.
	pasta := kitDeTeste(t, "x", "")
	h := sha256.Sum256([]byte("x"))
	roteiro := "param([switch]$SoVerificar)\r\n$SomaEsperada = '" + hex.EncodeToString(h[:]) + "'\r\n"
	if err := os.WriteFile(filepath.Join(pasta, "instalar.ps1"), []byte(roteiro), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := ConferirKit(pasta); err == nil || !strings.Contains(err.Error(), "silencioso") {
		t.Errorf("devia exigir o modo silencioso: %v", err)
	}
}
