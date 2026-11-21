package ajustes

import (
	"errors"
	"testing"
)

// Phase 3, part 2 (David, 2026-11-21): packages of the Store, optional features, reserved storage, OneDrive and the power plan. These
// need things from Windows that are not the registry, so they come through the interfaces Windows and Planos (fakes here).

type windowsFalso struct {
	apps             map[string]bool // installed
	recursos         map[string]bool // present in this Windows -> enabled; a missing key = the feature does not exist
	reservado        bool
	onedrive         bool
	pastasNoOneDrive bool
	removidos        []string
	recursosMudados  []string
}

func novoWindows() *windowsFalso {
	return &windowsFalso{apps: map[string]bool{}, recursos: map[string]bool{}}
}

func (w *windowsFalso) AppInstalado(nome string) (bool, error) { return w.apps[nome], nil }
func (w *windowsFalso) RemoverApp(nome string) error {
	w.removidos = append(w.removidos, nome)
	w.apps[nome] = false
	return nil
}
func (w *windowsFalso) RecursoAtivo(nome string) (bool, bool, error) {
	a, existe := w.recursos[nome]
	return a, existe, nil
}
func (w *windowsFalso) DefinirRecurso(nome string, ativo bool) error {
	w.recursosMudados = append(w.recursosMudados, nome)
	w.recursos[nome] = ativo
	return nil
}
func (w *windowsFalso) ArmazenamentoReservado() (bool, error) { return w.reservado, nil }
func (w *windowsFalso) DefinirArmazenamentoReservado(ativo bool) error {
	w.reservado = ativo
	return nil
}
func (w *windowsFalso) OneDriveInstalado() (bool, error) { return w.onedrive, nil }
func (w *windowsFalso) RemoverOneDrive() error {
	if w.pastasNoOneDrive {
		return ErrPastasNoOneDrive
	}
	w.onedrive = false
	return nil
}

type planosFalsos struct {
	bateria bool
	ativo   string // GUID of the active plan
	planos  map[string]bool
	criou   int
}

func novosPlanos() *planosFalsos {
	return &planosFalsos{ativo: "{balanceado}", planos: map[string]bool{"{balanceado}": true}}
}

func (p *planosFalsos) TemBateria() (bool, error) { return p.bateria, nil }
func (p *planosFalsos) DesempenhoMaximoAtivo() (bool, error) {
	return p.ativo == "{maximo-1}", nil
}
func (p *planosFalsos) AtivarDesempenhoMaximo() (string, string, error) {
	anterior := p.ativo
	p.criou++
	p.planos["{maximo-1}"] = true
	p.ativo = "{maximo-1}"
	return anterior, "{maximo-1}", nil
}
func (p *planosFalsos) Restaurar(ativo, criado string) error {
	if ativo != "" {
		p.ativo = ativo
	}
	if criado != "" {
		delete(p.planos, criado)
	}
	return nil
}

var catalogoDeWindows = []Ajuste{
	{ID: "dois_apps", SemDesfazer: true, Operacoes: []Operacao{
		{Tipo: OpApp, Nome: "Microsoft.BingNews"},
		{Tipo: OpApp, Nome: "Microsoft.BingWeather"},
	}},
	{ID: "recursos", Reinicia: true, Operacoes: []Operacao{
		{Tipo: OpRecurso, Nome: "Microsoft-Windows-Subsystem-Linux", Ativar: true},
		{Tipo: OpRecurso, Nome: "VirtualMachinePlatform", Ativar: true},
	}},
	{ID: "reservado", Operacoes: []Operacao{{Tipo: OpArmazenamentoReservado, Ativar: false}}},
	{ID: "onedrive", SemDesfazer: true, Operacoes: []Operacao{{Tipo: OpOneDrive}}},
	{ID: "plano", Operacoes: []Operacao{{Tipo: OpPlano}}},
}

func bancadaDeWindows() (*bancada, *windowsFalso, *planosFalsos) {
	b := novaBancada()
	w, p := novoWindows(), novosPlanos()
	b.m.Win, b.m.Planos = w, p
	b.m.Catalogo = append(append([]Ajuste(nil), catalogoDeTeste...), catalogoDeWindows...)
	return b, w, p
}

