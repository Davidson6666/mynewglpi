package atualizacao

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"cybertec/agente-legado/internal/arquivo"
)

// Names of the files in the staging folder (the "atualizacao" folder inside the data folder). The agent writes the first three;
// the updater writes the last one. The updater reads ONLY these names.
const (
	NomeManifesto  = "manifesto.json"
	NomeAssinatura = "manifesto.sig"
	NomeArquivo    = "agente.novo"
	NomeResultado  = "resultado.json"
)

// limites of what is read from the staging folder (it is writable by the low-privilege service, so it is untrusted input).
const (
	limiteManifestoBytes  = 1024
	limiteAssinaturaBytes = 256
	limiteResultadoBytes  = 2048
)

// Preparar puts a verified offer in the staging folder: the file (checked on the bytes written), then the manifest and the
// signature. `baixar` writes the file into w and returns the reason it could not be completed. On any failure nothing stays in
// the folder. The updater will check everything again; this only carries the decision.
func Preparar(dir string, o Oferta, baixar func(w io.Writer) (Motivo, error)) (Motivo, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return MotivoPreparoFalhou, err
	}
	Limpar(dir)
	novo := filepath.Join(dir, NomeArquivo)
	f, err := os.OpenFile(novo+".tmp", os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return MotivoPreparoFalhou, err
	}
	motivo, err := baixar(f)
	if cerr := f.Close(); err == nil && cerr != nil {
		err = cerr
	}
	if motivo != MotivoNenhum || err != nil {
		_ = os.Remove(novo + ".tmp")
		if motivo == MotivoNenhum {
			motivo = MotivoPreparoFalhou
		}
		return motivo, err
	}
	if err := os.Rename(novo+".tmp", novo); err != nil {
		_ = os.Remove(novo + ".tmp")
		return MotivoPreparoFalhou, err
	}
	// The manifest and the signature go last: the updater only starts from them.
	if err := arquivo.EscreverAtomico(filepath.Join(dir, NomeManifesto), []byte(o.Manifesto)); err != nil {
		Limpar(dir)
		return MotivoPreparoFalhou, err
	}
	if err := arquivo.EscreverAtomico(filepath.Join(dir, NomeAssinatura), []byte(o.Assinatura)); err != nil {
		Limpar(dir)
		return MotivoPreparoFalhou, err
	}
	return MotivoNenhum, nil
}

// Limpar removes the three files of an offer (never the result, never anything else, never recursively).
func Limpar(dir string) {
	for _, n := range []string{NomeManifesto, NomeAssinatura, NomeArquivo, NomeArquivo + ".tmp", NomeManifesto + ".tmp", NomeAssinatura + ".tmp"} {
		removerSeArquivoComum(filepath.Join(dir, n))
	}
}

// removerSeArquivoComum removes a file only if it is a regular file (never a link, a folder or a device): the folder is
// writable by a service with little privilege, and a link put there must not make the cleaner delete something elsewhere.
func removerSeArquivoComum(caminho string) {
	info, err := os.Lstat(caminho)
	if err != nil || !info.Mode().IsRegular() {
		return
	}
	_ = os.Remove(caminho)
}

// ErrPreparoInvalido is a staging folder that does not hold exactly what an offer looks like.
var ErrPreparoInvalido = errors.New("a pasta de preparo não tem uma oferta válida")

// abrirComum opens a regular file for reading, refusing links and anything that is not a plain file, and bounds its size.
func abrirComum(caminho string, limite int64) (*os.File, error) {
	info, err := os.Lstat(caminho)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > limite {
		return nil, ErrPreparoInvalido
	}
	return os.Open(caminho)
}

func lerPequeno(caminho string, limite int64) ([]byte, error) {
	f, err := abrirComum(caminho, limite)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, limite+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limite {
		return nil, ErrPreparoInvalido
	}
	return b, nil
}

// LerOferta reads the manifest and the signature that the agent left (the updater's first step). The file is NOT opened here:
// the updater opens it itself, only after it has verified the signature.
func LerOferta(dir string) (Oferta, error) {
	m, err := lerPequeno(filepath.Join(dir, NomeManifesto), limiteManifestoBytes)
	if err != nil {
		return Oferta{}, err
	}
	s, err := lerPequeno(filepath.Join(dir, NomeAssinatura), limiteAssinaturaBytes)
	if err != nil {
		return Oferta{}, err
	}
	return Oferta{Manifesto: string(m), Assinatura: string(s)}, nil
}

// AbrirArquivoPreparado opens the staged program for reading (a regular file only, no larger than the manifest says).
func AbrirArquivoPreparado(dir string, m Manifesto) (*os.File, error) {
	return abrirComum(filepath.Join(dir, NomeArquivo), m.Tamanho)
}

// Resultado is how an attempt ended, written by the updater for the agent to report.
type Resultado struct {
	VersaoOrigem string `json:"versaoOrigem"`
	VersaoAlvo   string `json:"versaoAlvo"`
	Resultado    string `json:"resultado"` // aplicada, recusada, revertida
	Motivo       string `json:"motivo"`    // ok or a Motivo
}

// Valido says whether every field is inside its closed list or format (the agent reports only what passes).
func (r Resultado) Valido() bool {
	if _, ok := ParseVersao(r.VersaoOrigem); !ok {
		return false
	}
	if _, ok := ParseVersao(r.VersaoAlvo); !ok {
		return false
	}
	switch r.Resultado {
	case "aplicada", "recusada", "revertida":
	default:
		return false
	}
	switch Motivo(r.Motivo) {
	case "ok", MotivoManifestoInvalido, MotivoAssinaturaInvalida, MotivoPlataformaDiferente, MotivoVersaoNaoMaior,
		MotivoTamanhoDiferente, MotivoHashDiferente, MotivoDownloadFalhou, MotivoPreparoFalhou, MotivoTrocaFalhou,
		MotivoNaoSubiuATempo, MotivoSemChave, MotivoAtualizadorAusente:
		return true
	}
	return false
}

// GravarResultado writes the result for the agent.
func GravarResultado(dir string, r Resultado) error {
	if !r.Valido() {
		return fmt.Errorf("resultado inválido")
	}
	b, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	return arquivo.EscreverAtomico(filepath.Join(dir, NomeResultado), b)
}

// LerResultado reads the result left by the updater. ok is false when there is none or it is not valid.
func LerResultado(dir string) (Resultado, bool) {
	b, err := lerPequeno(filepath.Join(dir, NomeResultado), limiteResultadoBytes)
	if err != nil {
		return Resultado{}, false
	}
	var r Resultado
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if d.Decode(&r) != nil || !r.Valido() {
		return Resultado{}, false
	}
	return r, true
}

// ApagarResultado removes the result once it was reported.
func ApagarResultado(dir string) { removerSeArquivoComum(filepath.Join(dir, NomeResultado)) }
