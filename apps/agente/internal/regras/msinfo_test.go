package regras

import (
	"regexp"
	"strings"
	"testing"
)

// arquivoDoMsinfo is the ONLY file of the agent that starts another program (David, 2026-10-30; CLAUDE.md, section 3): the msinfo32
// of Windows, to write the system report. These rules keep the exception from growing.
const arquivoDoMsinfo = "internal/servico/msinfo_windows.go"

func TestSoOArquivoDoMsinfoImportaOsExec(t *testing.T) {
	achou := false
	for _, a := range codigoDeProducao(t) {
		for _, imp := range importacoes(a) {
			if imp != "os/exec" {
				continue
			}
			if a.caminho != arquivoDoMsinfo && a.caminho != arquivoDosProgramas && a.caminho != arquivoDosAjustesPrograma {
				t.Errorf("%s importa os/exec: só %s, %s e %s podem", a.caminho, arquivoDoMsinfo, arquivoDosProgramas, arquivoDosAjustesPrograma)
			}
			achou = true
		}
		if a.caminho != arquivoDoMsinfo && a.caminho != arquivoDosProgramas && a.caminho != arquivoDosAjustesPrograma &&
			strings.Contains(strings.ToLower(semComentarios(a)), "exec.command") {
			t.Errorf("%s chama exec.Command", a.caminho)
		}
	}
	if !achou {
		t.Errorf("%s devia importar os/exec (a exceção do msinfo32)", arquivoDoMsinfo)
	}
}

func TestOMsinfoRodaSoOProgramaDoSistemaComOsDoisArgumentosCombinados(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		if a.caminho != arquivoDoMsinfo {
			continue
		}
		codigo := semComentarios(a)
		if n := strings.Count(codigo, "exec.CommandContext("); n != 1 || strings.Count(strings.ToLower(codigo), "exec.command") != 1 {
			t.Fatalf("esperava exatamente uma chamada exec.CommandContext, achei %d", n)
		}
		chamada := regexp.MustCompile(`exec\.CommandContext\(([^)]*)\)`).FindStringSubmatch(codigo)
		if chamada == nil || strings.Join(strings.Fields(chamada[1]), " ") != `ctx, programa, "/nfo", caminho` {
			t.Errorf("os argumentos da chamada fogem do combinado: %v", chamada)
		}
		for _, c := range []string{`programaMsinfo = "msinfo32.exe"`, `pastaDoSistema = "System32"`, "windows.GetSystemWindowsDirectory()"} {
			if !strings.Contains(codigo, c) {
				t.Errorf("o programa tem de vir da pasta do sistema: falta %q", c)
			}
		}
		for _, proibido := range []string{`"cmd`, "powershell", `"sh"`, "wmic", `"start`, "/c", "Getenv", "LookPath", "Env ="} {
			if strings.Contains(codigo, proibido) {
				t.Errorf("o arquivo do msinfo32 não pode ter %q", proibido)
			}
		}
		return
	}
	t.Errorf("não achei %s", arquivoDoMsinfo)
}