// ---------- packages of the Store ----------

func TestRemoverAppsRemoveOsInstaladosENaoGuardaRegistroDeDesfazer(t *testing.T) {
	b, w, _ := bancadaDeWindows()
	w.apps["Microsoft.BingNews"] = true
	w.apps["Microsoft.BingWeather"] = true
	e, err := b.m.Aplicar("dois_apps")
	if err != nil || e != EstadoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if len(w.removidos) != 2 {
		t.Fatalf("removidos %v", w.removidos)
	}
	if _, guardou := b.arm.dados["dois_apps"]; guardou {
		t.Fatal("o que não tem desfazer não guarda o valor anterior")
	}
}

func TestAppQueNaoEstaInstaladoNaoEErroEFicaAplicado(t *testing.T) {
	b, w, _ := bancadaDeWindows()
	w.apps["Microsoft.BingNews"] = true // the other one is not here
	if e, err := b.m.Aplicar("dois_apps"); err != nil || e != EstadoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if len(w.removidos) != 1 || w.removidos[0] != "Microsoft.BingNews" {
		t.Fatalf("removidos %v", w.removidos)
	}
	// nothing installed at all: still ok, nothing is done
	w.removidos = nil
	if e, err := b.m.Aplicar("dois_apps"); err != nil || e != EstadoAplicado || len(w.removidos) != 0 {
		t.Fatalf("estado %v, erro %v, removidos %v", e, err, w.removidos)
	}
}

func TestDesfazerAjusteSemDesfazerRecusaSemMexerEmNada(t *testing.T) {
	b, w, _ := bancadaDeWindows()
	w.apps["Microsoft.BingNews"] = true
	if _, err := b.m.Desfazer("dois_apps"); !errors.Is(err, ErrSemDesfazer) {
		t.Fatalf("erro %v", err)
	}
	if !w.apps["Microsoft.BingNews"] || len(w.removidos) != 0 {
		t.Fatal("nada deve mudar")
	}
	w.onedrive = true
	if _, err := b.m.Desfazer("onedrive"); !errors.Is(err, ErrSemDesfazer) {
		t.Fatalf("erro %v", err)
	}
}

func TestLerAppsDizAplicadoQuandoNenhumEstaInstalado(t *testing.T) {
	b, w, _ := bancadaDeWindows()
	if e, _ := b.m.Ler("dois_apps"); e != EstadoAplicado {
		t.Fatalf("nenhum instalado: %v", e)
	}
	w.apps["Microsoft.BingNews"] = true
	if e, _ := b.m.Ler("dois_apps"); e != EstadoParcial {
		t.Fatalf("um instalado, o outro não: %v", e)
	}
	w.apps["Microsoft.BingWeather"] = true
	if e, _ := b.m.Ler("dois_apps"); e != EstadoNaoAplicado {
		t.Fatalf("os dois instalados: %v", e)
	}
}

// ---------- optional features ----------

