package atualizacao

import "testing"

// The production keys made by the David on 2026-11-05 (main and backup). Each one is a valid Ed25519 public key, both are in the
// program, and an offer signed by any other key is still refused.
func TestAsDuasChavesDeProducaoEstaoEmbutidas(t *testing.T) {
	esperadas := []string{
		"m9kiWdI4BHU1zxhY/wXIYD0DV+Pn80bl05oyG4yawUE=", // principal
		"8tlhXQAFvikdttHdlduJ+t8KO+uBJ5wF8qIXLNnwqJA=", // reserva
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
