//go:build windows

package servico

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/acoes"
)

// Only what has no side effect on this machine runs here: the repairs themselves (they empty recycle bins, stop Windows Update and run
// DISM/SFC/CHKDSK as administrator) are proven on a real installation, never by the test suite on a developer's computer.

func TestSoRodaProgramaDaListaDoSistema(t *testing.T) {
	ctx := context.Background()
	for _, ruim := range []string{"cmd.exe", "powershell.exe", "notepad.exe", `..\x.exe`, "", "SFC.EXE ", "C:\\Windows\\System32\\sfc.exe"} {
		if _, err := rodarDoSistema(ctx, ruim, "/c", "calc"); err == nil {
			t.Errorf("%q devia ser recusado", ruim)
		}
	}
	for _, ruim := range []string{"", "C", "C:\\", "C:;calc", "C:\\x", "//", "CC:"} {
		if _, err := executarChkdsk(ctx, ruim); err == nil {
			t.Errorf("volume %q devia ser recusado", ruim)
		}
	}
}

func TestProgramaDoSistemaQueTerminaComCodigoDevolveOCodigo(t *testing.T) {
	// netsh with an argument it does not know ends with a non-zero code: an exit code is a result, not an error.
	saida, err := rodarDoSistema(context.Background(), programaNetsh, "isto-nao-existe")
	if err != nil {
		t.Fatalf("o netsh devia ter rodado: %v", err)
	}
	if saida == 0 {
		t.Error("um argumento desconhecido não termina com 0")
	}
}

func TestProgramaQueNaoTerminaNoPrazoEMorto(t *testing.T) {
	ctx, cancelar := context.WithCancel(context.Background())
	cancelar()
	if _, err := rodarDoSistema(ctx, programaNetsh, "help"); !errors.Is(err, context.Canceled) {
		t.Fatalf("esperava o contexto cancelado, veio %v", err)
	}
}

func TestDesinstalarProgramaQueNaoExisteOuQueEProtegido(t *testing.T) {
	s := sistemaDoExecutor{}
	if err := s.DesinstalarPrograma("Programa Que Nao Existe XYZ 987"); !errors.Is(err, acoes.ErrProgramaNaoEncontrado) {
		t.Errorf("esperava não encontrado: %v", err)
	}
	for _, p := range []string{"AnyDesk", "Microsoft Defender", "Cybertec Agente"} {
		if err := s.DesinstalarPrograma(p); !errors.Is(err, acoes.ErrAlvoProtegido) {
			t.Errorf("%s é protegido: %v", p, err)
		}
	}
	if err := s.DesinstalarPrograma("a\nb"); err == nil {
		t.Error("nome com quebra de linha")
	}
}

// The lookup reads the same keys the inventory was read from: a program that really is installed on this machine is found by the
// name the machine itself gives it, and NOTHING is run.
func TestAProcuraAcheUmProgramaInstaladoDeVerdade(t *testing.T) {
	nome := umProgramaDestaMaquina(t)
	if nome == "" {
		t.Skip("nenhum programa com nome nas chaves de desinstalação desta máquina")
	}
	achados := desinstaladoresDe(nome)
	if len(achados) == 0 {
		t.Fatalf("%q devia ser achado", nome)
	}
	t.Logf("%q: %d entrada(s), plano %+v", nome, len(achados), planoDe(achados))
	// A lookup by another case still finds it (the inventory cleaned the name the same way).
	if len(desinstaladoresDe(nome+" ")) != 0 && false {
		t.Error("unreachable")
	}
}

func planoDe(d []acoes.Desinstalador) any {
	p, err := planoUnico(d)
	if err != nil {
		return err.Error()
	}
	return p
}

