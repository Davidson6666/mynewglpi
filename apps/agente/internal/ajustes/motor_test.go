package ajustes

import (
	"errors"
	"strings"
	"testing"
)

// ---------- fakes ----------

type chaveNome struct{ chave, nome string }

type registroFalso struct {
	valores    map[chaveNome]Valor
	gravacoes  int
	falharNaN  int // the Nth Gravar fails (0 = never)
	leituras   int
	falharLeit bool
}

func novoRegistro() *registroFalso { return &registroFalso{valores: map[chaveNome]Valor{}} }

func (r *registroFalso) Ler(chave, nome string) (Valor, bool, error) {
	r.leituras++
	if r.falharLeit {
		return Valor{}, false, errors.New("leitura")
	}
	v, ok := r.valores[chaveNome{chave, nome}]
	return v, ok, nil
}
func (r *registroFalso) Gravar(chave, nome string, v Valor) error {
	r.gravacoes++
	if r.falharNaN != 0 && r.gravacoes == r.falharNaN {
		return errors.New("acesso negado")
	}
	r.valores[chaveNome{chave, nome}] = v
	return nil
}
func (r *registroFalso) Remover(chave, nome string) error {
	delete(r.valores, chaveNome{chave, nome})
	return nil
}

type servicosFalsos struct {
	inicio    map[string]Inicio
	parados   map[string]bool
	iniciados map[string]bool
}

func novosServicos() *servicosFalsos {
	return &servicosFalsos{inicio: map[string]Inicio{}, parados: map[string]bool{}, iniciados: map[string]bool{}}
}
func (s *servicosFalsos) Inicio(nome string) (Inicio, bool, error) {
	i, ok := s.inicio[nome]
	return i, ok, nil
}
func (s *servicosFalsos) DefinirInicio(nome string, i Inicio) error {
	if _, ok := s.inicio[nome]; !ok {
		return errors.New("não existe")
	}
	s.inicio[nome] = i
	return nil
}
func (s *servicosFalsos) Parar(nome string) error   { s.parados[nome] = true; return nil }
func (s *servicosFalsos) Iniciar(nome string) error { s.iniciados[nome] = true; return nil }

type energiaFalsa struct{ ligada bool }

func (e *energiaFalsa) Hibernacao() (bool, error)           { return e.ligada, nil }
func (e *energiaFalsa) DefinirHibernacao(ligada bool) error { e.ligada = ligada; return nil }

type armazemFalso struct{ dados map[string][]Anterior }

func (a *armazemFalso) Carregar() (map[string][]Anterior, error) {
	c := map[string][]Anterior{}
	for k, v := range a.dados {
		c[k] = append([]Anterior(nil), v...)
	}
	return c, nil
}
func (a *armazemFalso) Salvar(d map[string][]Anterior) error {
	a.dados = map[string][]Anterior{}
	for k, v := range d {
		a.dados[k] = append([]Anterior(nil), v...)
	}
	return nil
}

const chaveTeste = `SOFTWARE\Policies\Microsoft\Windows\Teste`

func dword(n uint32) Valor { return Valor{Tipo: ValorDWord, DWord: n} }

