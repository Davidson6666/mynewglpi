// Package atualizador is the privileged half of the self-update (stage 5, step 6; docs/etapa-5.md, D7). It runs as the Windows
// service CybertecAtualizador (administrator rights), started by the agent only when an offer was staged, and it does ONE thing:
// put the new program in place of the old one and put the old one back if the new one does not talk to the server in time.
//
// What it promises, and tests prove:
//   - It makes no network call (the package that talks to the network is internal/servidor, which it does not import).
//   - It trusts nothing from the agent: it reads the staged offer as untrusted input, repeats EVERY check (the signature against
//     the keys of its own program, the platform, the version, the size and the SHA-256 on the very bytes it copies into a folder
//     that only administrators write) and only then touches the installed program.
//   - Any failure leaves the old program installed and running.
package atualizador

import (
	"crypto/ed25519"
	"os"
	"path/filepath"
	"time"

	"cybertec/agente-legado/internal/atualizacao"
)

// Sistema is what the swap needs from the machine. A fake stands in for it in the tests.
type Sistema interface {
	// PararAgente stops the agent service and waits until it is stopped.
	PararAgente() error
	// IniciarAgente starts the agent service.
	IniciarAgente() error
	// BatimentoDepoisDe says whether the agent has delivered a good heartbeat after the given moment.
	BatimentoDepoisDe(t time.Time) bool
	// Agora and Dormir are the clock (a fake clock in the tests).
	Agora() time.Time
	Dormir(d time.Duration)
	// ApagarOuAgendar removes a file, or marks it for removal at the next restart when it is in use.
	ApagarOuAgendar(caminho string) error
}

// Opcoes is what one run needs.
type Opcoes struct {
	// PastaPreparo is the "atualizacao" folder in the data folder (written by the agent: untrusted input).
	PastaPreparo string
	// ExeInstalado is the installed agent.exe (in the folder that only administrators write).
	ExeInstalado string
	// Chaves, Plataforma and VersaoAtual are the updater's OWN (compiled into the program that is running).
	Chaves      []ed25519.PublicKey
	Plataforma  string
	VersaoAtual string
	// EsperaMaxima is how long the new program has to deliver a heartbeat (5 minutes).
	EsperaMaxima time.Duration
	// Passo is how often the heartbeat is looked for.
	Passo time.Duration
}