func TestRecursosLigamEODesfazerVoltaAoQueEra(t *testing.T) {
	b, w, _ := bancadaDeWindows()
	w.recursos["Microsoft-Windows-Subsystem-Linux"] = false
	w.recursos["VirtualMachinePlatform"] = true // already on
	e, err := b.m.Aplicar("recursos")
	if err != nil || e != EstadoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if !w.recursos["Microsoft-Windows-Subsystem-Linux"] {
		t.Fatal("o recurso não foi ligado")
	}
	e, err = b.m.Desfazer("recursos")
	if err != nil || e != EstadoNaoAplicado && e != EstadoParcial {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if w.recursos["Microsoft-Windows-Subsystem-Linux"] {
		t.Fatal("o recurso que estava desligado deveria voltar a desligado")
	}
	if !w.recursos["VirtualMachinePlatform"] {
		t.Fatal("o recurso que já estava ligado deve continuar ligado")
	}
}

func TestRecursoQueEsteWindowsNaoTemEPuladoETodosAusentesNaoSeAplica(t *testing.T) {
	b, w, _ := bancadaDeWindows()
	w.recursos["VirtualMachinePlatform"] = false // the other one does not exist in this edition
	if e, err := b.m.Aplicar("recursos"); err != nil || e != EstadoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	b2, _, _ := bancadaDeWindows()
	if _, err := b2.m.Aplicar("recursos"); !errors.Is(err, ErrNaoSeAplica) {
		t.Fatalf("nenhum recurso existe: erro %v", err)
	}
}

// ---------- reserved storage ----------

func TestArmazenamentoReservadoDesligaEODesfazVolta(t *testing.T) {
	b, w, _ := bancadaDeWindows()
	w.reservado = true
	if e, err := b.m.Aplicar("reservado"); err != nil || e != EstadoAplicado || w.reservado {
		t.Fatalf("estado %v, erro %v, reservado %v", e, err, w.reservado)
	}
	if e, err := b.m.Desfazer("reservado"); err != nil || e != EstadoNaoAplicado || !w.reservado {
		t.Fatalf("estado %v, erro %v, reservado %v", e, err, w.reservado)
	}
}

// ---------- OneDrive ----------

func TestOneDriveRemoveEDizQueNaoSeAplicaSeNaoEstaInstalado(t *testing.T) {
	b, w, _ := bancadaDeWindows()
	w.onedrive = true
	if e, err := b.m.Aplicar("onedrive"); err != nil || e != EstadoAplicado || w.onedrive {
		t.Fatalf("estado %v, erro %v, onedrive %v", e, err, w.onedrive)
	}
	if e, err := b.m.Aplicar("onedrive"); err != nil || e != EstadoAplicado {
		t.Fatalf("já removido: estado %v, erro %v", e, err)
	}
}

func TestOneDriveComPastasDentroNaoRemoveNada(t *testing.T) {
	b, w, _ := bancadaDeWindows()
	w.onedrive, w.pastasNoOneDrive = true, true
	if _, err := b.m.Aplicar("onedrive"); !errors.Is(err, ErrPastasNoOneDrive) {
		t.Fatalf("erro %v", err)
	}
	if !w.onedrive {
		t.Fatal("o OneDrive foi removido mesmo com as pastas dentro dele")
	}
}

// ---------- power plan ----------

func TestPlanoDeEnergiaNaoSeAplicaEmNotebook(t *testing.T) {
	b, _, p := bancadaDeWindows()
	p.bateria = true
	if _, err := b.m.Aplicar("plano"); !errors.Is(err, ErrNaoSeAplica) {
		t.Fatalf("erro %v", err)
	}
	if p.criou != 0 {
		t.Fatal("não pode criar plano em notebook")
	}
}

func TestPlanoDeEnergiaCriaEODesfazVoltaAoAnteriorEApagaOCriado(t *testing.T) {
	b, _, p := bancadaDeWindows()
	e, err := b.m.Aplicar("plano")
	if err != nil || e != EstadoAplicado || p.ativo != "{maximo-1}" {
		t.Fatalf("estado %v, erro %v, ativo %s", e, err, p.ativo)
	}
	if b.arm.dados["plano"][0].Criado != "{maximo-1}" || b.arm.dados["plano"][0].Texto != "{balanceado}" {
		t.Fatalf("o registro guarda o plano anterior e o criado: %+v", b.arm.dados["plano"])
	}
	e, err = b.m.Desfazer("plano")
	if err != nil || e != EstadoNaoAplicado {
		t.Fatalf("estado %v, erro %v", e, err)
	}
	if p.ativo != "{balanceado}" || p.planos["{maximo-1}"] {
		t.Fatalf("ativo %s, planos %v", p.ativo, p.planos)
	}
}

func TestSemOAcessoAoWindowsOsAjustesNovosFalham(t *testing.T) {
	b := novaBancada() // Win and Planos are nil: fails closed
	b.m.Catalogo = append(append([]Ajuste(nil), catalogoDeTeste...), catalogoDeWindows...)
	for _, id := range []string{"dois_apps", "recursos", "reservado", "onedrive", "plano"} {
		if _, err := b.m.Aplicar(id); err == nil {
			t.Errorf("%s: sem acesso ao Windows tem de falhar", id)
		}
	}
	if len(b.arm.dados) != 0 {
		t.Fatal("nada deve ser guardado")
	}
}
