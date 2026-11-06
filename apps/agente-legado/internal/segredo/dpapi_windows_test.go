//go:build windows

package segredo

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows"
)

func TestDPAPIIdaEVolta(t *testing.T) {
	d := DPAPI{}
	cifrado, err := d.Proteger([]byte(tokenDeTeste))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(cifrado, []byte(tokenDeTeste)) || bytes.Contains(cifrado, []byte("cba_")) {
		t.Fatal("o texto aparece no resultado cifrado")
	}
	claro, err := d.Revelar(cifrado)
	if err != nil || string(claro) != tokenDeTeste {
		t.Fatalf("ida e volta falhou: %q %v", claro, err)
	}
}

func TestDPAPIBlobAlteradoNaoAbre(t *testing.T) {
	d := DPAPI{}
	cifrado, _ := d.Proteger([]byte(tokenDeTeste))
	for _, pos := range []int{0, len(cifrado) / 2, len(cifrado) - 1} {
		x := append([]byte{}, cifrado...)
		x[pos] ^= 0xff
		if claro, err := d.Revelar(x); err == nil {
			t.Errorf("blob alterado em %d abriu: %q", pos, claro)
		}
	}
	if _, err := d.Revelar(cifrado[:len(cifrado)/2]); err == nil {
		t.Error("blob truncado abriu")
	}
	if _, err := d.Revelar(nil); err == nil {
		t.Error("conteúdo vazio abriu")
	}
}

func TestDPAPIEntropiaFazParteDaChave(t *testing.T) {
	d := DPAPI{}
	cifrado, _ := d.Proteger([]byte(tokenDeTeste))
	original := entropia
	defer func() { entropia = original }()
	entropia = []byte("outro programa, mesma conta")
	if claro, err := d.Revelar(cifrado); err == nil {
		t.Errorf("com outra entropia abriu: %q", claro)
	}
}

// The machine scope would let ANY local user decrypt the token. It must never be used.
func TestDPAPINuncaUsaOEscopoDaMaquina(t *testing.T) {
	if FlagsProteger&windows.CRYPTPROTECT_LOCAL_MACHINE != 0 {
		t.Fatal("CRYPTPROTECT_LOCAL_MACHINE não pode ser usado")
	}
	if FlagsProteger&windows.CRYPTPROTECT_UI_FORBIDDEN == 0 {
		t.Fatal("a proteção nunca pode abrir uma janela (roda num serviço)")
	}
}

func TestDPAPIArquivoDeToken(t *testing.T) {
	a := ArquivoToken{Caminho: filepath.Join(t.TempDir(), "token.dpapi"), Cofre: DPAPI{}}
	if err := a.Gravar(tokenDeTeste); err != nil {
		t.Fatal(err)
	}
	bruto, _ := os.ReadFile(a.Caminho)
	if bytes.Contains(bruto, []byte("cba_")) {
		t.Fatal("o arquivo tem o token em texto puro")
	}
	if got, err := a.Ler(); err != nil || got != tokenDeTeste {
		t.Fatalf("%q %v", got, err)
	}
}

// TestDPAPIOutroUsuarioNaoDecifra is the proof that another Windows user cannot read the token.
// It cannot run alone: a SECOND Windows account is needed. In the test virtual machine:
//
//  1. as the account that protects (the service account, or a test user), run
//     `go test -run TestDPAPIGerarParaOutroUsuario` with AGENTE_DPAPI_SAIDA=<file>;
//  2. as ANOTHER user, run this test with AGENTE_DPAPI_ENTRADA=<the same file>.
//
// It also accepts the real token.dpapi of the installed service: run as an administrator (who CAN
// read the file) it must still be refused, because only the service account holds the key.
//
// With no environment variable it is skipped, and the report must say it was not run.
func TestDPAPIOutroUsuarioNaoDecifra(t *testing.T) {
	entrada := os.Getenv("AGENTE_DPAPI_ENTRADA")
	if entrada == "" {
		t.Skip("precisa de um segundo usuário do Windows: veja o comentário do teste")
	}
	bruto, err := os.ReadFile(entrada)
	if err != nil {
		t.Fatalf("não consegui ler o arquivo de teste: %v", err)
	}
	// The input may be the agent's own token.dpapi (header + blob) or a blob made by the other test.
	bruto = bytes.TrimPrefix(bruto, cabecalho)
	claro, err := DPAPI{}.Revelar(bruto)
	if err == nil {
		t.Fatalf("OUTRO USUÁRIO DECIFROU O TOKEN: %d bytes", len(claro))
	}
	t.Logf("recusado como esperado: %v", err)
}

func TestDPAPIGerarParaOutroUsuario(t *testing.T) {
	saida := os.Getenv("AGENTE_DPAPI_SAIDA")
	if saida == "" {
		t.Skip("só para o teste com dois usuários")
	}
	cifrado, err := DPAPI{}.Proteger([]byte(tokenDeTeste))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(saida, cifrado, 0o644); err != nil {
		t.Fatal(err)
	}
}
