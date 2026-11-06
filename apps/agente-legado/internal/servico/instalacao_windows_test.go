//go:build windows

package servico

import (
	"os"
	"strings"
	"testing"
)

// corpoDe returns the source of one function of servico_windows.go (up to the next top-level function).
func corpoDe(t *testing.T, assinatura string) string {
	t.Helper()
	bruto, err := os.ReadFile("servico_windows.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(bruto)
	i := strings.Index(src, assinatura)
	if i < 0 {
		t.Fatalf("%s não encontrada", assinatura)
	}
	corpo := src[i+len(assinatura):]
	if fim := strings.Index(corpo, "\nfunc "); fim > 0 {
		corpo = corpo[:fim]
	}
	return corpo
}

// Installing, updating and starting over change the machine, so they need an administrator; the real effect is proved in
// the VM (docs/etapa-5.md), here the refusal without elevation is pinned.
func TestInstalarAtualizarEDoZeroExigemAdministrador(t *testing.T) {
	if EhAdministrador() {
		t.Skip("rodando elevado: este teste é para o usuário comum")
	}
	if err := Atualizar(os.Args[0], "https://exemplo.invalid"); err == nil || !strings.Contains(err.Error(), "administrador") {
		t.Errorf("atualizar sem elevação: %v", err)
	}
	if err := DoZero(os.Args[0], "https://exemplo.invalid"); err == nil || !strings.Contains(err.Error(), "administrador") {
		t.Errorf("do zero sem elevação: %v", err)
	}
}

// Updating in place must never delete anything that holds the registration: the data folder (token, queue, state) and the
// service stay; it only swaps the program, and puts the old one back if anything fails.
func TestAtualizarNuncaApagaOsDadosNemOServico(t *testing.T) {
	corpo := corpoDe(t, "func Atualizar(")
	for _, proibido := range []string{"RemoveAll", "Remover()", ".Delete()", "ApagarSegredosLocais", "pastaDados)"} {
		if strings.Contains(strings.ReplaceAll(corpo, "caminhos := config.NovosCaminhos(pastaDados)", ""), proibido) {
			t.Errorf("Atualizar não pode usar %q: o registro (token, fila, estado) tem que ficar", proibido)
		}
	}
	for _, preciso := range []string{`".antigo"`, "os.Rename(guardado, destino)", "_ = s.Start()", "pararEEsperar("} {
		if !strings.Contains(corpo, preciso) {
			t.Errorf("Atualizar tem que ter %q (guardar o programa antigo e voltar atrás se falhar)", preciso)
		}
	}
}

// A failed fresh installation leaves nothing behind: the rollback removes only what THIS run created.
func TestInstalarDesfazSoOQueCriouQuandoFalha(t *testing.T) {
	corpo := corpoDe(t, "func Instalar(")
	for _, preciso := range []string{"if criouPrograma {", "if criouDados {", "_ = s.Delete()", "if erro == nil", "if erro != nil", "RemoverPaiSeVazio(pastaDados", "RemoverPaiSeVazio(pastaPrograma"} {
		if !strings.Contains(corpo, preciso) {
			t.Errorf("Instalar tem que ter %q no desfazer", preciso)
		}
	}
	fecha := strings.Index(corpo, "defer s.Close()")
	apaga := strings.Index(corpo, "_ = s.Delete()")
	if fecha < 0 || apaga < 0 || apaga < fecha {
		t.Error("o Delete do serviço tem que estar num defer registrado DEPOIS de defer s.Close(), para rodar antes de o handle fechar")
	}
	i := strings.Index(corpo, "os.MkdirAll(pastaPrograma")
	j := strings.Index(corpo, "if erro == nil")
	if i < 0 || j < 0 || j > i {
		t.Error("o desfazer (defer) tem que ser registrado ANTES de criar qualquer coisa")
	}
}

// Starting over refuses to run from inside the installed folder BEFORE it removes anything: the program that is running
// cannot erase itself and the removal would be half done.
func TestDoZeroRecusaRodarDeDentroDaPastaInstaladaAntesDeRemover(t *testing.T) {
	corpo := corpoDe(t, "func DoZero(")
	g := strings.Index(corpo, "filepath.Rel(pastaPrograma")
	r := strings.Index(corpo, "Remover()")
	ins := strings.Index(corpo, "Instalar(origemExe")
	if g < 0 || r < 0 || ins < 0 || !(g < r && r < ins) {
		t.Fatalf("a ordem tem que ser: conferir a pasta, remover, instalar (g=%d r=%d i=%d)", g, r, ins)
	}
	if !strings.Contains(corpo, "!r.ProgramaRemovido") {
		t.Error("se a instalação antiga não saiu por inteiro, não pode instalar por cima")
	}
}

// "Start over" from inside the installed folder is refused by the code itself, before anything is removed (the first thing it
// would hit without that guard is the administrator check, which is a different message).
func TestDoZeroDeDentroDaPastaInstaladaDizParaRodarDeOutraPasta(t *testing.T) {
	pasta, err := PastaPrograma()
	if err != nil {
		t.Fatal(err)
	}
	err = DoZero(pasta+`\agente.exe`, "https://exemplo.invalid")
	if err == nil || !strings.Contains(err.Error(), "outra pasta") {
		t.Fatalf("devia mandar rodar de outra pasta: %v", err)
	}
}

// The old program comes back in the failure path of Atualizar (the rename back appears there as well as in the "already the
// installed program" path).
func TestAtualizarVoltaOProgramaAntigoQuandoFalha(t *testing.T) {
	corpo := corpoDe(t, "func Atualizar(")
	i := strings.Index(corpo, "defer func()")
	if i < 0 {
		t.Fatal("falta o defer do desfazer")
	}
	desfazer := corpo[i:]
	if fim := strings.Index(desfazer, "}()"); fim > 0 {
		desfazer = desfazer[:fim]
	}
	for _, preciso := range []string{"os.Rename(guardado, destino)", "_ = s.Start()", "if erro == nil"} {
		if !strings.Contains(desfazer, preciso) {
			t.Errorf("o desfazer da atualização precisa de %q", preciso)
		}
	}
}
