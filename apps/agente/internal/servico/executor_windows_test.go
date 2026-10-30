//go:build windows

package servico

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cybertec/agente/internal/acoes"
)

const idDoTeste = "1c337c5b-789d-4b2f-8bfe-784851aba397"

func gravarResultado(t *testing.T, dados, id, conteudo string) string {
	t.Helper()
	pasta := PastaResultadosAcoes(dados)
	if err := os.MkdirAll(pasta, 0o700); err != nil {
		t.Fatal(err)
	}
	caminho := filepath.Join(pasta, id+".json")
	if err := os.WriteFile(caminho, []byte(conteudo), 0o600); err != nil {
		t.Fatal(err)
	}
	return caminho
}

func TestLerResultadoDaAcaoLeEApagaOArquivo(t *testing.T) {
	dados := t.TempDir()
	caminho := gravarResultado(t, dados, idDoTeste, `{"resultado":"concluida","codigo":"ok","numeros":{"arquivos":3}}`)
	r, ok := LerResultadoDaAcao(dados, idDoTeste)
	if !ok || r.Resultado != acoes.ResultadoOK || r.Numeros["arquivos"] != 3 {
		t.Fatalf("%+v %v", r, ok)
	}
	if _, err := os.Stat(caminho); !os.IsNotExist(err) {
		t.Error("o arquivo de resultado devia ter sido apagado")
	}
	if _, ok := LerResultadoDaAcao(dados, idDoTeste); ok {
		t.Error("lido duas vezes")
	}
}

func TestLerResultadoDaAcaoNaoConfiaNoConteudo(t *testing.T) {
	for nome, conteudo := range map[string]string{
		"json quebrado":       `{"resultado":`,
		"resultado inventado": `{"resultado":"ok","codigo":"ok"}`,
		"grande demais":       `{"resultado":"concluida","codigo":"ok","x":"` + strings.Repeat("a", 5000) + `"}`,
	} {
		dados := t.TempDir()
		gravarResultado(t, dados, idDoTeste, conteudo)
		r, ok := LerResultadoDaAcao(dados, idDoTeste)
		if !ok || r.Resultado != acoes.ResultadoFalhou || r.Codigo != "resultado_ilegivel" {
			t.Errorf("%s: %+v %v", nome, r, ok)
		}
	}
}

func TestLerResultadoDaAcaoSoAceitaIdDeVerdade(t *testing.T) {
	dados := t.TempDir()
	for _, id := range []string{"", "../../config", "x", idDoTeste + "/..", `..\token`} {
		if _, ok := LerResultadoDaAcao(dados, id); ok {
			t.Errorf("id %q aceito", id)
		}
	}
}

func TestOExecutorTemAsMesmasPermissoesDoAtualizador(t *testing.T) {
	sid := "S-1-5-80-1-2-3-4-5"
	if SDDLExecutor(sid) != SDDLAtualizador(sid) {
		t.Error("o executor devia ser iniciado só pelo SID do agente, como o atualizador")
	}
	if !strings.Contains(SDDLExecutor(sid), "(A;;RPLCRC;;;"+sid+")") || strings.Contains(SDDLExecutor(sid), ";;;WD)") || strings.Contains(SDDLExecutor(sid), ";;;AU)") || strings.Contains(SDDLExecutor(sid), ";;;BU)") {
		t.Errorf("permissões do executor: %s", SDDLExecutor(sid))
	}
}

func TestOAtalhoFicaNaAreaDeTrabalhoPublicaComUmNomeSo(t *testing.T) {
	caminho, err := CaminhoDoAtalho()
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(caminho) != "Abrir chamado Cybertec.url" || !strings.Contains(strings.ToLower(caminho), `\public\desktop`) {
		t.Errorf("caminho: %s", caminho)
	}
}

// The rename itself is NOT called in tests (it would rename the machine that runs them): only the checks around it.
func TestRenomearRecusaNomeForaDoFormatoSemTocarNoSistema(t *testing.T) {
	for _, ruim := range []string{"", "PC 1", "12345", "PC;calc", "-PC", strings.Repeat("A", 16)} {
		if err := (sistemaDoExecutor{}).RenomearComputador(ruim); err == nil {
			t.Errorf("%q devia ser recusado antes de qualquer chamada ao Windows", ruim)
		}
	}
}

func TestSaberSeEstaEmDominioSoLeEFunciona(t *testing.T) {
	if _, err := computadorEmDominio(); err != nil {
		t.Errorf("a leitura do domínio falhou: %v", err)
	}
}