// Trocar runs the swap. It returns what happened (and writes it in the staging folder for the agent to report); the boolean is
// false when there was no offer to look at (nothing is written then).
func Trocar(o Opcoes, sys Sistema) (atualizacao.Resultado, bool) {
	dir := o.PastaPreparo
	defer atualizacao.Limpar(dir) // the offer is consumed whatever happens; the result stays
	apagarResto(o.ExeInstalado, sys)

	oferta, err := atualizacao.LerOferta(dir)
	if err != nil {
		return atualizacao.Resultado{}, false
	}
	res := func(alvo, resultado string, motivo atualizacao.Motivo) (atualizacao.Resultado, bool) {
		r := atualizacao.Resultado{VersaoOrigem: o.VersaoAtual, VersaoAlvo: alvo, Resultado: resultado, Motivo: string(motivo)}
		if motivo == atualizacao.MotivoNenhum {
			r.Motivo = "ok"
		}
		_ = atualizacao.GravarResultado(dir, r) // a result that does not validate (a bad version text) is simply not written
		return r, true
	}

	// 1. Everything is checked again, here, with the updater's own keys.
	v := atualizacao.Verificador{Chaves: o.Chaves, Plataforma: o.Plataforma, VersaoAtual: o.VersaoAtual}
	m, motivo := v.Oferta(oferta)
	if motivo != atualizacao.MotivoNenhum {
		alvo := o.VersaoAtual
		if mm, err := atualizacao.Analisar(oferta.Manifesto); err == nil {
			alvo = mm.Versao
		}
		return res(alvo, "recusada", motivo)
	}

	// 2. The staged file is copied into the program folder (administrators only), checked on the bytes that are copied.
	pasta := filepath.Dir(o.ExeInstalado)
	novo := filepath.Join(pasta, "agente.exe.novo")
	removerComum(novo)
	origem, err := atualizacao.AbrirArquivoPreparado(dir, m)
	if err != nil {
		return res(m.Versao, "recusada", atualizacao.MotivoPreparoFalhou)
	}
	defer origem.Close()
	destino, err := os.OpenFile(novo, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o755)
	if err != nil {
		return res(m.Versao, "recusada", atualizacao.MotivoPreparoFalhou)
	}
	motivo, err = atualizacao.CopiarConferindo(m, origem, destino)
	if cerr := destino.Close(); err == nil && cerr != nil {
		err = cerr
	}
	if motivo != atualizacao.MotivoNenhum || err != nil {
		removerComum(novo)
		if motivo == atualizacao.MotivoNenhum || motivo == atualizacao.MotivoDownloadFalhou {
			motivo = atualizacao.MotivoPreparoFalhou
		}
		return res(m.Versao, "recusada", motivo)
	}

	// 3. The swap. The old program is kept aside, never deleted before the new one is proven.
	antigo := o.ExeInstalado + ".antigo"
	removerComum(antigo)
	if err := sys.PararAgente(); err != nil {
		removerComum(novo)
		_ = sys.IniciarAgente()
		return res(m.Versao, "recusada", atualizacao.MotivoTrocaFalhou)
	}
	if err := os.Rename(o.ExeInstalado, antigo); err != nil {
		removerComum(novo)
		_ = sys.IniciarAgente()
		return res(m.Versao, "recusada", atualizacao.MotivoTrocaFalhou)
	}
	if err := os.Rename(novo, o.ExeInstalado); err != nil {
		_ = os.Rename(antigo, o.ExeInstalado)
		removerComum(novo)
		_ = sys.IniciarAgente()
		return res(m.Versao, "recusada", atualizacao.MotivoTrocaFalhou)
	}

	// 4. The new program has to talk to the server; otherwise the old one comes back.
	inicio := sys.Agora()
	if err := sys.IniciarAgente(); err == nil && esperarBatimento(o, sys, inicio) {
		_ = sys.ApagarOuAgendar(antigo)
		return res(m.Versao, "aplicada", atualizacao.MotivoNenhum)
	}
	_ = sys.PararAgente()
	removerComum(o.ExeInstalado)
	if err := os.Rename(antigo, o.ExeInstalado); err != nil {
		// The worst case, and it is reported as it is: the old file could not come back. The next update or a reinstall fixes it.
		return res(m.Versao, "revertida", atualizacao.MotivoTrocaFalhou)
	}
	_ = sys.IniciarAgente()
	return res(m.Versao, "revertida", atualizacao.MotivoNaoSubiuATempo)
}

func esperarBatimento(o Opcoes, sys Sistema, inicio time.Time) bool {
	passo := o.Passo
	if passo <= 0 {
		passo = 2 * time.Second
	}
	limite := inicio.Add(o.EsperaMaxima)
	for {
		if sys.BatimentoDepoisDe(inicio) {
			return true
		}
		if !sys.Agora().Before(limite) {
			return false
		}
		sys.Dormir(passo)
	}
}

// apagarResto removes what an earlier swap left: the old program kept aside (it could not be deleted while it was the running
// image of this very service).
func apagarResto(exe string, sys Sistema) {
	antigo := exe + ".antigo"
	if info, err := os.Lstat(antigo); err == nil && info.Mode().IsRegular() {
		if os.Remove(antigo) != nil {
			_ = sys.ApagarOuAgendar(antigo)
		}
	}
	removerComum(exe + ".novo")
}

// removerComum removes a regular file; a link, a folder or anything else is left alone.
func removerComum(caminho string) {
	info, err := os.Lstat(caminho)
	if err != nil || !info.Mode().IsRegular() {
		return
	}
	_ = os.Remove(caminho)
}
