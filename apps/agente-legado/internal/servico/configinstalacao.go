package servico

import "cybertec/agente-legado/internal/config"

// configDaInstalacao is the configuration an installation by the kit leaves on the machine: the address of the server and the
// self-update switch ON (David, 2026-11-05: an update has to reach every machine by itself, never by a new round in the
// field). With the switch on and no stable version chosen by the administrator, nothing is offered, so turning it on changes
// nothing until a release is published. Every other setting (the remote actions) stays as it was. mudou says whether the file
// has to be written.
func configDaInstalacao(atual config.Config, servidor string) (novo config.Config, mudou bool) {
	novo = atual
	novo.Servidor = servidor
	novo.AtualizacaoAutomatica = true
	return novo, novo != atual
}
