//go:build windows

package servidor

import (
	"context"
	cripto "crypto/rand"
	"errors"
	"fmt"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"testing"
	"time"

	"cybertec/agente-legado/internal/coleta_windows"
	"cybertec/agente-legado/internal/inventario"
)

func uuidV4() string {
	var b [16]byte
	_, _ = cripto.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// TestIntegracaoInventarioComAAPIReal reads THIS machine with the real collector and sends the inventory
// to the REAL API (test database). It proves that what the collector produces is accepted by the server's
// strict schema, that a repeat of the same content stores nothing new, that a real change stores a new
// version, and that a body with a key outside the contract is refused. Skipped unless the API is up
// (teste-integracao/integracao.mjs starts it and checks the database afterwards).
func TestIntegracaoInventarioComAAPIReal(t *testing.T) {
	api, cod := os.Getenv("AGENTE_API_URL"), os.Getenv("AGENTE_CODIGO3")
	if api == "" || cod == "" {
		t.Skip("precisa da API de teste: rode teste-integracao/integracao.mjs")
	}
	alvo, err := url.Parse(api)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewTLSServer(httputil.NewSingleHostReverseProxy(alvo))
	defer srv.Close()
	c := clienteDe(t, srv)
	ctx := context.Background()

	r, err := c.Registrar(ctx, cod, impressaoA)
	if err != nil {
		t.Fatalf("registro: %v", err)
	}
	inv, problemas := coleta_windows.Novo("0.3.0", time.Now()).Coletar()
	t.Logf("problemas de leitura (códigos): %v", problemas)
	dados, err := inv.Marshal()
	if err != nil {
		t.Fatal(err)
	}

	// 1. The real inventory of this machine is accepted and stored.
	gravado, err := c.Inventario(ctx, r.Token, impressaoA, uuidV4(), time.Now(), dados)
	if err != nil || !gravado {
		t.Fatalf("o inventário real foi recusado ou não gravado: gravado=%v err=%v", gravado, err)
	}
	// 2. The same content under a new key stores nothing new.
	if gravado, err := c.Inventario(ctx, r.Token, impressaoA, uuidV4(), time.Now(), dados); err != nil || gravado {
		t.Fatalf("o mesmo conteúdo não podia gerar versão nova: gravado=%v err=%v", gravado, err)
	}
	// 3. Free space and time active are not changes.
	igual := inv
	igual.Agente.SegundosAtivo += 3600
	for i := range igual.Hardware.Discos {
		l := int64(1)
		igual.Hardware.Discos[i].Livre = &l
	}
	dadosIgual, _ := igual.Marshal()
	if gravado, err := c.Inventario(ctx, r.Token, impressaoA, uuidV4(), time.Now(), dadosIgual); err != nil || gravado {
		t.Fatalf("espaço livre e tempo ativo não podem gerar versão: gravado=%v err=%v", gravado, err)
	}
	// 4. A real change stores a new version.
	mudou := inv
	mudou.Software = append(append([]inventario.Program(nil), inv.Software...), inventario.Program{Nome: "Programa de teste de integração"})
	dadosMudou, _ := mudou.Marshal()
	chave := uuidV4()
	if gravado, err := c.Inventario(ctx, r.Token, impressaoA, chave, time.Now(), dadosMudou); err != nil || !gravado {
		t.Fatalf("mudança real deveria gravar versão nova: gravado=%v err=%v", gravado, err)
	}
	// 5. The resend of the same key is not stored twice.
	if gravado, err := c.Inventario(ctx, r.Token, impressaoA, chave, time.Now(), dadosMudou); err != nil || gravado {
		t.Fatalf("reenvio da mesma chave não pode duplicar: gravado=%v err=%v", gravado, err)
	}
	// 6. A body with a key outside the contract is refused by the server (400): the list is closed.
	fora := append([]byte(nil), dados[:len(dados)-1]...)
	fora = append(fora, []byte(`,"processos":[{"nome":"x"}]}`)...)
	var recusado *ErroRecusado
	if _, err := c.Inventario(ctx, r.Token, impressaoA, uuidV4(), time.Now(), fora); !errors.As(err, &recusado) || recusado.Status != 400 {
		t.Fatalf("chave fora do contrato deveria dar 400: %v", err)
	}
	// 7. A copy of the token (other fingerprint) gets no inventory in.
	if _, err := c.Inventario(ctx, r.Token, impressaoB, uuidV4(), time.Now(), dados); !errors.Is(err, ErrNaoAutorizado) {
		t.Fatalf("token com outra impressão deveria dar 401: %v", err)
	}
}
