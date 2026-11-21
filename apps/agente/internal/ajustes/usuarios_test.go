package ajustes

import (
	"errors"
	"testing"
)

// Phase 2 (David, 2026-11-19 design, "alcance usuario"): a tweak may write a value in the registry of the user profiles that are loaded
// (people with a session open). The previous value is kept PER PROFILE, so the undo gives each person back what they had.

type perfisFalsos struct {
	carregados []string
	valores    map[string]map[chaveNome]Valor
	gravadoEm  []string // every profile written, in order
}

func novosPerfis(sids ...string) *perfisFalsos {
	p := &perfisFalsos{valores: map[string]map[chaveNome]Valor{}}
	for _, s := range sids {
		p.carregar(s)
	}
	return p
}

func (p *perfisFalsos) carregar(sid string) {
	p.carregados = append(p.carregados, sid)
	if p.valores[sid] == nil {
		p.valores[sid] = map[chaveNome]Valor{}
	}
}

func (p *perfisFalsos) descarregar(sid string) {
	var r []string
	for _, s := range p.carregados {
		if s != sid {
			r = append(r, s)
		}
	}
	p.carregados = r
}

func (p *perfisFalsos) estaCarregado(sid string) bool {
	for _, s := range p.carregados {
		if s == sid {
			return true
		}
	}
	return false
}

func (p *perfisFalsos) Carregados() ([]string, error) {
	return append([]string(nil), p.carregados...), nil
}
func (p *perfisFalsos) Ler(sid, chave, nome string) (Valor, bool, error) {
	if !p.estaCarregado(sid) {
		return Valor{}, false, errors.New("perfil não carregado")
	}
	v, ok := p.valores[sid][chaveNome{chave, nome}]
	return v, ok, nil
}
func (p *perfisFalsos) Gravar(sid, chave, nome string, v Valor) error {
	if !p.estaCarregado(sid) {
		return errors.New("perfil não carregado")
	}
	p.gravadoEm = append(p.gravadoEm, sid)
	p.valores[sid][chaveNome{chave, nome}] = v
	return nil
}
func (p *perfisFalsos) Remover(sid, chave, nome string) error {
	if !p.estaCarregado(sid) {
		return errors.New("perfil não carregado")
	}
	delete(p.valores[sid], chaveNome{chave, nome})
	return nil
}

const chaveUsuario = `Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced`

var tema = Ajuste{ID: "do_usuario", Operacoes: []Operacao{
	{Tipo: OpRegistroUsuario, Chave: chaveUsuario, Nome: "HideFileExt", Aplicar: dword(0), Padrao: dword(1)},
	{Tipo: OpRegistroUsuario, Chave: chaveUsuario, Nome: "Extra", Aplicar: dword(1), PadraoRemover: true},
}}

func bancadaDeUsuarios(sids ...string) (*bancada, *perfisFalsos) {
	b := novaBancada()
	p := novosPerfis(sids...)
	b.m.Usr = p
	b.m.Catalogo = append(append([]Ajuste(nil), catalogoDeTeste...), tema)
	return b, p
}

func TestAjusteDoUsuarioGravaEmCadaPerfilCarregadoEDesfazDevolveACadaUm(t *testing.T) {
	b, p := bancadaDeUsuarios("S-1-5-21-1-1000", "S-1-5-21-1-1001")
	p.valores["S-1-5-21-1-1000"][chaveNome{chaveUsuario, "HideFileExt"}] = dword(5) // had its own value
	// the second profile had no value at all

	e, err := b.m.Aplicar("do_usuario")
	if err != nil || e != EstadoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	for _, sid := range []string{"S-1-5-21-1-1000", "S-1-5-21-1-1001"} {
		if p.valores[sid][chaveNome{chaveUsuario, "HideFileExt"}] != dword(0) || p.valores[sid][chaveNome{chaveUsuario, "Extra"}] != dword(1) {
			t.Fatalf("%s: %+v", sid, p.valores[sid])
		}
	}

	e, err = b.m.Desfazer("do_usuario")
	if err != nil || e != EstadoNaoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if p.valores["S-1-5-21-1-1000"][chaveNome{chaveUsuario, "HideFileExt"}] != dword(5) {
		t.Fatal("o primeiro perfil não voltou ao valor que tinha")
	}
	if _, ok := p.valores["S-1-5-21-1-1001"][chaveNome{chaveUsuario, "HideFileExt"}]; ok {
		t.Fatal("o segundo perfil não tinha o valor: tem de ficar sem (o padrão do ajuste só vale sem registro anterior)")
	}
	if _, ok := p.valores["S-1-5-21-1-1001"][chaveNome{chaveUsuario, "Extra"}]; ok {
		t.Fatal("valor que não existia antes voltou a existir")
	}
}

func TestSemPerfilCarregadoOAjusteDoUsuarioNaoSeAplica(t *testing.T) {
	b, _ := bancadaDeUsuarios()
	if _, err := b.m.Aplicar("do_usuario"); !errors.Is(err, ErrNaoSeAplica) {
		t.Fatalf("erro %v", err)
	}
	if len(b.arm.dados) != 0 {
		t.Fatal("nada deve ser guardado")
	}
}

