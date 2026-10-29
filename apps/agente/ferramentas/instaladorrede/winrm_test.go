package instaladorrede

import (
	"context"
	"errors"
	"strings"
	"testing"
)

type processoFalso struct {
	programa string
	args     []string
	env      []string
	stdin    string
	saida    string
	err      error
}

func (f *processoFalso) Executar(_ context.Context, programa string, args []string, env []string, stdin string) (string, error) {
	f.programa, f.args, f.env, f.stdin = programa, args, env, stdin
	return f.saida, f.err
}

func pedidoWinRM() Pedido {
	return Pedido{IP: "192.168.10.25", Credencial: Credencial{Usuario: "HOSPITAL\\suporte", Senha: "Sup0rte!Muito-Secreta"}, Codigo: "IMPL-QQQQ-WWWW-EEEE-RRRR"}
}

func winrmDeTeste(f *processoFalso) WinRM {
	return WinRM{Proc: f, Kit: Kit{Pasta: `C:\kit\agente-producao`, Arquivos: []string{"agente.exe", "instalar.ps1"}}}
}

func TestWinRMNaoPoeSenhaNemCodigoNaLinhaDeComandoNemNoRoteiro(t *testing.T) {
	f := &processoFalso{saida: "CYBERTEC_RESULTADO=OK\n"}
	p := pedidoWinRM()
	if _, err := winrmDeTeste(f).Instalar(context.Background(), p); err != nil {
		t.Fatal(err)
	}
	linha := f.programa + " " + strings.Join(f.args, " ")
	for _, segredo := range []string{p.Credencial.Senha, p.Codigo, "QQQQ", p.Credencial.Usuario} {
		if strings.Contains(linha, segredo) {
			t.Errorf("a linha de comando mostra %q (outros processos da máquina leem isso): %s", segredo, linha)
		}
		if strings.Contains(f.stdin, segredo) {
			t.Errorf("o texto do roteiro tem %q escrito dentro", segredo)
		}
	}
}

func TestWinRMEntregaOsSegredosSoPeloAmbienteDoProcessoFilho(t *testing.T) {
	f := &processoFalso{saida: "CYBERTEC_RESULTADO=OK\n"}
	p := pedidoWinRM()
	if _, err := winrmDeTeste(f).Instalar(context.Background(), p); err != nil {
		t.Fatal(err)
	}
	tem := func(par string) bool {
		for _, e := range f.env {
			if e == par {
				return true
			}
		}
		return false
	}
	for _, par := range []string{
		"CYBERTEC_ADM_USUARIO=" + p.Credencial.Usuario,
		"CYBERTEC_ADM_SENHA=" + p.Credencial.Senha,
		"CYBERTEC_CODIGO=" + p.Codigo,
		"CYBERTEC_ALVO=" + p.IP,
		`CYBERTEC_KIT=C:\kit\agente-producao`,
	} {
		if !tem(par) {
			t.Errorf("faltou no ambiente: %s", strings.SplitN(par, "=", 2)[0])
		}
	}
}

func TestWinRMRoteiroUsaPowerShellSemPerguntasECopiaSoOKit(t *testing.T) {
	f := &processoFalso{saida: "CYBERTEC_RESULTADO=OK\n"}
	if _, err := winrmDeTeste(f).Instalar(context.Background(), pedidoWinRM()); err != nil {
		t.Fatal(err)
	}
	if f.programa != "powershell.exe" {
		t.Errorf("programa: %s", f.programa)
	}
	for _, a := range []string{"-NoProfile", "-NonInteractive"} {
		if !strings.Contains(strings.Join(f.args, " "), a) {
			t.Errorf("falta %s nos argumentos: %v", a, f.args)
		}
	}
	for _, trecho := range []string{"-Silencioso", "agente.exe", "instalar.ps1", "New-PSSession", "Remove-PSSession", "$ErrorActionPreference = 'Stop'"} {
		if !strings.Contains(f.stdin, trecho) {
			t.Errorf("o roteiro devia ter %q", trecho)
		}
	}
	for _, proibido := range []string{"chave", "KEY.txt", "TrustedHosts", "Enable-PSRemoting", "Set-Item WSMan", "-AllowRedirection"} {
		if strings.Contains(f.stdin, proibido) {
			t.Errorf("o roteiro não pode mexer em %q", proibido)
		}
	}
}

func TestWinRMSucessoExigeAMarcaDeFimDoRoteiro(t *testing.T) {
	// A process that ended cleanly but never printed the mark did not finish the job.
	f := &processoFalso{saida: "tudo certo, parece\n"}
	if _, err := winrmDeTeste(f).Instalar(context.Background(), pedidoWinRM()); err == nil {
		t.Error("sem a marca de fim, não pode contar como instalada")
	}
}

func TestWinRMFalhaDoRoteiroVoltaComOMotivo(t *testing.T) {
	f := &processoFalso{saida: "CYBERTEC_RESULTADO=ERRO Acesso negado.\n", err: errors.New("exit status 1")}
	_, err := winrmDeTeste(f).Instalar(context.Background(), pedidoWinRM())
	if err == nil || !strings.Contains(err.Error(), "Acesso negado") {
		t.Errorf("o motivo da máquina tem de chegar: %v", err)
	}
}

func TestWinRMErroDoProcessoSemMarcaMostraOFimDaSaida(t *testing.T) {
	f := &processoFalso{saida: strings.Repeat("linha longa de ruído\n", 200) + "falha final importante\n", err: errors.New("exit status 1")}
	_, err := winrmDeTeste(f).Instalar(context.Background(), pedidoWinRM())
	if err == nil || !strings.Contains(err.Error(), "falha final importante") {
		t.Errorf("devia mostrar o fim da saída: %v", err)
	}
	if len(err.Error()) > 2000 {
		t.Errorf("a mensagem de erro não pode ser enorme: %d", len(err.Error()))
	}
}

func TestWinRMRecusaPedidoSemCredencialOuSemCodigoOuIPInvalido(t *testing.T) {
	f := &processoFalso{saida: "CYBERTEC_RESULTADO=OK\n"}
	w := winrmDeTeste(f)
	casos := map[string]Pedido{}
	p := pedidoWinRM()
	p.Credencial.Usuario = ""
	casos["sem usuário"] = p
	p = pedidoWinRM()
	p.Credencial.Senha = ""
	casos["sem senha"] = p
	p = pedidoWinRM()
	p.Codigo = ""
	casos["sem código"] = p
	p = pedidoWinRM()
	p.IP = "8.8.8.8"
	casos["IP público"] = p
	p = pedidoWinRM()
	p.IP = "192.168.1.5; Remove-Item C:\\ -Recurse"
	casos["IP com comando"] = p
	for nome, ped := range casos {
		if _, err := w.Instalar(context.Background(), ped); err == nil {
			t.Errorf("%s devia ser recusado", nome)
		}
	}
	if f.programa != "" {
		t.Error("nenhum processo pode ser iniciado com pedido inválido")
	}
}
