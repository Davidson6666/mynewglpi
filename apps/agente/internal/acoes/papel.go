package acoes

import (
	"errors"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// The wallpaper of the logged-in user (David, 2026-11-06; docs/superpowers/specs/2026-11-06-papel-de-parede-design.md). The pure rules: the
// two codes (the same words as packages/shared/src/acoes-remotas.ts), the five styles, what a picture must look like, and how the
// reading is told. The system work (the session of the user, the registry, the folder) is in internal/servico and internal/papel.

const (
	// PapelDeParedeAplicar puts a picture the server kept for the customer as the wallpaper of the user who is logged in.
	PapelDeParedeAplicar = "papel_de_parede_aplicar"
	// PapelDeParedeLer reads which wallpaper that user has: the type, the NAME of the file and the style. Never the picture.
	PapelDeParedeLer = "papel_de_parede_ler"
)

// The codes the agent reports for the wallpaper (a closed list, the same as CODIGOS_PAPEL on the server).
const (
	CodigoTrocado        = "trocado"
	CodigoNinguemLogado  = "ninguem_logado"
	CodigoImagemInvalida = "imagem_invalida"
	CodigoFalhouNaSessao = "falhou_na_sessao"
	CodigoLido           = "lido"
)

// PapelTamanhoMaximo is the biggest picture kept and downloaded (the server shrinks and recodes it to fit).
const PapelTamanhoMaximo = 5 * 1024 * 1024

// Estilos are the five ways the picture fills the screen; ValoresDoEstilo gives what Windows keeps for each.
var Estilos = []string{"preencher", "ajustar", "esticar", "lado_a_lado", "centralizar"}

// ValoresDoEstilo returns WallpaperStyle and TileWallpaper (as the text Windows keeps) for a style of the list.
func ValoresDoEstilo(estilo string) (wallpaperStyle, tileWallpaper string, ok bool) {
	switch estilo {
	case "preencher":
		return "10", "0", true
	case "ajustar":
		return "6", "0", true
	case "esticar":
		return "2", "0", true
	case "lado_a_lado":
		return "0", "1", true
	case "centralizar":
		return "0", "0", true
	}
	return "", "", false
}

var rotuloDoEstilo = map[string]string{
	"preencher": "preencher a tela", "ajustar": "ajustar à tela", "esticar": "esticar", "lado_a_lado": "lado a lado", "centralizar": "centralizar",
}

var formatoSHA256Papel = regexp.MustCompile(`^[0-9a-f]{64}$`)

// PastaDeEntradaDosPapeis is where the agent leaves the picture of an action for the executor: the "papeis" folder inside the data folder.
func PastaDeEntradaDosPapeis(pastaDados string) string { return filepath.Join(pastaDados, "papeis") }

// CaminhoDaImagemDaAcao is `<data>/papeis/<id>.img`, or "" for an id that is not a UUID (it goes into a file name, so nothing else is
// accepted). The executor builds the path the same way: the server never sends a path.
func CaminhoDaImagemDaAcao(pastaDados, id string) string {
	if !IDValido(id) {
		return ""
	}
	return filepath.Join(PastaDeEntradaDosPapeis(pastaDados), id+".img")
}

// SHA256Valido says whether the text is a SHA-256 in lower case hexadecimal.
func SHA256Valido(s string) bool { return formatoSHA256Papel.MatchString(s) }

// FormatoDaImagem tells JPEG and PNG apart by the first bytes (never by a name) and says the extension the file will have.
func FormatoDaImagem(b []byte) (ext string, ok bool) {
	if len(b) >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF {
		return "jpg", true
	}
	png := []byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}
	if len(b) >= len(png) {
		igual := true
		for i, v := range png {
			if b[i] != v {
				igual = false
				break
			}
		}
		if igual {
			return "png", true
		}
	}
	return "", false
}

// NomeDoArquivoDeImagem is the name of the picture inside the folder of the wallpapers: the first 8 characters of its SHA-256 and the
// extension. The name tells the reading that a wallpaper is the one this system applied.
func NomeDoArquivoDeImagem(sha256, ext string) string { return "papel-" + sha256[:8] + "." + ext }

// NomeValidoDeArquivoDeImagem says whether a name is exactly what NomeDoArquivoDeImagem makes (8 hexadecimal characters, jpg or png).
func NomeValidoDeArquivoDeImagem(nome string) bool { return formatoDoNomeDoPapel.MatchString(nome) }

var formatoDoNomeDoPapel = regexp.MustCompile(`^papel-[0-9a-f]{8}\.(jpg|png)$`)

// PapelAtual is what the reading found. Arquivo may hold a path as Windows keeps it: only the NAME ever goes out (the folder has the user name).
type PapelAtual struct {
	// Tipo is "imagem", "cor_solida", "apresentacao" or "outro".
	Tipo    string
	Arquivo string
	// Estilo is one of Estilos, or "" when Windows keeps something else.
	Estilo string
	// DaCybertec: the file is in the folder of the wallpapers of this system, under a name it makes.
	DaCybertec bool
	// NinguemLogado: there is no active session to read.
	NinguemLogado bool
}

