package servico

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// pastaFalsa builds <tmp>\Cybertec\Agente with a few files and folders, like the installed program.
func pastaFalsa(t *testing.T) (raiz, pasta string) {
	t.Helper()
	raiz = t.TempDir()
	pasta = filepath.Join(raiz, "Cybertec", "Agente")
	for _, f := range []string{"agente.exe", "LEIAME.txt", filepath.Join("sub", "a.dll"), filepath.Join("sub", "fundo", "b.dat")} {
		caminho := filepath.Join(pasta, f)
		if err := os.MkdirAll(filepath.Dir(caminho), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(caminho, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return raiz, pasta
}

func existeLink(caminho string) bool {
	_, err := os.Lstat(caminho)
	return err == nil
}

func naoAgenda(t *testing.T) func(string) error {
	return func(p string) error {
		t.Errorf("nada devia ser agendado, mas agendou %s", p)
		return nil
	}
}

func TestApagaTudoQuandoNadaEstaEmUso(t *testing.T) {
	_, pasta := pastaFalsa(t)
	r, err := ApagarArvore(pasta, os.Remove, naoAgenda(t))
	if err != nil || !r.Apagada || len(r.Agendados) != 0 || len(r.Falhas) != 0 {
		t.Fatalf("resultado: %+v %v", r, err)
	}
	if existeLink(pasta) {
		t.Fatal("a pasta devia ter sumido")
	}
	// The folder above (Cybertec) is not ours to remove: the removal stops at the agent's own folder.
	if !existeLink(filepath.Dir(pasta)) {
		t.Fatal("a pasta Cybertec (acima do agente) não pode ser apagada")
	}
}

func TestPastaQueNaoExisteContaComoApagada(t *testing.T) {
	r, err := ApagarArvore(filepath.Join(t.TempDir(), "Cybertec", "Agente"), os.Remove, naoAgenda(t))
	if err != nil || !r.Apagada {
		t.Fatalf("resultado: %+v %v", r, err)
	}
}

// What is in use cannot be deleted now: everything else goes, and what stays is marked for the restart, files first,
// then the folders from the deepest up to the root (Windows runs the marks in this order; a folder can only go empty).
func TestOQueEstaEmUsoVaiParaOReinicioNaOrdemCerta(t *testing.T) {
	_, pasta := pastaFalsa(t)
	emUso := filepath.Join(pasta, "sub", "fundo", "b.dat")
	apagar := func(p string) error {
		if p == emUso {
			return errors.New("em uso")
		}
		return os.Remove(p)
	}
	var agendados []string
	r, err := ApagarArvore(pasta, apagar, func(p string) error { agendados = append(agendados, p); return nil })
	if err != nil || r.Apagada || len(r.Falhas) != 0 {
		t.Fatalf("resultado: %+v %v", r, err)
	}
	// Left behind: the file in use and the folders that could not become empty (fundo, sub, root).
	esperado := []string{emUso, filepath.Join(pasta, "sub", "fundo"), filepath.Join(pasta, "sub"), pasta}
	if strings.Join(agendados, "|") != strings.Join(esperado, "|") {
		t.Fatalf("agendados:\n%v\nesperado:\n%v", agendados, esperado)
	}
	if strings.Join(r.Agendados, "|") != strings.Join(esperado, "|") {
		t.Fatalf("r.Agendados = %v", r.Agendados)
	}
	// Everything else is already gone.
	for _, f := range []string{"agente.exe", "LEIAME.txt", filepath.Join("sub", "a.dll")} {
		if existeLink(filepath.Join(pasta, f)) {
			t.Errorf("%s devia ter sido apagado agora", f)
		}
	}
}

func TestSeNemOAgendamentoFuncionaOCaminhoVaiParaAsFalhas(t *testing.T) {
	_, pasta := pastaFalsa(t)
	emUso := filepath.Join(pasta, "agente.exe")
	apagar := func(p string) error {
		if p == emUso {
			return errors.New("em uso")
		}
		return os.Remove(p)
	}
	r, err := ApagarArvore(pasta, apagar, func(string) error { return errors.New("sem permissão") })
	if err != nil || r.Apagada || len(r.Agendados) != 0 || len(r.Falhas) != 2 {
		t.Fatalf("resultado: %+v %v", r, err)
	}
}

// The removal never leaves the program folder and refuses any folder that is not ...\Cybertec\Agente.
func TestRecusaQualquerPastaQueNaoSejaADoAgente(t *testing.T) {
	raiz := t.TempDir()
	proibidas := []string{
		"",
		".",
		string(filepath.Separator),
		filepath.VolumeName(raiz) + string(filepath.Separator),
		raiz,
		filepath.Join(raiz, "Cybertec"),
		filepath.Join(raiz, "Cybertec", "Outro"),
		filepath.Join(raiz, "Agente"),
		filepath.Join(raiz, "Cybertec", "Agente", ".."),
		filepath.Join(raiz, "Windows"),
	}
	for _, p := range proibidas {
		_, err := ApagarArvore(p, func(c string) error { t.Errorf("tentou apagar %q para a pasta %q", c, p); return nil }, naoAgenda(t))
		if err == nil {
			t.Errorf("devia recusar a pasta %q", p)
		}
	}
}

func TestNaoMexeEmNadaForaDaPasta(t *testing.T) {
	raiz, pasta := pastaFalsa(t)
	vizinho := filepath.Join(raiz, "Cybertec", "Agente2")
	if err := os.MkdirAll(vizinho, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(vizinho, "nao-mexa.txt"), []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	fora := filepath.Join(raiz, "outro.txt")
	_ = os.WriteFile(fora, []byte("x"), 0o600)
	var tocados []string
	apagar := func(p string) error { tocados = append(tocados, p); return os.Remove(p) }
	if _, err := ApagarArvore(pasta, apagar, naoAgenda(t)); err != nil {
		t.Fatal(err)
	}
	for _, p := range tocados {
		if p != pasta && !strings.HasPrefix(p, pasta+string(filepath.Separator)) {
			t.Errorf("apagou fora da pasta: %s", p)
		}
	}
	if !existeLink(filepath.Join(vizinho, "nao-mexa.txt")) || !existeLink(fora) {
		t.Error("os vizinhos não podem ser tocados")
	}
}

// A link inside the folder is removed as a link: what it points to is never entered or deleted.
func TestLinkDentroDaPastaNaoEhSeguido(t *testing.T) {
	raiz, pasta := pastaFalsa(t)
	alvo := filepath.Join(raiz, "alvo-importante")
	if err := os.MkdirAll(alvo, 0o700); err != nil {
		t.Fatal(err)
	}
	segredo := filepath.Join(alvo, "nao-apague.txt")
	if err := os.WriteFile(segredo, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(alvo, filepath.Join(pasta, "atalho")); err != nil {
		t.Skipf("não consegui criar um link de teste (sem privilégio): %v", err)
	}
	if _, err := ApagarArvore(pasta, os.Remove, naoAgenda(t)); err != nil {
		t.Fatal(err)
	}
	if !existeLink(segredo) {
		t.Fatal("o conteúdo apontado pelo link foi apagado")
	}
	if existeLink(pasta) {
		t.Fatal("a pasta devia ter sumido")
	}
}

func TestArquivoSomenteLeituraNaoEhTratadoComoEmUso(t *testing.T) {
	_, pasta := pastaFalsa(t)
	ro := filepath.Join(pasta, "leitura.txt")
	if err := os.WriteFile(ro, []byte("x"), 0o400); err != nil {
		t.Fatal(err)
	}
	r, err := ApagarPastaDoProgramaDeVerdade(pasta, naoAgenda(t))
	if err != nil || !r.Apagada {
		t.Fatalf("resultado: %+v %v", r, err)
	}
}

// The report that the technician reads: gone now, marked for the restart, or "delete it by hand".
func TestRelatorioDoProgramaDizAVerdade(t *testing.T) {
	casos := []struct {
		nome             string
		res              ResultadoArvore
		err              error
		removido, agenda bool
		avisos           int
	}{
		{"apagada na hora", ResultadoArvore{Apagada: true}, nil, true, false, 0},
		{"marcada para o reinício", ResultadoArvore{Agendados: []string{"a"}}, nil, false, true, 0},
		{"parte não deu nem para marcar", ResultadoArvore{Agendados: []string{"a"}, Falhas: []string{"b"}}, nil, false, false, 1},
		{"erro", ResultadoArvore{}, errors.New("x"), false, false, 1},
	}
	for _, c := range casos {
		var r Relatorio
		r.RegistrarPrograma(`C:\Program Files\Cybertec\Agente`, c.res, c.err)
		if r.ProgramaRemovido != c.removido || r.ProgramaAgendado != c.agenda || len(r.Avisos) != c.avisos {
			t.Errorf("%s: %+v", c.nome, r)
		}
	}
}

func TestPaiCybertecVazioSaiECheioFicaOndeEsta(t *testing.T) {
	raiz := t.TempDir()
	// Empty parent: goes.
	pasta := filepath.Join(raiz, "Cybertec", "Agente")
	if err := os.MkdirAll(pasta, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(pasta); err != nil {
		t.Fatal(err)
	}
	if rem, _ := RemoverPaiSeVazio(pasta, nil, false); !rem || existeLink(filepath.Join(raiz, "Cybertec")) {
		t.Fatal("a pasta Cybertec vazia devia sair")
	}
	// A parent with something else in it: stays, with its content.
	pasta2 := filepath.Join(raiz, "Cybertec", "Agente")
	outro := filepath.Join(raiz, "Cybertec", "OutroProduto", "x.txt")
	if err := os.MkdirAll(filepath.Dir(outro), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(outro, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if rem, _ := RemoverPaiSeVazio(pasta2, nil, false); rem || !existeLink(outro) {
		t.Fatal("uma pasta Cybertec com outra coisa dentro não pode ser tocada")
	}
	// Only a parent called exactly "Cybertec" is ever removed.
	solta := filepath.Join(raiz, "Outra", "Agente")
	if err := os.MkdirAll(filepath.Dir(solta), 0o700); err != nil {
		t.Fatal(err)
	}
	if rem, ag := RemoverPaiSeVazio(solta, func(string) error { return nil }, true); rem || ag || !existeLink(filepath.Dir(solta)) {
		t.Fatal("um pai que não se chama Cybertec não pode ser removido nem marcado")
	}
	// Still full (the agent's folder waits for the restart): the parent is marked after it, not removed now.
	var marcados []string
	if rem, ag := RemoverPaiSeVazio(pasta2, func(p string) error { marcados = append(marcados, p); return nil }, true); rem || !ag || len(marcados) != 1 || marcados[0] != filepath.Dir(pasta2) {
		t.Fatalf("o pai devia ser marcado para o reinício: %v", marcados)
	}
}
