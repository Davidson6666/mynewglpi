package servico

import (
	"testing"

	"cybertec/agente-legado/internal/config"
)

// Every installation by the kit turns the self-update on (David, 2026-11-05): a fresh one, and one made over an older agent that
// had it off. The address follows the kit; nothing else of the configuration is touched.
func TestAInstalacaoSempreLigaAAtualizacaoAutomatica(t *testing.T) {
	novo, mudou := configDaInstalacao(config.Config{}, "https://suporte.exemplo")
	if !mudou || !novo.AtualizacaoAutomatica || novo.Servidor != "https://suporte.exemplo" {
		t.Errorf("instalação nova: %+v mudou=%v", novo, mudou)
	}

	antigo := config.Config{Servidor: "https://suporte.exemplo", AcoesRemotas: true}
	novo, mudou = configDaInstalacao(antigo, "https://suporte.exemplo")
	if !mudou || !novo.AtualizacaoAutomatica || !novo.AcoesRemotas {
		t.Errorf("por cima de um agente com a atualização desligada: %+v mudou=%v", novo, mudou)
	}

	ja := config.Config{Servidor: "https://suporte.exemplo", AtualizacaoAutomatica: true}
	if _, mudou = configDaInstalacao(ja, "https://suporte.exemplo"); mudou {
		t.Error("nada mudou: não precisa gravar de novo")
	}

	novo, mudou = configDaInstalacao(ja, "https://outro.exemplo")
	if !mudou || novo.Servidor != "https://outro.exemplo" || !novo.AtualizacaoAutomatica {
		t.Errorf("troca de endereço: %+v mudou=%v", novo, mudou)
	}
}