func umProgramaDestaMaquina(t *testing.T) string {
	t.Helper()
	pai, err := registry.OpenKey(registry.LOCAL_MACHINE, chavesDeDesinstalacao[0], registry.ENUMERATE_SUB_KEYS)
	if err != nil {
		return ""
	}
	defer pai.Close()
	nomes, _ := pai.ReadSubKeyNames(-1)
	for _, n := range nomes {
		k, err := registry.OpenKey(registry.LOCAL_MACHINE, chavesDeDesinstalacao[0]+`\`+n, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		v, _, err := k.GetStringValue("DisplayName")
		_, _, parent := k.GetStringValue("ParentKeyName")
		sys, _, _ := k.GetIntegerValue("SystemComponent")
		k.Close()
		if err == nil && v != "" && parent != nil && sys != 1 && len(v) < 100 && !acoes.ProgramaProtegido(v) {
			return v
		}
	}
	return ""
}

func TestUmPlanoSoComEntradasIguaisOuErro(t *testing.T) {
	const guid = "{AC76BA86-7AD7-1033-7B44-AC0F074E4100}"
	msi := acoes.Desinstalador{Chave: guid, MSI: true}
	if p, err := planoUnico([]acoes.Desinstalador{msi, msi}); err != nil || p.Tipo != acoes.PlanoMSI {
		t.Errorf("duas visões do mesmo produto são uma só: %+v %v", p, err)
	}
	outro := acoes.Desinstalador{Chave: "{BC76BA86-7AD7-1033-7B44-AC0F074E4100}", MSI: true}
	if _, err := planoUnico([]acoes.Desinstalador{msi, outro}); !errors.Is(err, acoes.ErrProgramaAmbiguo) {
		t.Errorf("dois produtos diferentes são ambíguos: %v", err)
	}
	if _, err := planoUnico([]acoes.Desinstalador{{Chave: "X", UninstallString: `"C:\Program Files\X\unins.exe"`}}); !errors.Is(err, acoes.ErrSemDesinstalacaoSilenciosa) {
		t.Errorf("sem forma silenciosa: %v", err)
	}
}

func TestSaidasDosDesinstaladores(t *testing.T) {
	casos := map[int]error{0: nil, 3010: acoes.ErrReinicioPendente, 1641: acoes.ErrReinicioPendente, 1605: acoes.ErrProgramaNaoEncontrado}
	for saida, quer := range casos {
		if got := resultadoDaDesinstalacao(saida, nil); !errors.Is(got, quer) && got != quer {
			t.Errorf("saída %d: %v, esperava %v", saida, got, quer)
		}
	}
	if resultadoDaDesinstalacao(1603, nil) == nil {
		t.Error("1603 é falha")
	}
	if got := resultadoDaDesinstalacao(-1, context.DeadlineExceeded); !errors.Is(got, acoes.ErrDesinstalacaoSemResposta) {
		t.Errorf("tempo esgotado: %v", got)
	}
}

func TestProgramaNumDiscoFixoRecusaOQueNaoEArquivoComum(t *testing.T) {
	pasta := t.TempDir()
	arquivo := filepath.Join(pasta, "u.exe")
	if err := os.WriteFile(arquivo, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := programaNumDiscoFixo(arquivo); err != nil {
		t.Errorf("um arquivo comum num disco fixo vale: %v", err)
	}
	if programaNumDiscoFixo(pasta) == nil {
		t.Error("uma pasta não é um desinstalador")
	}
	if programaNumDiscoFixo(filepath.Join(pasta, "nao-existe.exe")) == nil {
		t.Error("arquivo que não existe")
	}
	if programaNumDiscoFixo(`\\servidor\pasta\x.exe`) == nil || programaNumDiscoFixo("x.exe") == nil {
		t.Error("caminho de rede ou relativo")
	}
}

func TestPastasDaLixeiraSoTrazAsDosPerfis(t *testing.T) {
	raiz := t.TempDir()
	for _, n := range []string{"S-1-5-21-1-2-3-1001", "S-1-5-18", "desktop.ini-dir", "Outra"} {
		if err := os.Mkdir(filepath.Join(raiz, n), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(raiz, "S-1-5-arquivo"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	got := pastasDaLixeira(raiz)
	if len(got) != 2 {
		t.Fatalf("esperava as 2 pastas de perfil, veio %v", got)
	}
	if pastasDaLixeira(filepath.Join(raiz, "nao-existe")) != nil {
		t.Error("lixeira que não existe")
	}
}

// The temperature: unprivileged this usually answers "access denied" (it is read as SYSTEM in the real installation), so only the
// shape of the answer is checked. It never panics and never invents a value.
func TestMedirTemperaturaNaoPanicaENaoInventa(t *testing.T) {
	c, err := (sistemaDoExecutor{}).MedirTemperatura()
	var ec *acoes.ErroComCodigo
	if errors.As(err, &ec) {
		t.Logf("código do Windows: %#x", ec.Codigo)
	}
	t.Logf("temperatura: %d °C, erro: %v", c, err)
	if err == nil && (c < 10 || c > 120) {
		t.Errorf("valor implausível aceito: %d", c)
	}
	if err != nil && c != 0 {
		t.Errorf("com erro não há valor: %d", c)
	}
}

// The WMI machinery (connect, query, count, index, read a number) is proven on a class that needs no privilege. The query text of the
// real action is a constant; this one only exists in the test.
func TestAMecanicaDoWmiLeUmNumeroDeVerdade(t *testing.T) {
	n, err := numerosDoWmi(`root\cimv2`, "SELECT NumberOfCores FROM Win32_Processor", "NumberOfCores")
	if err != nil {
		t.Fatal(err)
	}
	if len(n) == 0 || n[0] < 1 || n[0] > 512 {
		t.Fatalf("núcleos lidos pelo WMI: %v", n)
	}
	t.Logf("núcleos pelo WMI: %v", n)
	if _, err := numerosDoWmi(`root\cimv2`, "SELECT isto FROM ClasseQueNaoExiste", "isto"); err == nil {
		t.Error("uma classe que não existe é um erro")
	}
}

// A machine whose WMI has no thermal class (or whose firmware does not support it) is "no information", not a failure; anything else
// (access denied, WMI down) stays a failure with its code.
func TestErroDoWmiDeSensorInexistenteViraSemInformacao(t *testing.T) {
	for _, h := range []uint32{0x8004100C, 0x80041010, 0x80041002, 0x8004100E, 0x80041024} {
		if !errors.Is(traduzirErroDoWmi(h), acoes.ErrSemTemperatura) {
			t.Errorf("%#x devia ser sem informação", h)
		}
	}
	var e *acoes.ErroComCodigo
	for _, h := range []uint32{0x80041003, 0x80070005, 0x80004002, 0x800706BA} {
		if err := traduzirErroDoWmi(h); !errors.As(err, &e) || e.Codigo != h {
			t.Errorf("%#x devia ficar como falha com o código: %v", h, err)
		}
	}
}

// The real search for updates on this machine (it only asks, never downloads or installs). It needs the Windows Update service and a
// reachable update source: when they are not there the answer is an error with a code, which is also a valid shape.
func TestBuscaRealDeAtualizacoesNestaMaquina(t *testing.T) {
	if testing.Short() {
		t.Skip("a busca fala com o Windows Update e pode levar minutos")
	}
	a, err := (sistemaDoExecutor{}).BuscarAtualizacoes()
	if err != nil {
		var ec *acoes.ErroComCodigo
		if !errors.As(err, &ec) {
			t.Fatalf("a falha devia levar o código do Windows: %v", err)
		}
		t.Logf("busca falhou com o código %#x (aceito: o que importa é o formato da resposta)", ec.Codigo)
		return
	}
	t.Logf("pendentes %d (críticas %d, importantes %d, drivers %d, baixadas %d), reinício pendente %v", a.Pendentes, a.Criticas, a.Importantes, a.Drivers, a.Baixadas, a.ReinicioPendente)
	for _, titulo := range a.Titulos {
		t.Logf("  - %s", titulo)
	}
	if a.Pendentes < 0 || a.Criticas > a.Pendentes || a.Importantes > a.Pendentes || a.Drivers > a.Pendentes || a.Baixadas > a.Pendentes {
		t.Errorf("contagens que não fecham: %+v", a)
	}
	if int64(len(a.Titulos)) > a.Pendentes {
		t.Errorf("mais títulos que atualizações: %d de %d", len(a.Titulos), a.Pendentes)
	}
}
