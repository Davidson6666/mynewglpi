//go:build windows

package servico

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
)

// ---------- The handler (no service manager needed) ----------

func rodar(h *Manipulador, args ...string) (cmds chan svc.ChangeRequest, estados chan svc.Status, fim chan [2]uint32) {
	cmds = make(chan svc.ChangeRequest, 4)
	estados = make(chan svc.Status, 16)
	fim = make(chan [2]uint32, 1)
	go func() {
		_, codigo := h.Execute(append([]string{Nome}, args...), cmds, estados)
		fim <- [2]uint32{0, codigo}
	}()
	return
}

func esperarEstado(t *testing.T, estados chan svc.Status, quer svc.State) svc.Status {
	t.Helper()
	for {
		select {
		case s := <-estados:
			if s.State == quer {
				return s
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("estado %v não veio", quer)
		}
	}
}

func TestServicoSobeParaRunningAceitandoSoParadaEDesligamento(t *testing.T) {
	h := &Manipulador{Executar: func(ctx context.Context, codigo string) error { <-ctx.Done(); return nil }}
	cmds, estados, fim := rodar(h)
	s := esperarEstado(t, estados, svc.Running)
	if s.Accepts != svc.AcceptStop|svc.AcceptShutdown {
		t.Errorf("o serviço só deve aceitar parar e desligar: %v", s.Accepts)
	}
	cmds <- svc.ChangeRequest{Cmd: svc.Stop}
	esperarEstado(t, estados, svc.StopPending)
	select {
	case r := <-fim:
		if r[1] != 0 {
			t.Errorf("código de saída %d", r[1])
		}
	case <-time.After(3 * time.Second):
		t.Fatal("o serviço não terminou depois de Stop")
	}
}

func TestParadaCancelaOTrabalhoDoAgente(t *testing.T) {
	var cancelado atomic.Bool
	h := &Manipulador{Executar: func(ctx context.Context, codigo string) error {
		<-ctx.Done()
		cancelado.Store(true)
		return nil
	}}
	cmds, estados, fim := rodar(h)
	esperarEstado(t, estados, svc.Running)
	cmds <- svc.ChangeRequest{Cmd: svc.Shutdown}
	<-fim
	if !cancelado.Load() {
		t.Error("o contexto do trabalho não foi cancelado")
	}
}

func TestCodigoDeInstalacaoChegaComoArgumentoDeInicio(t *testing.T) {
	recebido := make(chan string, 1)
	h := &Manipulador{Executar: func(ctx context.Context, codigo string) error {
		recebido <- codigo
		<-ctx.Done()
		return nil
	}}
	cmds, estados, fim := rodar(h, "ABCD-EFGH-JKMN-PQRS")
	esperarEstado(t, estados, svc.Running)
	if got := <-recebido; got != "ABCD-EFGH-JKMN-PQRS" {
		t.Errorf("código recebido: %q", got)
	}
	cmds <- svc.ChangeRequest{Cmd: svc.Stop}
	<-fim

	// Started without arguments: no code.
	h2 := &Manipulador{Executar: func(ctx context.Context, codigo string) error {
		recebido <- codigo
		<-ctx.Done()
		return nil
	}}
	cmds2, estados2, fim2 := rodar(h2)
	esperarEstado(t, estados2, svc.Running)
	if got := <-recebido; got != "" {
		t.Errorf("sem argumentos o código deveria ser vazio, veio %q", got)
	}
	cmds2 <- svc.ChangeRequest{Cmd: svc.Stop}
	<-fim2
}

func TestTrabalhoQueTerminaSozinhoViraFalhaDoServico(t *testing.T) {
	h := &Manipulador{Executar: func(ctx context.Context, codigo string) error { return errors.New("quebrou") }}
	_, _, fim := rodar(h)
	select {
	case r := <-fim:
		if r[1] == 0 {
			t.Error("um trabalho que terminou com erro deve sair com código diferente de zero (para o Windows reiniciar o serviço)")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("o serviço não terminou")
	}
}

func TestInterrogateDevolveOEstadoAtual(t *testing.T) {
	h := &Manipulador{Executar: func(ctx context.Context, codigo string) error { <-ctx.Done(); return nil }}
	cmds, estados, fim := rodar(h)
	esperarEstado(t, estados, svc.Running)
	atual := svc.Status{State: svc.Running, Accepts: svc.AcceptStop}
	cmds <- svc.ChangeRequest{Cmd: svc.Interrogate, CurrentStatus: atual}
	if got := esperarEstado(t, estados, svc.Running); got.Accepts != atual.Accepts {
		t.Errorf("interrogate: %+v", got)
	}
	cmds <- svc.ChangeRequest{Cmd: svc.Stop}
	<-fim
}

// ---------- Permissions on a real folder ----------

func sidDoUsuarioAtual(t *testing.T) string {
	t.Helper()
	token, err := windows.OpenCurrentProcessToken()
	if err != nil {
		t.Fatal(err)
	}
	defer token.Close()
	u, err := token.GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	return u.User.Sid.String()
}

// A protected DACL with SYSTEM, Administrators and one more SID (stand-in for the service SID: the
// real service does not exist outside an elevated install). The current user is that stand-in so the
// test can still clean up.
func TestPastaDeDadosFicaProtegidaESemAcessoParaUsers(t *testing.T) {
	pasta := filepath.Join(t.TempDir(), "dados")
	if err := os.Mkdir(pasta, 0o700); err != nil {
		t.Fatal(err)
	}
	eu := sidDoUsuarioAtual(t)
	if err := aplicarDACL(pasta, SDDLDados(eu)); err != nil {
		t.Fatalf("aplicar: %v", err)
	}
	sddl, err := DACLDe(pasta)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sddl, "D:P") {
		t.Errorf("a DACL deve ser protegida: %s", sddl)
	}
	for _, esperado := range []string{";SY)", ";BA)", ";" + eu + ")"} {
		if !strings.Contains(sddl, esperado) {
			t.Errorf("falta %s em %s", esperado, sddl)
		}
	}
	for _, proibido := range []string{";BU)", ";WD)", ";AU)", ";IU)"} {
		if strings.Contains(sddl, proibido) {
			t.Errorf("acesso indevido %s em %s", proibido, sddl)
		}
	}

	// A file created inside inherits exactly that: still nothing for Users.
	arquivo := filepath.Join(pasta, "token.dpapi")
	if err := os.WriteFile(arquivo, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	sddlArq, err := DACLDe(arquivo)
	if err != nil {
		t.Fatal(err)
	}
	for _, proibido := range []string{";BU)", ";WD)", ";AU)", ";IU)"} {
		if strings.Contains(sddlArq, proibido) {
			t.Errorf("o arquivo herdou acesso indevido %s: %s", proibido, sddlArq)
		}
	}
}

func TestAplicarDACLRecusaSDDLInvalido(t *testing.T) {
	if err := aplicarDACL(t.TempDir(), "isto não é SDDL"); err == nil {
		t.Fatal("SDDL inválido foi aceito")
	}
}

func TestPastasPadraoSaoAsDoProgramDataEDoProgramFiles(t *testing.T) {
	d, err := PastaDados()
	if err != nil || !strings.HasSuffix(strings.ToLower(d), strings.ToLower(`\Cybertec\Agente`)) || !strings.Contains(strings.ToLower(d), "programdata") {
		t.Errorf("pasta de dados: %q %v", d, err)
	}
	p, err := PastaPrograma()
	if err != nil || !strings.HasSuffix(strings.ToLower(p), strings.ToLower(`\Cybertec\Agente`)) || !strings.Contains(strings.ToLower(p), "program files") {
		t.Errorf("pasta do programa: %q %v", p, err)
	}
}

func TestInstalarERemoverExigemAdministrador(t *testing.T) {
	if EhAdministrador() {
		t.Skip("rodando elevado: este teste é para o usuário comum")
	}
	if err := Instalar(os.Args[0], "https://exemplo.com"); err == nil || !strings.Contains(err.Error(), "administrador") {
		t.Errorf("instalar sem elevação: %v", err)
	}
	if _, err := Remover(); err == nil || !strings.Contains(err.Error(), "administrador") {
		t.Errorf("remover sem elevação: %v", err)
	}
	if _, err := Registrar("ABCDEFGHJKMNPQRS", time.Second); err == nil || !strings.Contains(err.Error(), "administrador") {
		t.Errorf("registrar sem elevação: %v", err)
	}
}

// The first version of this builder failed for real on Windows ("invalid argument") and no test caught it, because
// installing needs an administrator. This pins the format.
func TestMultiSZTemOFormatoQueAAPIPede(t *testing.T) {
	got, err := multiSZ("AB", "C")
	if err != nil {
		t.Fatal(err)
	}
	quer := []uint16{'A', 'B', 0, 'C', 0, 0}
	if len(got) != len(quer) {
		t.Fatalf("multiSZ = %v, esperado %v", got, quer)
	}
	for i := range quer {
		if got[i] != quer[i] {
			t.Fatalf("multiSZ = %v, esperado %v", got, quer)
		}
	}
	if _, err := multiSZ("A\x00B"); err == nil {
		t.Error("um nome com NUL dentro deveria ser recusado")
	}
}

// The service keeps exactly one privilege. Adding another is a change of the security design (D1) and
// needs the David's approval, so it must show up in review.
func TestOServicoMantemSoUmPrivilegio(t *testing.T) {
	if len(PrivilegiosDoServico) != 1 || PrivilegiosDoServico[0] != "SeChangeNotifyPrivilege" {
		t.Fatalf("privilégios do serviço: %v", PrivilegiosDoServico)
	}
}

// The 32-bit build on a 64-bit Windows would install into "Program Files (x86)" and the whole family of paths (guide, kit, updater) assumes
// "Program Files". The installer refuses that mix and says to use the 64-bit program; this follows the environment WOW64 sets.
func TestProgramaDe32BitsEmWindowsDe64SegueOAmbiente(t *testing.T) {
	esperado := runtime.GOARCH == "386" && os.Getenv("PROCESSOR_ARCHITEW6432") != ""
	if ProgramaDe32EmWindowsDe64() != esperado {
		t.Errorf("ProgramaDe32EmWindowsDe64() = %v, esperava %v (GOARCH=%s, PROCESSOR_ARCHITEW6432=%q)",
			!esperado, esperado, runtime.GOARCH, os.Getenv("PROCESSOR_ARCHITEW6432"))
	}
}

func TestADescricaoDoServicoNaoPrometeAcoes(t *testing.T) {
	if strings.Contains(DescricaoDoServico, "ações") {
		t.Errorf("o agente legado não tem ações remotas, e a descrição do serviço diz: %q", DescricaoDoServico)
	}
}
