//go:build windows

package servico

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

// The real Windows behavior: a file that is open (the running program) cannot be deleted, everything else goes, and
// what stays is marked for the restart in the right order. Marking for real needs the administrator, so this test
// records the marks instead; the real MoveFileEx is exercised in the VM.
func TestArquivoAbertoDeVerdadeFicaParaOReinicio(t *testing.T) {
	_, pasta := pastaFalsa(t)
	aberto := filepath.Join(pasta, "agente.exe")
	f, err := os.Open(aberto)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var agendados []string
	r, err := ApagarPastaDoProgramaDeVerdade(pasta, func(p string) error { agendados = append(agendados, p); return nil })
	if err != nil || r.Apagada || len(r.Falhas) != 0 {
		t.Fatalf("resultado: %+v %v", r, err)
	}
	if len(agendados) != 2 || agendados[0] != aberto || agendados[1] != pasta {
		t.Fatalf("o arquivo aberto e a pasta raiz eram o que faltava: %v", agendados)
	}
	for _, f := range []string{"LEIAME.txt", filepath.Join("sub", "a.dll"), filepath.Join("sub", "fundo", "b.dat")} {
		if existeLink(filepath.Join(pasta, f)) {
			t.Errorf("%s devia ter sido apagado na hora", f)
		}
	}
	if !existeLink(aberto) {
		t.Error("o arquivo aberto não pode sumir antes do reinício")
	}
}

// Without the administrator the real marking is refused, and the path goes to the failures (the technician is told to
// delete the folder by hand), never silently ignored.
func TestSemAdministradorOAgendamentoRealFalhaEFicaNasFalhas(t *testing.T) {
	if EhAdministrador() {
		t.Skip("rodando elevado")
	}
	_, pasta := pastaFalsa(t)
	aberto := filepath.Join(pasta, "agente.exe")
	f, err := os.Open(aberto)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	r, err := ApagarPastaDoProgramaDeVerdade(pasta, agendarParaOReinicio)
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Agendados) != 0 || len(r.Falhas) == 0 {
		t.Fatalf("sem administrador o agendamento deveria falhar: %+v", r)
	}
}

func TestRemoverUsaOApagadorSeguroEMandaOTecnicoRodarComoAdministrador(t *testing.T) {
	bruto, err := os.ReadFile("servico_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(bruto)
	i := strings.Index(src, "func Remover()")
	corpo := src[i:]
	if fim := strings.Index(corpo, "\nfunc agendarParaOReinicio"); fim > 0 {
		corpo = corpo[:fim]
	}
	if !strings.Contains(corpo, "ApagarPastaDoProgramaDeVerdade(") {
		t.Error("o programa tem que ser apagado pelo apagador seguro (com o reinício como plano B)")
	}
	if strings.Contains(corpo[strings.Index(corpo, "PastaPrograma()"):], "os.RemoveAll") {
		t.Error("a pasta do programa não pode mais ser apagada com RemoveAll direto")
	}
	if !strings.Contains(corpo, "Executar como administrador") {
		t.Error("sem administrador a mensagem tem que dizer, em português, como abrir como administrador")
	}
}

// A directory junction (a link that needs no privilege to create) inside the folder is removed as a link: what it points
// to is never entered, and never deleted.
func TestJuncaoDentroDaPastaNaoEhSeguida(t *testing.T) {
	raiz, pasta := pastaFalsa(t)
	alvo := filepath.Join(raiz, "alvo-importante")
	if err := os.MkdirAll(alvo, 0o700); err != nil {
		t.Fatal(err)
	}
	segredo := filepath.Join(alvo, "nao-apague.txt")
	if err := os.WriteFile(segredo, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if saida, err := exec.Command("cmd", "/c", "mklink", "/J", filepath.Join(pasta, "juncao"), alvo).CombinedOutput(); err != nil {
		t.Skipf("não consegui criar a junção de teste: %v %s", err, saida)
	}
	r, err := ApagarPastaDoProgramaDeVerdade(pasta, naoAgenda(t))
	if err != nil || !r.Apagada {
		t.Fatalf("resultado: %+v %v", r, err)
	}
	if !existeLink(segredo) {
		t.Fatal("o conteúdo apontado pela junção foi apagado")
	}
}

// The real marking uses the flag that makes Windows delete at the next restart; without it the call would try to delete
// now (and fail for a file in use). The real effect, with an administrator and a real restart, is proved in the VM.
func TestOAgendamentoUsaABandeiraDoReinicio(t *testing.T) {
	bruto, err := os.ReadFile("servico_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(bruto)
	i := strings.Index(src, "func agendarParaOReinicio")
	if i < 0 || !strings.Contains(src[i:], "windows.MoveFileEx(p, nil, windows.MOVEFILE_DELAY_UNTIL_REBOOT)") {
		t.Fatal("agendarParaOReinicio deve chamar MoveFileEx sem destino e com MOVEFILE_DELAY_UNTIL_REBOOT")
	}
}

// "Acesso negado" from the service manager (a reduced token of an administrator looks elevated and is still refused)
// must become the same clear message as the plain "not elevated" case.
func TestAcessoNegadoViraAMensagemClaraDeAdministrador(t *testing.T) {
	if got := comoErroDeAdministrador(windows.ERROR_ACCESS_DENIED); got != errPrecisaDeAdministrador {
		t.Fatalf("acesso negado devia virar a mensagem de administrador: %v", got)
	}
	embrulhado := fmt.Errorf("remover o serviço: %w", windows.ERROR_ACCESS_DENIED)
	if got := comoErroDeAdministrador(embrulhado); got != errPrecisaDeAdministrador {
		t.Fatalf("o erro embrulhado também: %v", got)
	}
	outro := errors.New("outro erro")
	if got := comoErroDeAdministrador(outro); got != outro {
		t.Fatalf("outro erro não pode ser trocado: %v", got)
	}
	if !strings.Contains(errPrecisaDeAdministrador.Error(), "Executar como administrador") {
		t.Fatal("a mensagem tem que dizer como abrir como administrador")
	}
}

func TestEhAcessoNegadoReconheceOErroDoWindowsMesmoEmbrulhado(t *testing.T) {
	if !EhAcessoNegado(windows.ERROR_ACCESS_DENIED) || !EhAcessoNegado(fmt.Errorf("x: %w", windows.ERROR_ACCESS_DENIED)) {
		t.Fatal("acesso negado tem que ser reconhecido, também embrulhado")
	}
	if EhAcessoNegado(errors.New("outro")) || EhAcessoNegado(nil) {
		t.Fatal("outros erros não são acesso negado")
	}
}
