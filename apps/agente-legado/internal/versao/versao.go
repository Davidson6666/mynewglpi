// Package versao holds the agent version. The build can replace it:
//
//	go build -ldflags "-X cybertec/agente-legado/internal/versao.Atual=1.0.0"
package versao

import "runtime"

// Atual is sent to the server on enrollment and on every heartbeat (1 to 40 characters).
var Atual = "1.0.0"

// Plataforma is the build this program is, the way the server and the signed manifests call it: windows-legado-amd64 (64 bits) or
// windows-legado-386 (32 bits). The server offers this agent only the update of ITS platform, and never the one of the regular agent
// (windows-amd64), and the manifest of another platform is refused here (internal/atualizacao).
func Plataforma() string { return "windows-legado-" + runtime.GOARCH }
