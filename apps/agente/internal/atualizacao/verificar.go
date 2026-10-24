package atualizacao

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"io"
)

// Motivo is why an offered version was not taken. The words are the same as the server's list (packages/shared:
// MOTIVOS_ATUALIZACAO); they are codes, never text of the system.
type Motivo string

// Motivos (a closed list).
const (
	MotivoNenhum              Motivo = ""
	MotivoManifestoInvalido   Motivo = "manifesto_invalido"
	MotivoAssinaturaInvalida  Motivo = "assinatura_invalida"
	MotivoPlataformaDiferente Motivo = "plataforma_diferente"
	MotivoVersaoNaoMaior      Motivo = "versao_nao_maior"
	MotivoTamanhoDiferente    Motivo = "tamanho_diferente"
	MotivoHashDiferente       Motivo = "hash_diferente"
	MotivoDownloadFalhou      Motivo = "download_falhou"
	MotivoPreparoFalhou       Motivo = "preparo_falhou"
	MotivoTrocaFalhou         Motivo = "troca_falhou"
	MotivoNaoSubiuATempo      Motivo = "nao_subiu_a_tempo"
	MotivoSemChave            Motivo = "sem_chave_configurada"
	MotivoAtualizadorAusente  Motivo = "atualizador_indisponivel"
)

// Oferta is what the server offers: the signed text, byte for byte, and its signature (base64).
type Oferta struct {
	Manifesto  string `json:"manifesto"`
	Assinatura string `json:"assinatura"`
}

// Verificador decides about an offered version. The updater builds its own (with the keys of its own program): it never takes
// the agent's word.
type Verificador struct {
	// Chaves are the public keys that are inside the program (two, to be able to change the key).
	Chaves []ed25519.PublicKey
	// Plataforma is the platform of this program.
	Plataforma string
	// VersaoAtual is the version of the program that is running.
	VersaoAtual string
}

// Oferta checks, in this order, and refuses at the first failure: a key exists; the text is the strict manifest; the signature
// is valid for one of the keys (BEFORE anything else in the manifest is believed); the platform is this one; the version is
// greater than the running one (there is no way back to an older version).
func (v Verificador) Oferta(o Oferta) (Manifesto, Motivo) {
	if len(v.Chaves) == 0 {
		return Manifesto{}, MotivoSemChave
	}
	m, err := Analisar(o.Manifesto)
	if err != nil {
		return Manifesto{}, MotivoManifestoInvalido
	}
	assinatura, err := base64.StdEncoding.DecodeString(o.Assinatura)
	if err != nil || len(assinatura) != ed25519.SignatureSize {
		return Manifesto{}, MotivoAssinaturaInvalida
	}
	assinado := []byte(PrefixoAssinatura + o.Manifesto)
	valida := false
	for _, k := range v.Chaves {
		if len(k) == ed25519.PublicKeySize && ed25519.Verify(k, assinado, assinatura) {
			valida = true
			break
		}
	}
	if !valida {
		return Manifesto{}, MotivoAssinaturaInvalida
	}
	if m.Plataforma != v.Plataforma {
		return Manifesto{}, MotivoPlataformaDiferente
	}
	alvo, _ := ParseVersao(m.Versao)
	atual, ok := ParseVersao(v.VersaoAtual)
	if !ok || alvo.Comparar(atual) <= 0 {
		return Manifesto{}, MotivoVersaoNaoMaior
	}
	return m, MotivoNenhum
}

// CopiarConferindo copies the file from r to w and checks, on the very bytes that were copied, the size and the SHA-256 of the
// manifest. Nothing past the size of the manifest is read (a file bigger than announced is refused without being stored whole).
// The caller discards what was written to w when the answer is not MotivoNenhum.
func CopiarConferindo(m Manifesto, r io.Reader, w io.Writer) (Motivo, error) {
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(w, h), io.LimitReader(r, m.Tamanho+1))
	if err != nil {
		return MotivoDownloadFalhou, err
	}
	if n != m.Tamanho {
		return MotivoTamanhoDiferente, nil
	}
	if hex.EncodeToString(h.Sum(nil)) != m.SHA256 {
		return MotivoHashDiferente, nil
	}
	return MotivoNenhum, nil
}
