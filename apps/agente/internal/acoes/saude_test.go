package acoes

import "testing"

const idSaude = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b"

// The health reading is a LOCAL code: the agent starts it by itself, the server can never ask for it.
func TestLerSaudeNaoEstaNoCatalogoDoServidor(t *testing.T) {
	if NoCatalogo(LerSaude) {
		t.Fatal("ler_saude não pode estar no catálogo que o servidor pede")
	}
	if _, err := Validar(Pedido{ID: idSaude, Acao: LerSaude}); err == nil {
		t.Fatal("um pedido do servidor com ler_saude devia ser recusado")
	}
}

func TestArgumentosDaLeituraDeSaude(t *testing.T) {
	args := ArgumentosLerSaude(idSaude)
	if len(args) != 3 || args[0] != idSaude || args[1] != LerSaude || args[2] != "0" {
		t.Fatalf("argumentos: %q", args)
	}
	if id, ok := EhLerSaude(args); !ok || id != idSaude {
		t.Fatal("o executor devia reconhecer a leitura de saúde")
	}
	for _, ruim := range [][]string{
		{idSaude, LerSaude},
		{idSaude, LerSaude, "5"},
		{"nao-e-uuid", LerSaude, "0"},
		{idSaude, Reiniciar, "0"},
		{idSaude, LerSaude, "0", "extra", "1"},
	} {
		if _, ok := EhLerSaude(ruim); ok {
			t.Errorf("%q não é a leitura de saúde", ruim)
		}
	}
	// And the normal path of the actions refuses it too.
	if _, err := DeArgumentos(args); err == nil {
		t.Fatal("DeArgumentos não pode aceitar ler_saude")
	}
}
