package nucleo

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/arquivo"
)

// ServidorDeImagens is what the wallpaper needs from the HTTP client besides the remote actions: the picture of an action that was handed to
// this agent. A client that does not have it simply cannot apply a wallpaper (a refusal with a reason).
type ServidorDeImagens interface {
	ImagemDaAcao(ctx context.Context, token, impressao, id string, limite int64, consumir func(io.Reader) error) error
}

// baixarImagemDoPapel downloads the picture of a wallpaper action and CHECKS it before the executor is started: the exact size the server
// announced, its SHA-256 and the format (JPEG or PNG by the first bytes). Only then it is written, with an atomic write, as
// `<folder>/<id>.img`. Anything else is a refusal (the picture is not what was announced) or a failure (it could not be fetched), and no
// file is left behind. The second result is false when the action must not go on.
func (a *Agente) baixarImagemDoPapel(ctx context.Context, token, imp string, p acoes.Pedido) (acoes.Resultado, bool) {
	c := a.Acoes
	if _, err := acoes.Validar(p); err != nil {
		a.Diario.Evento("acao_recusada", "motivo", "fora_do_catalogo", "acao", p.Acao)
		return acoes.Resultado{Resultado: acoes.ResultadoRecusada, Codigo: "fora_do_catalogo"}, false
	}
	imagens, ok := c.Servidor.(ServidorDeImagens)
	if !ok || c.PastaDePapeis == nil || c.PastaDePapeis() == "" {
		a.Diario.Evento("acao_recusada", "motivo", "sem_executor", "acao", p.Acao)
		return acoes.Resultado{Resultado: acoes.ResultadoRecusada, Codigo: "sem_executor"}, false
	}
	var conteudo []byte
	err := imagens.ImagemDaAcao(ctx, token, imp, p.ID, p.ImagemTamanho, func(r io.Reader) error {
		var e error
		conteudo, e = io.ReadAll(r)
		return e
	})
	if err != nil {
		a.Diario.Evento("acao_imagem_nao_baixou", "tipo", tipoDoErro(err))
		return acoes.Resultado{Resultado: acoes.ResultadoFalhou, Codigo: acoes.CodigoImagemInvalida}, false
	}
	soma := sha256.Sum256(conteudo)
	_, formatoOk := acoes.FormatoDaImagem(conteudo)
	if int64(len(conteudo)) != p.ImagemTamanho || hex.EncodeToString(soma[:]) != p.ImagemSHA256 || !formatoOk {
		a.Diario.Evento("acao_imagem_recusada", "motivo", "diferente_do_anunciado")
		return acoes.Resultado{Resultado: acoes.ResultadoRecusada, Codigo: acoes.CodigoImagemInvalida}, false
	}
	pasta := c.PastaDePapeis()
	if err := os.MkdirAll(pasta, 0o700); err != nil {
		return acoes.Resultado{Resultado: acoes.ResultadoFalhou, Codigo: acoes.CodigoImagemInvalida}, false
	}
	if err := arquivo.EscreverAtomico(filepath.Join(pasta, p.ID+".img"), conteudo); err != nil {
		return acoes.Resultado{Resultado: acoes.ResultadoFalhou, Codigo: acoes.CodigoImagemInvalida}, false
	}
	return acoes.Resultado{}, true
}

// limparImagemDoPapel removes what was kept for the action (the executor already copied the picture where the users can read it).
func (a *Agente) limparImagemDoPapel(id string) {
	if a.Acoes.PastaDePapeis == nil || !acoes.IDValido(id) {
		return
	}
	pasta := a.Acoes.PastaDePapeis()
	if pasta == "" {
		return
	}
	for _, nome := range []string{id + ".img", id + ".img.tmp"} {
		if err := os.Remove(filepath.Join(pasta, nome)); err != nil && !errors.Is(err, os.ErrNotExist) {
			a.Diario.Evento("acao_imagem_nao_apagou")
		}
	}
}
