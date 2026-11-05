// Package versao holds the agent version. The build can replace it:
//
//	go build -ldflags "-X cybertec/agente/internal/versao.Atual=0.19.0"
package versao

// Atual is sent to the server on enrollment and on every heartbeat (1 to 40 characters).
var Atual = "0.19.0"
