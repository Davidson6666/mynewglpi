package regras

import (
	"strings"
	"testing"
)

// The agent does not read who is logged in (decision of the David, 2026-10-24): the service account is not allowed to query
// the sessions of Windows (proved in the VM: "access denied"), and the account name of an employee is personal data that the
// store does not need. No code of the agent may ask the sessions, and no inventory field carries a user.
func TestOAgenteNaoConsultaSessoesNemColetaUsuario(t *testing.T) {
	proibidos := []string{"WTS", "wtsapi32", "quser", "qwinsta", "UserName", "ContaAtual", "contaAtual", "GetUserName", "WTSUserName"}
	for _, a := range codigoDeProducao(t) {
		codigo := semComentarios(a)
		for _, p := range proibidos {
			// The wallpaper (David, 2026-11-06): the executor asks for the ACTIVE SESSIONS and the token of their user, only in this file, to
			// start the program in that session and to find the user's registry key. It never asks for, keeps or sends a user NAME (the
			// other words stay forbidden here; pinned in papel_test.go).
			if a.caminho == arquivoDoPapelExecutor && (p == "WTS" || p == "wtsapi32") {
				continue
			}
			if strings.Contains(codigo, p) {
				t.Errorf("%s menciona %q: o agente não lê o usuário da sessão", a.caminho, p)
			}
		}
	}
}
