package eventos

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func relogio(t0 time.Time) (func() time.Time, func(time.Duration)) {
	agora := t0
	return func() time.Time { return agora }, func(d time.Duration) { agora = agora.Add(d) }
}

func TestMapearOsEventosDoDiario(t *testing.T) {
	casos := []struct {
		nome  string
		pares map[string]string
		quer  string
	}{
		{"inventario_leitura_falhou", nil, "COLETA_FALHOU"},
		{"inventario_nao_montado", nil, "COLETA_FALHOU"},
		{"inventario_recusado", map[string]string{"status": "400"}, "INVENTARIO_RECUSADO"},
		{"inventario_falhou", map[string]string{"tipo": "rede"}, "SERVIDOR_INACESSIVEL"},
		{"batimento_falhou", map[string]string{"tipo": "rede", "tentativa": "3"}, "SERVIDOR_INACESSIVEL"},
		{"batimento_falhou", map[string]string{"tipo": "redirecionamento"}, "SERVIDOR_INACESSIVEL"},
		{"batimento_falhou", map[string]string{"tipo": "certificado"}, "CERTIFICADO_DESCONHECIDO"},
		{"inventario_falhou", map[string]string{"tipo": "certificado"}, "CERTIFICADO_DESCONHECIDO"},
		{"atualizacao_download_falhou", nil, "ATUALIZACAO_FALHOU"},
		{"atualizacao_recusada", nil, "ATUALIZACAO_FALHOU"},
		{"saude_executor_nao_iniciou", nil, "EXECUTOR_NAO_INICIOU"},
		{"acao_executor_nao_iniciou", nil, "EXECUTOR_NAO_INICIOU"},
		{"saude_sem_resposta", nil, "SAUDE_SEM_LEITURA"},
	}
	for _, c := range casos {
		got, ok := Mapear(c.nome, c.pares)
		if !ok || got != c.quer {
			t.Errorf("%s %v: quis %s, veio %q (%v)", c.nome, c.pares, c.quer, got, ok)
		}
	}
	// What is not a problem the team can act on is never sent: a server that fails (5xx) is not the machine's network.
	for _, nome := range []string{"batimento_ok", "inventario_enviado", "agente_iniciado", "registro_falhou", "descuido", "teste"} {
		if got, ok := Mapear(nome, nil); ok {
			t.Errorf("%s não devia virar evento (veio %s)", nome, got)
		}
	}
	for _, tipo := range []string{"servidor", "resposta", "outro", ""} {
		if got, ok := Mapear("inventario_falhou", map[string]string{"tipo": tipo}); ok {
			t.Errorf("tipo %q não devia virar evento (veio %s)", tipo, got)
		}
	}
}

func TestTodoCodigoMapeadoEDoAgente(t *testing.T) {
	permitidos := map[string]bool{}
	for _, c := range CodigosDoAgente {
		permitidos[c] = true
	}
	for _, nome := range []string{"inventario_leitura_falhou", "inventario_recusado", "atualizacao_recusada", "saude_sem_resposta", "saude_executor_nao_iniciou"} {
		c, _ := Mapear(nome, nil)
		if !permitidos[c] {
			t.Errorf("%s mapeia para %q, que o agente não pode mandar", nome, c)
		}
	}
}

func TestRegistrarGravaEDeduplicaPorHora(t *testing.T) {
	dir := t.TempDir()
	agora, passa := relogio(time.Date(2026, 11, 15, 10, 0, 0, 0, time.UTC))
	f := Abrir(filepath.Join(dir, "eventos.json"), agora)
	f.Registrar("COLETA_FALHOU")
	f.Registrar("COLETA_FALHOU") // the same problem again, a moment later: one record
	passa(30 * time.Minute)
	f.Registrar("COLETA_FALHOU")
	if n := len(f.Lote()); n != 1 {
		t.Fatalf("devia ter 1 evento dentro da hora, tem %d", n)
	}
	passa(31 * time.Minute) // more than one hour after the first
	f.Registrar("COLETA_FALHOU")
	f.Registrar("SERVIDOR_INACESSIVEL") // another code is not a duplicate
	if n := len(f.Lote()); n != 3 {
		t.Fatalf("devia ter 3 eventos, tem %d", n)
	}
}