var tiposDoPapel = map[string]string{
	"imagem": "imagem", "cor_solida": "cor sólida", "apresentacao": "apresentação de slides", "outro": "outro (Windows Spotlight ou desconhecido)",
}

// nomeDoArquivo keeps only the last part of a path, with either kind of slash.
func ultimoNomeDoCaminho(caminho string) string {
	if i := strings.LastIndexAny(caminho, `\/`); i >= 0 {
		caminho = caminho[i+1:]
	}
	return caminho
}

// DetalhesDoPapel tells the reading in plain Portuguese lines (at most five): the type, the file name, how it fills the screen and whether
// it is the picture applied by this system. Cleaned by textosDeDetalhe like every list of texts.
func DetalhesDoPapel(p PapelAtual) []string {
	tipo, ok := tiposDoPapel[p.Tipo]
	if !ok {
		tipo = tiposDoPapel["outro"]
	}
	linhas := []string{"Tipo: " + tipo}
	if nome := ultimoNomeDoCaminho(p.Arquivo); nome != "" && p.Tipo == "imagem" {
		linhas = append(linhas, "Arquivo: "+nome)
	}
	if r, ok := rotuloDoEstilo[p.Estilo]; ok && p.Tipo == "imagem" {
		linhas = append(linhas, "Estilo: "+r)
	}
	if p.Tipo == "imagem" && ultimoNomeDoCaminho(p.Arquivo) != "" {
		if p.DaCybertec {
			linhas = append(linhas, "É o papel de parede aplicado pela Cybertec.")
		} else {
			linhas = append(linhas, "É outro arquivo, não foi aplicado pela Cybertec.")
		}
	}
	return textosDeDetalhe(linhas)
}

// validarPapel checks the fields of the wallpaper in a request: the picture's data for the action that applies it, and none for the others.
func validarPapel(p Pedido) error {
	if p.Acao != PapelDeParedeAplicar {
		if p.Estilo != "" || p.ImagemSHA256 != "" || p.ImagemTamanho != 0 {
			return ErrPedidoInvalido
		}
		return nil
	}
	if _, _, ok := ValoresDoEstilo(p.Estilo); !ok || !SHA256Valido(p.ImagemSHA256) {
		return ErrPedidoInvalido
	}
	if p.ImagemTamanho < 1 || p.ImagemTamanho > PapelTamanhoMaximo {
		return ErrPedidoInvalido
	}
	// The action carries nothing else (no name, no target, no warning time).
	if p.NomeNovo != "" || p.ReiniciarDepois || p.Alvo != "" || p.Prazo != 0 || p.Agora {
		return ErrPedidoInvalido
	}
	return nil
}

// argumentosDoPapel are the six words of the executor for the wallpaper: id, code, 0, style, SHA-256 and size.
func argumentosDoPapel(p Pedido) []string {
	return []string{p.ID, p.Acao, "0", p.Estilo, p.ImagemSHA256, strconv.FormatInt(p.ImagemTamanho, 10)}
}

// deArgumentosDoPapel rebuilds and validates the request of the wallpaper in the executor.
func deArgumentosDoPapel(args []string) (Pedido, error) {
	if len(args) != 6 || args[2] != "0" {
		return Pedido{}, ErrPedidoInvalido
	}
	tamanho, err := strconv.ParseInt(args[5], 10, 64)
	if err != nil {
		return Pedido{}, errors.Join(ErrPedidoInvalido, err)
	}
	return Validar(Pedido{ID: args[0], Acao: args[1], Estilo: args[3], ImagemSHA256: args[4], ImagemTamanho: tamanho})
}

// resultadoDoPapel turns what the system said about a change of wallpaper into the result for the server.
func resultadoDoPapel(codigo string, err error) Resultado {
	if err != nil {
		return Resultado{Resultado: ResultadoFalhou, Codigo: CodigoFalhouNaSessao}
	}
	switch codigo {
	case CodigoTrocado:
		return Resultado{Resultado: ResultadoOK, Codigo: CodigoTrocado}
	case CodigoNinguemLogado:
		return Resultado{Resultado: ResultadoFalhou, Codigo: CodigoNinguemLogado}
	case CodigoImagemInvalida:
		return Resultado{Resultado: ResultadoRecusada, Codigo: CodigoImagemInvalida}
	}
	return Resultado{Resultado: ResultadoFalhou, Codigo: CodigoFalhouNaSessao}
}

// resultadoDaLeituraDoPapel turns a reading into the result: the lines of text, nothing else.
func resultadoDaLeituraDoPapel(p PapelAtual, err error) Resultado {
	if err != nil {
		return Resultado{Resultado: ResultadoFalhou, Codigo: CodigoFalhouNaSessao}
	}
	if p.NinguemLogado {
		return Resultado{Resultado: ResultadoFalhou, Codigo: CodigoNinguemLogado}
	}
	return Resultado{Resultado: ResultadoOK, Codigo: CodigoLido, Detalhes: DetalhesDoPapel(p)}
}
