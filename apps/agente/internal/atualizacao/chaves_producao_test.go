package atualizacao

import "testing"

// The production keys REMADE on 2026-11-21 (main and backup; the first pair was lost). Each one is a valid Ed25519 public key, both are in the
// program, and an offer signed by any other key is still refused.
func TestAsDuasChavesDeProducaoEstaoEmbutidas(t *testing.T) {
	esperadas := []string{
		"3DrKglz5Td6t8Y4QCWoIFfzYhasZG83lOh/GDOZL0Iw=", // principal
		"KSqtHTRXV5/xrEAN6rgeOgxEjhV3ogzvk5qWvZMrKNc=", // reserva
	}
	if len(chavesBase64) != len(esperadas) {
		t.Fatalf("esperava %d chaves de produção, há %d", len(esperadas), len(chavesBase64))
	}
	for i, e := range esperadas {
		if chavesBase64[i] != e {
			t.Errorf("chave %d: %q", i, chavesBase64[i])
		}
	}
	if n := len(ChavesEmbutidas()); n != len(esperadas) && !ComChavesDeTeste() {
		t.Fatalf("nem todas as chaves são válidas: %d de %d", n, len(esperadas))
	}
	r := novaRelease(t, "0.6.0") // signed by a key made for the test, not one of these
	v := Verificador{Chaves: ChavesEmbutidas(), Plataforma: PlataformaWindows, VersaoAtual: "0.5.0"}
	if _, motivo := v.Oferta(r.oferta()); motivo != MotivoAssinaturaInvalida {
		t.Fatalf("uma oferta de outra chave devia ser recusada, motivo: %q", motivo)
	}
}