func TestPerfilQueChegouDepoisNaoEMexidoNoDesfazer(t *testing.T) {
	b, p := bancadaDeUsuarios("S-1-5-21-1-1000")
	if _, err := b.m.Aplicar("do_usuario"); err != nil {
		t.Fatal(err)
	}
	p.carregar("S-1-5-21-1-1002")
	p.valores["S-1-5-21-1-1002"][chaveNome{chaveUsuario, "HideFileExt"}] = dword(9) // the new person's own choice

	if e, _ := b.m.Ler("do_usuario"); e != EstadoParcial {
		t.Fatalf("com um perfil aplicado e outro não, o estado é parcial; veio %v", e)
	}
	if _, err := b.m.Desfazer("do_usuario"); err != nil {
		t.Fatal(err)
	}
	if p.valores["S-1-5-21-1-1002"][chaveNome{chaveUsuario, "HideFileExt"}] != dword(9) {
		t.Fatal("o desfazer mexeu no perfil que o ajuste nunca tocou")
	}
}

func TestSegundoAplicarCompletaOsPerfisNovosSemApagarOsAnteriores(t *testing.T) {
	b, p := bancadaDeUsuarios("S-1-5-21-1-1000")
	p.valores["S-1-5-21-1-1000"][chaveNome{chaveUsuario, "HideFileExt"}] = dword(5)
	if _, err := b.m.Aplicar("do_usuario"); err != nil {
		t.Fatal(err)
	}
	p.carregar("S-1-5-21-1-1002")
	p.valores["S-1-5-21-1-1002"][chaveNome{chaveUsuario, "HideFileExt"}] = dword(9)
	if e, err := b.m.Aplicar("do_usuario"); err != nil || e != EstadoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if _, err := b.m.Desfazer("do_usuario"); err != nil {
		t.Fatal(err)
	}
	if p.valores["S-1-5-21-1-1000"][chaveNome{chaveUsuario, "HideFileExt"}] != dword(5) {
		t.Fatal("o segundo aplicar apagou o valor guardado do primeiro perfil (guardou o valor já alterado)")
	}
	if p.valores["S-1-5-21-1-1002"][chaveNome{chaveUsuario, "HideFileExt"}] != dword(9) {
		t.Fatal("o perfil novo não voltou ao valor que tinha")
	}
}

func TestNuncaGravaEmPerfilQueSaiu(t *testing.T) {
	b, p := bancadaDeUsuarios("S-1-5-21-1-1000", "S-1-5-21-1-1001")
	if _, err := b.m.Aplicar("do_usuario"); err != nil {
		t.Fatal(err)
	}
	p.descarregar("S-1-5-21-1-1001")
	p.gravadoEm = nil
	if _, err := b.m.Desfazer("do_usuario"); err != nil {
		t.Fatalf("um perfil que saiu não pode fazer o desfazer falhar: %v", err)
	}
	for _, sid := range p.gravadoEm {
		if sid == "S-1-5-21-1-1001" {
			t.Fatal("gravou em perfil que não está carregado")
		}
	}
}

func TestSemOAcessoAosPerfisOAjusteDoUsuarioNaoFazNada(t *testing.T) {
	b := novaBancada() // Usr is nil: the engine fails closed
	b.m.Catalogo = append(append([]Ajuste(nil), catalogoDeTeste...), tema)
	if _, err := b.m.Aplicar("do_usuario"); err == nil {
		t.Fatal("sem acesso aos perfis tem de falhar")
	}
	if len(b.arm.dados) != 0 {
		t.Fatal("nada deve ser guardado")
	}
}

func TestFalhaNoMeioDesfazOQueJaFoiGravadoNosPerfis(t *testing.T) {
	b, p := bancadaDeUsuarios("S-1-5-21-1-1000")
	b.m.Catalogo = append(b.m.Catalogo, Ajuste{ID: "usuario_e_maquina", Operacoes: []Operacao{
		{Tipo: OpRegistroUsuario, Chave: chaveUsuario, Nome: "HideFileExt", Aplicar: dword(0), Padrao: dword(1)},
		{Tipo: OpRegistro, Chave: chaveTeste, Nome: "Q", Aplicar: dword(1), PadraoRemover: true},
	}})
	b.reg.falharNaN = 1 // the machine write (after the profile write) fails
	p.valores["S-1-5-21-1-1000"][chaveNome{chaveUsuario, "HideFileExt"}] = dword(5)
	if _, err := b.m.Aplicar("usuario_e_maquina"); err == nil {
		t.Fatal("esperava erro")
	}
	if p.valores["S-1-5-21-1-1000"][chaveNome{chaveUsuario, "HideFileExt"}] != dword(5) {
		t.Fatal("a gravação feita no perfil não foi desfeita")
	}
}