var catalogoDeTeste = []Ajuste{
	{ID: "dois_valores", Operacoes: []Operacao{
		{Tipo: OpRegistro, Chave: chaveTeste, Nome: "A", Aplicar: dword(0), PadraoRemover: true},
		{Tipo: OpRegistro, Chave: chaveTeste, Nome: "B", Aplicar: dword(1), Padrao: dword(0)},
	}},
	{ID: "tres_valores", Operacoes: []Operacao{
		{Tipo: OpRegistro, Chave: chaveTeste, Nome: "X", Aplicar: dword(1), PadraoRemover: true},
		{Tipo: OpRegistro, Chave: chaveTeste, Nome: "Y", Aplicar: dword(1), PadraoRemover: true},
		{Tipo: OpRegistro, Chave: chaveTeste, Nome: "Z", Aplicar: dword(1), PadraoRemover: true},
	}},
	{ID: "com_servico", Operacoes: []Operacao{
		{Tipo: OpRegistro, Chave: chaveTeste, Nome: "S", Aplicar: dword(1), PadraoRemover: true},
		{Tipo: OpServico, Nome: "lfsvc", InicioAplicar: InicioDesabilitado, InicioPadrao: InicioManual},
		{Tipo: OpServico, Nome: "SoNoPro", InicioAplicar: InicioDesabilitado, InicioPadrao: InicioAutomatico},
	}},
	{ID: "so_servico_ausente", Operacoes: []Operacao{
		{Tipo: OpServico, Nome: "NaoExiste", InicioAplicar: InicioDesabilitado, InicioPadrao: InicioManual},
	}},
	{ID: "hibernar", Operacoes: []Operacao{{Tipo: OpHibernacao, Hibernar: false}}},
	{ID: "servico_protegido", Operacoes: []Operacao{
		{Tipo: OpRegistro, Chave: chaveTeste, Nome: "P", Aplicar: dword(1), PadraoRemover: true},
		{Tipo: OpServico, Nome: "WinDefend", InicioAplicar: InicioDesabilitado, InicioPadrao: InicioAutomatico},
	}},
}

func protegidoDeTeste(nome string) bool {
	b := strings.ToLower(nome)
	return b == "windefend" || strings.HasPrefix(b, "cybertec") || strings.HasPrefix(b, "anydesk")
}

type bancada struct {
	reg *registroFalso
	svc *servicosFalsos
	pot *energiaFalsa
	arm *armazemFalso
	m   Motor
}

func novaBancada() *bancada {
	b := &bancada{reg: novoRegistro(), svc: novosServicos(), pot: &energiaFalsa{ligada: true}, arm: &armazemFalso{}}
	b.svc.inicio["lfsvc"] = InicioManual
	b.svc.inicio["WinDefend"] = InicioAutomatico
	b.m = Motor{Reg: b.reg, Svc: b.svc, Pot: b.pot, Arm: b.arm, Catalogo: catalogoDeTeste, Protegido: protegidoDeTeste}
	return b
}

// ---------- tests ----------

func TestAplicarGravaOsValoresEGuardaOsAnteriores(t *testing.T) {
	b := novaBancada()
	b.reg.valores[chaveNome{chaveTeste, "B"}] = dword(7)
	e, err := b.m.Aplicar("dois_valores")
	if err != nil || e != EstadoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if b.reg.valores[chaveNome{chaveTeste, "A"}] != dword(0) || b.reg.valores[chaveNome{chaveTeste, "B"}] != dword(1) {
		t.Fatalf("valores %+v", b.reg.valores)
	}
	g := b.arm.dados["dois_valores"]
	if len(g) != 2 || g[0].Existia || !g[1].Existia || g[1].Valor != dword(7) {
		t.Fatalf("guardado %+v", g)
	}
}

func TestLerDizAplicadoNaoAplicadoEParcial(t *testing.T) {
	b := novaBancada()
	if e, _ := b.m.Ler("dois_valores"); e != EstadoNaoAplicado {
		t.Fatalf("antes: %v", e)
	}
	b.reg.valores[chaveNome{chaveTeste, "A"}] = dword(0)
	if e, _ := b.m.Ler("dois_valores"); e != EstadoParcial {
		t.Fatalf("metade: %v", e)
	}
	b.reg.valores[chaveNome{chaveTeste, "B"}] = dword(1)
	if e, _ := b.m.Ler("dois_valores"); e != EstadoAplicado {
		t.Fatalf("tudo: %v", e)
	}
	b.reg.falharLeit = true
	if e, _ := b.m.Ler("dois_valores"); e != EstadoDesconhecido {
		t.Fatalf("sem leitura: %v", e)
	}
}