func TestSoGuardaCodigoDoAgente(t *testing.T) {
	agora, _ := relogio(time.Now())
	f := Abrir(filepath.Join(t.TempDir(), "eventos.json"), agora)
	for _, c := range []string{"", "QUALQUER_COISA", "MAQUINA_AGUARDA_APROVACAO", "coleta_falhou", "C:\\Users\\maria"} {
		f.Registrar(c)
	}
	if n := len(f.Lote()); n != 0 {
		t.Fatalf("código fora da lista não pode entrar, entraram %d", n)
	}
}

func TestSobreviveAoReinicioECorrompidoViraVazio(t *testing.T) {
	caminho := filepath.Join(t.TempDir(), "eventos.json")
	agora, passa := relogio(time.Date(2026, 11, 15, 10, 0, 0, 0, time.UTC))
	f := Abrir(caminho, agora)
	f.Registrar("SERVIDOR_INACESSIVEL")
	// A new run reads what the old one left, and the duplicate rule still holds.
	g := Abrir(caminho, agora)
	if n := len(g.Lote()); n != 1 {
		t.Fatalf("devia ler 1 evento do arquivo, leu %d", n)
	}
	passa(10 * time.Minute)
	g.Registrar("SERVIDOR_INACESSIVEL")
	if n := len(g.Lote()); n != 1 {
		t.Fatalf("o duplicado depois do reinício devia ser ignorado, ficou %d", n)
	}
	// A broken file is an empty queue, never a crash.
	if err := os.WriteFile(caminho, []byte("{não é json"), 0o600); err != nil {
		t.Fatal(err)
	}
	h := Abrir(caminho, agora)
	if n := len(h.Lote()); n != 0 {
		t.Fatalf("arquivo quebrado devia dar fila vazia, deu %d", n)
	}
	h.Registrar("COLETA_FALHOU")
	if n := len(h.Lote()); n != 1 {
		t.Fatal("depois de quebrado, a fila volta a gravar")
	}
}

func TestLoteConfirmarELimite(t *testing.T) {
	agora, passa := relogio(time.Date(2026, 11, 15, 0, 0, 0, 0, time.UTC))
	f := Abrir(filepath.Join(t.TempDir(), "eventos.json"), agora)
	// Alternate two codes with enough time between them to pass the duplicate rule, until the queue has more than the maximum.
	codigos := []string{"COLETA_FALHOU", "SERVIDOR_INACESSIVEL"}
	for i := 0; i < Maximo+40; i++ {
		f.Registrar(codigos[i%2])
		passa(61 * time.Minute)
	}
	// The oldest are the ones dropped.
	todos := f.Todos()
	if len(todos) != Maximo {
		t.Fatalf("a fila devia parar em %d, tem %d", Maximo, len(todos))
	}
	if !todos[0].OcorridoEm.After(time.Date(2026, 11, 15, 0, 0, 0, 0, time.UTC).Add(39 * time.Hour)) {
		t.Fatal("o que sai quando enche é o mais antigo")
	}
	lote := f.Lote()
	if len(lote) != MaxLote {
		t.Fatalf("o lote é de até %d, veio %d", MaxLote, len(lote))
	}
	f.Confirmar(len(lote))
	if n := len(f.Todos()); n != Maximo-MaxLote {
		t.Fatalf("depois de confirmar sobram %d, ficou %d", Maximo-MaxLote, n)
	}
	f.Confirmar(100000) // more than there is: just empties
	if n := len(f.Todos()); n != 0 {
		t.Fatalf("devia esvaziar, ficou %d", n)
	}
}

func TestOGanchoDoDiarioRegistra(t *testing.T) {
	agora, _ := relogio(time.Now())
	f := Abrir(filepath.Join(t.TempDir(), "eventos.json"), agora)
	g := f.DoDiario()
	g("batimento_falhou", []string{"tipo", "rede", "tentativa", "2"})
	g("batimento_ok", nil)
	g("inventario_recusado", []string{"status", "400"})
	var codigos []string
	for _, e := range f.Lote() {
		codigos = append(codigos, e.Codigo)
	}
	if strings.Join(codigos, ",") != "SERVIDOR_INACESSIVEL,INVENTARIO_RECUSADO" {
		t.Fatalf("gancho registrou %v", codigos)
	}
}
