//go:build windows

package servico

import (
	"testing"

	"golang.org/x/sys/windows"

	"cybertec/agente/internal/ajustes"
)

// Real registry, the profile of the user running the test (it is loaded and writable without administrator rights). The value used is a
// throwaway name under an allowed key; it is removed at the end.
const chaveDoTesteDePerfil = `Control Panel\Mouse`
const valorDoTesteDePerfil = "CybertecTesteAjusteUsuario"

func meuSID(t *testing.T) string {
	t.Helper()
	tok := windows.GetCurrentProcessToken()
	u, err := tok.GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	return u.User.Sid.String()
}

func TestPerfisWindowsListaGravaELeNoPerfilCarregado(t *testing.T) {
	p := perfisWindows{}
	sid := meuSID(t)
	sids, err := p.Carregados()
	if err != nil {
		t.Fatal(err)
	}
	achou := false
	for _, s := range sids {
		if s == sid {
			achou = true
		}
		if !reSID.MatchString(s) {
			t.Errorf("%q não é um SID de conta", s)
		}
	}
	if !achou {
		t.Skipf("o perfil %s não aparece carregado (sessão sem HKEY_USERS do usuário)", sid)
	}
	defer p.Remover(sid, chaveDoTesteDePerfil, valorDoTesteDePerfil)

	if err := p.Gravar(sid, chaveDoTesteDePerfil, valorDoTesteDePerfil, ajustes.Valor{Tipo: ajustes.ValorTexto, Texto: "58"}); err != nil {
		t.Fatal(err)
	}
	v, existe, err := p.Ler(sid, chaveDoTesteDePerfil, valorDoTesteDePerfil)
	if err != nil || !existe || v.Texto != "58" {
		t.Fatalf("leu %+v existe=%v err=%v", v, existe, err)
	}
	if err := p.Gravar(sid, chaveDoTesteDePerfil, valorDoTesteDePerfil, ajustes.Valor{Tipo: ajustes.ValorDWord, DWord: 7}); err != nil {
		t.Fatal(err)
	}
	if v, _, _ := p.Ler(sid, chaveDoTesteDePerfil, valorDoTesteDePerfil); v.Tipo != ajustes.ValorDWord || v.DWord != 7 {
		t.Fatalf("leu %+v", v)
	}
	if err := p.Remover(sid, chaveDoTesteDePerfil, valorDoTesteDePerfil); err != nil {
		t.Fatal(err)
	}
	if _, existe, _ := p.Ler(sid, chaveDoTesteDePerfil, valorDoTesteDePerfil); existe {
		t.Fatal("o valor deveria ter sido removido")
	}
	if err := p.Remover(sid, chaveDoTesteDePerfil, valorDoTesteDePerfil); err != nil {
		t.Fatalf("remover o que não existe não é erro: %v", err)
	}
}

func TestPerfisWindowsRecusaPerfilNaoCarregadoEChaveForaDaLista(t *testing.T) {
	p := perfisWindows{}
	naoCarregado := "S-1-5-21-111111111-222222222-333333333-9999"
	if err := p.Gravar(naoCarregado, chaveDoTesteDePerfil, valorDoTesteDePerfil, ajustes.Valor{Tipo: ajustes.ValorDWord, DWord: 1}); err == nil {
		t.Fatal("gravou em perfil que não está carregado")
	}
	// Writing must not have created the key of the profile.
	if err := perfilCarregado(naoCarregado); err == nil {
		t.Fatal("a gravação criou HKEY_USERS\\<SID> de um perfil que não estava carregado")
	}
	sid := meuSID(t)
	for _, ruim := range []string{`Software\Microsoft\Windows\CurrentVersion\Run`, `Control Panel\Desktop`, `..\Control Panel\Mouse`, ``} {
		if err := p.Gravar(sid, ruim, valorDoTesteDePerfil, ajustes.Valor{Tipo: ajustes.ValorDWord, DWord: 1}); err == nil {
			t.Errorf("gravou na chave %q, fora da lista", ruim)
		}
	}
	for _, sidRuim := range []string{".DEFAULT", "S-1-5-18", sid + "_Classes", `S-1-5-21-1\..`, ""} {
		if err := p.Gravar(sidRuim, chaveDoTesteDePerfil, valorDoTesteDePerfil, ajustes.Valor{Tipo: ajustes.ValorDWord, DWord: 1}); err == nil {
			t.Errorf("gravou no perfil %q, que não é de conta de usuário", sidRuim)
		}
	}
}
