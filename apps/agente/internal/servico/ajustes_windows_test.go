//go:build windows

package servico

import (
	"errors"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/ajustes"
)

func TestArmazemGravaELeEmArquivo(t *testing.T) {
	a := armazemArquivo{caminho: filepath.Join(t.TempDir(), "ajustes.json")}
	vazio, err := a.Carregar()
	if err != nil || len(vazio) != 0 {
		t.Fatalf("arquivo que não existe: %v %v", vazio, err)
	}
	quer := map[string][]ajustes.Anterior{"x": {{Existia: true, Valor: ajustes.Valor{Tipo: ajustes.ValorTexto, Texto: "Allow"}}, {Inicio: ajustes.InicioManual, Existia: true}}}
	if err := a.Salvar(quer); err != nil {
		t.Fatal(err)
	}
	got, err := a.Carregar()
	if err != nil || len(got["x"]) != 2 || got["x"][0].Valor.Texto != "Allow" || got["x"][1].Inicio != ajustes.InicioManual {
		t.Fatalf("%+v %v", got, err)
	}
}

func TestInicioDoServicoIdaEVolta(t *testing.T) {
	for _, i := range []ajustes.Inicio{ajustes.InicioDesabilitado, ajustes.InicioManual, ajustes.InicioAutomatico, ajustes.InicioAutomaticoAtrasado} {
		tipo, atrasado, err := tipoDeInicio(i)
		if err != nil {
			t.Fatal(err)
		}
		volta, err := inicioDe(tipo, atrasado)
		if err != nil || volta != i {
			t.Fatalf("%v -> %d,%v -> %v %v", i, tipo, atrasado, volta, err)
		}
	}
	if _, err := inicioDe(0, false); err == nil { // boot start: never handled by a tweak
		t.Fatal("início de boot deveria ser recusado")
	}
}

func TestRegistroRecusaChaveForaDaLista(t *testing.T) {
	r := registroWindows{}
	if _, _, err := r.Ler(`SOFTWARE\Microsoft\Cryptography`, "MachineGuid"); !errors.Is(err, errChaveForaDaLista) {
		t.Fatalf("ler fora da lista: %v", err)
	}
	if err := r.Gravar(`SYSTEM\Setup`, "x", ajustes.Valor{Tipo: ajustes.ValorDWord}); !errors.Is(err, errChaveForaDaLista) {
		t.Fatalf("gravar fora da lista: %v", err)
	}
}

// Writes in HKLM: needs an administrator. Skipped (with the reason) when the test does not run elevated.
func TestRegistroWindowsGravaLeRemove(t *testing.T) {
	const chave = `SOFTWARE\Policies\Microsoft\Windows\CybertecTesteAjustes`
	r := registroWindows{}
	if err := r.Gravar(chave, "A", ajustes.Valor{Tipo: ajustes.ValorDWord, DWord: 7}); err != nil {
		if errors.Is(err, registry.ErrNotExist) || err.Error() == "Access is denied." || err.Error() == "Acesso negado." {
			t.Skip("precisa de administrador: ", err)
		}
		t.Fatal(err)
	}
	defer registry.DeleteKey(registry.LOCAL_MACHINE, chave)
	if err := r.Gravar(chave, "B", ajustes.Valor{Tipo: ajustes.ValorTexto, Texto: "Deny"}); err != nil {
		t.Fatal(err)
	}
	if v, ok, err := r.Ler(chave, "A"); err != nil || !ok || v.DWord != 7 || v.Tipo != ajustes.ValorDWord {
		t.Fatalf("A: %+v %v %v", v, ok, err)
	}
	if v, ok, err := r.Ler(chave, "B"); err != nil || !ok || v.Texto != "Deny" {
		t.Fatalf("B: %+v %v %v", v, ok, err)
	}
	if err := r.Remover(chave, "A"); err != nil {
		t.Fatal(err)
	}
	if err := r.Remover(chave, "A"); err != nil { // removing twice is fine
		t.Fatal(err)
	}
	if _, ok, err := r.Ler(chave, "A"); err != nil || ok {
		t.Fatalf("A deveria ter saído: %v %v", ok, err)
	}
	if _, ok, err := r.Ler(chave+`\NaoExiste`, "A"); err != nil || ok {
		t.Fatalf("chave que não existe: %v %v", ok, err)
	}
}
