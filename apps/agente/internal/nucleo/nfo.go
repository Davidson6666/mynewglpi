package nucleo

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/servidor"
)

const (
	// limiteNfoBruto is the largest .nfo the agent reads (the server refuses more than this once expanded).
	limiteNfoBruto = 256 << 20
	// tentativasDoEnvioNfo: the file took minutes to make, so a failed send is tried again, but not forever.
	tentativasDoEnvioNfo = 3
)

// concluirNfo is the second half of the action gerar_nfo (David, 2026-10-30): the executor made the .nfo in the data folder; here
// the agent compresses it, sends it to the server and ALWAYS removes it from the machine, whatever happened. The result that goes
// back carries only codes and sizes: never the path and never anything of the content.
func (a *Agente) concluirNfo(ctx context.Context, token, imp, id string, res acoes.Resultado) acoes.Resultado {
	c := a.Acoes
	if c.CaminhoDoNfo == nil {
		return res
	}
	caminho, err := c.CaminhoDoNfo(id)
	if err != nil {
		return res
	}
	// Whatever is left of the file leaves the machine, also when the executor failed or was refused.
	defer func() { _ = os.Remove(caminho) }()
	if res.Resultado != acoes.ResultadoOK {
		return res
	}
	gz, bruto, err := compactarNfo(caminho)
	if err != nil {
		a.Diario.Evento("nfo_nao_preparado", "motivo", err.Error())
		return acoes.Resultado{Resultado: acoes.ResultadoFalhou, Codigo: "msinfo_arquivo"}
	}
	for i := 0; i < tentativasDoEnvioNfo && ctx.Err() == nil; i++ {
		err = c.Servidor.EnviarNfo(ctx, token, imp, id, gz)
		if err == nil || errors.Is(err, servidor.ErrNfoJaEnviado) {
			a.Diario.Evento("nfo_enviado", "bytes", fmt.Sprint(bruto), "compactados", fmt.Sprint(int64(len(gz))))
			return acoes.Resultado{Resultado: acoes.ResultadoOK, Codigo: "enviado",
				Numeros: map[string]int64{"bytes": bruto, "bytesCompactados": int64(len(gz))}}
		}
		var recusado *servidor.ErroRecusado
		if errors.Is(err, servidor.ErrNaoAutorizado) || errors.As(err, &recusado) {
			break // the server would say the same again
		}
		a.Diario.Evento("nfo_envio_falhou", "tipo", tipoDoErro(err), "tentativa", fmt.Sprint(int64(i+1)))
		if i+1 < tentativasDoEnvioNfo && a.esperar(ctx, time.Duration(i+1)*20*time.Second) != nil {
			break
		}
	}
	return acoes.Resultado{Resultado: acoes.ResultadoFalhou, Codigo: "envio"}
}

// compactarNfo reads the file (never more than limiteNfoBruto) and returns its gzip and its original size.
func compactarNfo(caminho string) ([]byte, int64, error) {
	f, err := os.Open(caminho)
	if err != nil {
		return nil, 0, errors.New("sem_arquivo")
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return nil, 0, errors.New("sem_arquivo")
	}
	if info.Size() == 0 {
		return nil, 0, errors.New("vazio")
	}
	if info.Size() > limiteNfoBruto {
		return nil, 0, errors.New("grande_demais")
	}
	var saida bytes.Buffer
	zw := gzip.NewWriter(&saida)
	n, err := io.Copy(zw, io.LimitReader(f, limiteNfoBruto))
	if err != nil {
		return nil, 0, errors.New("leitura")
	}
	if err := zw.Close(); err != nil {
		return nil, 0, errors.New("compactacao")
	}
	if int64(saida.Len()) > servidor.LimiteNfoCompactado {
		return nil, 0, errors.New("grande_demais")
	}
	return saida.Bytes(), n, nil
}