func TestDesfazerRestauraOValorAnteriorInclusiveOTipo(t *testing.T) {
	b := novaBancada()
	antes := Valor{Tipo: ValorTexto, Texto: "1"} // a string where the tweak writes a DWORD
	b.reg.valores[chaveNome{chaveTeste, "B"}] = antes
	if _, err := b.m.Aplicar("dois_valores"); err != nil {
		t.Fatal(err)
	}
	e, err := b.m.Desfazer("dois_valores")
	if err != nil || e != EstadoNaoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if b.reg.valores[chaveNome{chaveTeste, "B"}] != antes {
		t.Fatalf("o tipo ou o valor anterior se perdeu: %+v", b.reg.valores[chaveNome{chaveTeste, "B"}])
	}
	if _, ok := b.arm.dados["dois_valores"]; ok {
		t.Fatal("o guardado deveria sair depois de desfazer")
	}
}

func TestDesfazerRemoveOQueNaoExistia(t *testing.T) {
	b := novaBancada()
	if _, err := b.m.Aplicar("dois_valores"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.m.Desfazer("dois_valores"); err != nil {
		t.Fatal(err)
	}
	for _, n := range []string{"A", "B"} {
		if _, ok := b.reg.valores[chaveNome{chaveTeste, n}]; ok {
			t.Fatalf("%s deveria ter sido removido", n)
		}
	}
}

func TestAplicarDuasVezesNaoSobrescreveOGuardado(t *testing.T) {
	b := novaBancada()
	b.reg.valores[chaveNome{chaveTeste, "B"}] = dword(7)
	if _, err := b.m.Aplicar("dois_valores"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.m.Aplicar("dois_valores"); err != nil {
		t.Fatal(err)
	}
	if g := b.arm.dados["dois_valores"]; g[1].Valor != dword(7) {
		t.Fatalf("o segundo aplicar trocou o guardado: %+v", g)
	}
	if _, err := b.m.Desfazer("dois_valores"); err != nil {
		t.Fatal(err)
	}
	if b.reg.valores[chaveNome{chaveTeste, "B"}] != dword(7) {
		t.Fatal("o desfazer não voltou ao valor de antes do primeiro aplicar")
	}
}

func TestDesfazerSemGuardadoUsaOPadraoDoCatalogo(t *testing.T) {
	b := novaBancada()
	b.reg.valores[chaveNome{chaveTeste, "A"}] = dword(0)
	b.reg.valores[chaveNome{chaveTeste, "B"}] = dword(1)
	b.svc.inicio["lfsvc"] = InicioDesabilitado
	if _, err := b.m.Desfazer("dois_valores"); err != nil {
		t.Fatal(err)
	}
	if _, ok := b.reg.valores[chaveNome{chaveTeste, "A"}]; ok {
		t.Fatal("A tem padrão 'remover'")
	}
	if b.reg.valores[chaveNome{chaveTeste, "B"}] != dword(0) {
		t.Fatal("B tem padrão 0")
	}
	if _, err := b.m.Desfazer("com_servico"); err != nil {
		t.Fatal(err)
	}
	if b.svc.inicio["lfsvc"] != InicioManual {
		t.Fatalf("lfsvc: %v", b.svc.inicio["lfsvc"])
	}
}

func TestServicoQueNaoExisteNaoDerrubaOsOutrosItens(t *testing.T) {
	b := novaBancada()
	e, err := b.m.Aplicar("com_servico")
	if err != nil || e != EstadoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if b.svc.inicio["lfsvc"] != InicioDesabilitado || !b.svc.parados["lfsvc"] {
		t.Fatal("lfsvc deveria estar desabilitado e parado")
	}
	if _, err := b.m.Aplicar("so_servico_ausente"); !errors.Is(err, ErrNaoSeAplica) {
		t.Fatalf("nada a fazer deveria ser ErrNaoSeAplica, veio %v", err)
	}
	if _, ok := b.arm.dados["so_servico_ausente"]; ok {
		t.Fatal("nada aplicado: não deveria guardar nada")
	}
}

func TestFalhaNoMeioDesfazOQueJaFoi(t *testing.T) {
	b := novaBancada()
	b.reg.falharNaN = 2
	if _, err := b.m.Aplicar("tres_valores"); err == nil {
		t.Fatal("deveria falhar")
	}
	for _, n := range []string{"X", "Y", "Z"} {
		if _, ok := b.reg.valores[chaveNome{chaveTeste, n}]; ok {
			t.Fatalf("%s ficou gravado depois da falha", n)
		}
	}
	if _, ok := b.arm.dados["tres_valores"]; ok {
		t.Fatal("o guardado de uma aplicação que falhou deveria sair")
	}
}

func TestIDForaDoCatalogoERecusado(t *testing.T) {
	b := novaBancada()
	for _, f := range []func(string) (Estado, error){b.m.Aplicar, b.m.Desfazer, b.m.Ler} {
		if _, err := f(`..\HKLM\SOFTWARE`); !errors.Is(err, ErrForaDoCatalogo) {
			t.Fatalf("veio %v", err)
		}
	}
	if b.reg.leituras != 0 || b.reg.gravacoes != 0 {
		t.Fatal("um id fora do catálogo não pode tocar o registro")
	}
}

func TestServicoProtegidoNuncaEMexido(t *testing.T) {
	b := novaBancada()
	if _, err := b.m.Aplicar("servico_protegido"); !errors.Is(err, ErrProtegido) {
		t.Fatalf("veio %v", err)
	}
	if b.reg.gravacoes != 0 || b.svc.inicio["WinDefend"] != InicioAutomatico {
		t.Fatal("nada pode mudar num ajuste com serviço protegido")
	}
	b.m.Protegido = nil // without the check, every service counts as protected (fails closed)
	if _, err := b.m.Aplicar("com_servico"); !errors.Is(err, ErrProtegido) {
		t.Fatalf("sem a função de proteção deveria recusar, veio %v", err)
	}
}

func TestHibernacaoAplicaEDesfaz(t *testing.T) {
	b := novaBancada()
	if e, err := b.m.Aplicar("hibernar"); err != nil || e != EstadoAplicado || b.pot.ligada {
		t.Fatalf("estado %v, erro %v, ligada %v", e, err, b.pot.ligada)
	}
	if _, err := b.m.Desfazer("hibernar"); err != nil || !b.pot.ligada {
		t.Fatalf("erro %v, ligada %v", err, b.pot.ligada)
	}
}

// A service that was "automatic (delayed start)", like Windows Search, goes back to exactly that, and is started.
func TestDesfazerVoltaAutomaticoAtrasadoEInicia(t *testing.T) {
	b := novaBancada()
	b.svc.inicio["lfsvc"] = InicioAutomaticoAtrasado
	if _, err := b.m.Aplicar("com_servico"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.m.Desfazer("com_servico"); err != nil {
		t.Fatal(err)
	}
	if b.svc.inicio["lfsvc"] != InicioAutomaticoAtrasado || !b.svc.iniciados["lfsvc"] {
		t.Fatalf("início %v, iniciado %v", b.svc.inicio["lfsvc"], b.svc.iniciados["lfsvc"])
	}
}

// A kept record of another version of the catalog (different number of operations) must not break the apply (it would index past the end).
func TestAplicarComGuardadoDeOutraVersaoDoCatalogo(t *testing.T) {
	b := novaBancada()
	b.arm.dados = map[string][]Anterior{"dois_valores": {{Existia: true, Valor: dword(9)}}} // the catalog has two operations now
	e, err := b.m.Aplicar("dois_valores")
	if err != nil || e != EstadoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if g := b.arm.dados["dois_valores"]; len(g) != 2 {
		t.Fatalf("o guardado deveria ser refeito com as duas operações: %+v", g)
	}
}

func TestLerTodosCobreOCatalogo(t *testing.T) {
	b := novaBancada()
	todos := b.m.LerTodos()
	if len(todos) != len(catalogoDeTeste) {
		t.Fatalf("%d de %d", len(todos), len(catalogoDeTeste))
	}
}
