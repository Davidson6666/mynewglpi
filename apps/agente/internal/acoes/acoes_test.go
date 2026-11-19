package acoes

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

const idBom = "1c337c5b-789d-4b2f-8bfe-784851aba397"

func TestValidarSoAceitaOCatalogoEUmIdDeVerdade(t *testing.T) {
	for _, a := range Catalogo {
		pedido := Pedido{ID: idBom, Acao: a}
		if a == RenomearComputador {
			pedido.NomeNovo = "VENDAS-01" // the only action that needs a text
		}
		if ComAlvo(a) {
			pedido.Alvo = "Spooler" // the four actions of 2026-11-05 that take a target
			if a == ProgramaDesinstalar {
				pedido.Alvo = "Adobe Reader"
			}
			if a == AjusteAplicar || a == AjusteDesfazer {
				pedido.Alvo = "indexacao_desligar" // the tweaks of 2026-11-19 take the id of a tweak of the catalog
			}
		}
		if a == PapelDeParedeAplicar {
			pedido = pedidoDoPapel() // the wallpaper needs its style and its picture (SHA-256 and size)
		}
		if _, err := Validar(pedido); err != nil {
			t.Errorf("%s: %v", a, err)
		}
	}
	ruins := []Pedido{
		{ID: idBom, Acao: "cmd.exe /c del"},
		{ID: idBom, Acao: "powershell"},
		{ID: idBom, Acao: "REINICIAR"},
		{ID: idBom, Acao: ""},
		{ID: "x", Acao: Reiniciar},
		{ID: idBom + " ", Acao: RedeDNS},
		{ID: idBom, Acao: Reiniciar, Prazo: 10},
		{ID: idBom, Acao: Reiniciar, Prazo: 4000},
	}
	for _, p := range ruins {
		if _, err := Validar(p); err == nil {
			t.Errorf("%+v devia ser recusado", p)
		}
	}
}

func TestReiniciarTemPrazoPadraoEOsOutrosNaoLevamPrazo(t *testing.T) {
	p, _ := Validar(Pedido{ID: idBom, Acao: Reiniciar})
	if p.Prazo != PrazoReiniciarPadrao {
		t.Errorf("prazo: %d", p.Prazo)
	}
	q, _ := Validar(Pedido{ID: idBom, Acao: RedeDNS, Prazo: 999})
	if q.Prazo != 0 {
		t.Errorf("prazo de uma ação que não reinicia: %d", q.Prazo)
	}
}

func TestArgumentosIdaEVolta(t *testing.T) {
	p, _ := Validar(Pedido{ID: idBom, Acao: Reiniciar, Prazo: 120})
	q, err := DeArgumentos(Argumentos(p))
	if err != nil || q != p {
		t.Fatalf("%+v %v", q, err)
	}
	for _, args := range [][]string{nil, {idBom, RedeDNS}, {idBom, RedeDNS, "0", "extra"}, {idBom, "format c:", "0"}, {idBom, RedeDNS, "x"}} {
		if _, err := DeArgumentos(args); err == nil {
			t.Errorf("%v devia ser recusado", args)
		}
	}
}

type sistemaFalso struct {
	chamadas []string
	falha    error
	prazo    int
	msg      string
	limpou   bool
	nfoBytes int64
	idDoNfo  string
	// the rename (2026-10-30)
	nomeRecebido string
	erroNome     error
	// the wallpaper (2026-11-06)
	codigoDoPapel string
	papelAtual    PapelAtual
}

func (s *sistemaFalso) ReiniciarSpooler(limpar bool) (int64, error) {
	s.chamadas = append(s.chamadas, "spooler")
	s.limpou = limpar
	return 3, s.falha
}
func (s *sistemaFalso) LimparDNS() error { s.chamadas = append(s.chamadas, "dns"); return s.falha }
func (s *sistemaFalso) RenovarIP() (int64, error) {
	s.chamadas = append(s.chamadas, "ip")
	return 2, s.falha
}
func (s *sistemaFalso) LimparTemporarios(h int) (int64, int64, error) {
	s.chamadas = append(s.chamadas, "temp")
	if h != IdadeMinimaTemporarios {
		return 0, 0, errors.New("idade errada")
	}
	return 10, 2048, s.falha
}
func (s *sistemaFalso) AgendarReinicio(prazo int, msg string) error {
	s.chamadas = append(s.chamadas, "reiniciar")
	s.prazo, s.msg = prazo, msg
	return s.falha
}

func (s *sistemaFalso) GerarNfo(id string) (int64, error) {
	s.chamadas = append(s.chamadas, "nfo")
	s.idDoNfo = id
	return s.nfoBytes, s.falha
}

func TestExecutarChamaSoOQueAAcaoPede(t *testing.T) {
	casos := map[string]string{ImpressoraReiniciar: "spooler", ImpressoraLimpar: "spooler", RedeDNS: "dns", RedeRenovarIP: "ip", LimparTemporarios: "temp", Reiniciar: "reiniciar"}
	for acao, quer := range casos {
		s := &sistemaFalso{}
		r := Executar(Pedido{ID: idBom, Acao: acao}, s)
		if r.Resultado != ResultadoOK || len(s.chamadas) != 1 || s.chamadas[0] != quer {
			t.Errorf("%s: %+v %v", acao, r, s.chamadas)
		}
		if acao == ImpressoraLimpar && (!s.limpou || r.Numeros["arquivos"] != 3) {
			t.Errorf("limpar fila: %+v", r)
		}
		if acao == ImpressoraReiniciar && s.limpou {
			t.Error("reiniciar o spooler não pode limpar a fila")
		}
		if acao == Reiniciar && (s.prazo != PrazoReiniciarPadrao || s.msg == "" || r.Codigo != "agendado") {
			t.Errorf("reiniciar: %+v prazo %d", r, s.prazo)
		}
	}
}

func TestExecutarComFalhaDizQualParteFalhouSemDetalheDoSistema(t *testing.T) {
	s := &sistemaFalso{falha: errors.New(`C:\Windows\System32\spool\PRINTERS: acesso negado`)}
	r := Executar(Pedido{ID: idBom, Acao: ImpressoraLimpar}, s)
	if r.Resultado != ResultadoFalhou || r.Codigo != "spooler" {
		t.Errorf("%+v", r)
	}
	if r := Executar(Pedido{ID: idBom, Acao: "rm -rf"}, s); r.Resultado != ResultadoRecusada {
		t.Errorf("fora do catálogo: %+v", r)
	}
	// Temporary files: some removed and some in use is still a success, with the numbers.
	if r := Executar(Pedido{ID: idBom, Acao: LimparTemporarios}, s); r.Resultado != ResultadoOK || r.Numeros["arquivos"] != 10 {
		t.Errorf("temporários: %+v", r)
	}
}

func escrever(t *testing.T, caminho string, idade time.Duration) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(caminho), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(caminho, []byte("12345"), 0o644); err != nil {
		t.Fatal(err)
	}
	quando := time.Now().Add(-idade)
	if err := os.Chtimes(caminho, quando, quando); err != nil {
		t.Fatal(err)
	}
}

func TestLimparPastaSoApagaArquivosVelhosENaoSegueLinks(t *testing.T) {
	raiz := t.TempDir()
	fora := t.TempDir()
	escrever(t, filepath.Join(raiz, "velho.tmp"), 48*time.Hour)
	escrever(t, filepath.Join(raiz, "novo.tmp"), time.Hour)
	escrever(t, filepath.Join(raiz, "sub", "velho2.tmp"), 72*time.Hour)
	escrever(t, filepath.Join(fora, "importante.docx"), 400*time.Hour)
	velha := time.Now().Add(-72 * time.Hour)
	_ = os.Chtimes(filepath.Join(raiz, "sub"), velha, velha)
	// A link to a folder outside: never followed.
	linkCriado := os.Symlink(fora, filepath.Join(raiz, "atalho")) == nil

	arquivos, bytes := LimparPasta(raiz, time.Now().Add(-24*time.Hour))
	if arquivos != 2 || bytes != 10 {
		t.Errorf("removidos %d arquivos, %d bytes", arquivos, bytes)
	}
	if _, err := os.Stat(filepath.Join(raiz, "novo.tmp")); err != nil {
		t.Error("o arquivo novo (pode estar em uso) foi apagado")
	}
	if _, err := os.Stat(filepath.Join(raiz, "sub")); !os.IsNotExist(err) {
		t.Error("a subpasta vazia e velha devia sair")
	}
	if _, err := os.Stat(filepath.Join(fora, "importante.docx")); err != nil {
		t.Fatal("um arquivo FORA da pasta foi apagado através de um link")
	}
	if !linkCriado && runtime.GOOS == "windows" {
		t.Log("link simbólico não criado (sem o privilégio): a parte do link não foi provada nesta máquina")
	}
	if _, err := os.Stat(raiz); err != nil {
		t.Error("a própria pasta raiz não pode sair")
	}
}

func TestLimparPastaQueNaoExisteOuArquivoNaoFazNada(t *testing.T) {
	if a, b := LimparPasta(filepath.Join(t.TempDir(), "nao-existe"), time.Now()); a != 0 || b != 0 {
		t.Error("pasta que não existe")
	}
	f := filepath.Join(t.TempDir(), "arquivo")
	escrever(t, f, 100*time.Hour)
	if a, _ := LimparPasta(f, time.Now()); a != 0 {
		t.Error("um arquivo no lugar da pasta não pode ser apagado")
	}
}

// ---------- The msinfo32 action (2026-10-30) ----------

func TestGerarNfoEstaNoCatalogoESemPrazo(t *testing.T) {
	if !NoCatalogo(GerarNfo) || GerarNfo != "gerar_nfo" {
		t.Fatalf("gerar_nfo fora do catálogo: %q", GerarNfo)
	}
	p, err := Validar(Pedido{ID: idBom, Acao: GerarNfo, Prazo: 999})
	if err != nil || p.Prazo != 0 {
		t.Errorf("o prazo só vale para reiniciar: %+v %v", p, err)
	}
}

func TestCaminhoDoNfoFicaNaPastaNfoDosDados(t *testing.T) {
	base := t.TempDir()
	got, err := CaminhoDoNfo(base, idBom)
	if err != nil || got != filepath.Join(base, "nfo", idBom+".nfo") {
		t.Fatalf("caminho: %q %v", got, err)
	}
	for _, ruim := range []string{"", "x", "../" + idBom, idBom + "/..", idBom + ".nfo", "C:"} {
		if c, err := CaminhoDoNfo(base, ruim); err == nil {
			t.Errorf("id %q devia ser recusado, deu %q", ruim, c)
		}
	}
}

func TestExecutarGerarNfo(t *testing.T) {
	s := &sistemaFalso{nfoBytes: 1234}
	r := Executar(Pedido{ID: idBom, Acao: GerarNfo}, s)
	if r.Resultado != ResultadoOK || r.Codigo != "gerado" || r.Numeros["bytes"] != 1234 {
		t.Errorf("feliz: %+v", r)
	}
	if len(s.chamadas) != 1 || s.chamadas[0] != "nfo" || s.idDoNfo != idBom {
		t.Errorf("chamou %v com o id %q", s.chamadas, s.idDoNfo)
	}
	r = Executar(Pedido{ID: idBom, Acao: GerarNfo}, &sistemaFalso{nfoBytes: 10, falha: errors.New("x")})
	if r.Resultado != ResultadoFalhou || r.Codigo != "msinfo" {
		t.Errorf("falha: %+v", r)
	}
	r = Executar(Pedido{ID: idBom, Acao: GerarNfo}, &sistemaFalso{nfoBytes: 0})
	if r.Resultado != ResultadoFalhou || r.Codigo != "msinfo_vazio" {
		t.Errorf("arquivo vazio: %+v", r)
	}
}

// The 2026-11-05 methods: the old tests never ask for them, so they answer "nothing" (reparos_test.go has the real fake).
func (s *sistemaFalso) CorrecaoRapida() (int64, int64, error) { return 0, 0, nil }
func (s *sistemaFalso) CorrecaoProfunda() (map[string]int64, error) {
	return nil, nil
}
func (s *sistemaFalso) RedefinirRede() error                      { return nil }
func (s *sistemaFalso) BuscarAtualizacoes() (Atualizacoes, error) { return Atualizacoes{}, nil }
func (s *sistemaFalso) ControlarServico(_, _ string) error        { return nil }
func (s *sistemaFalso) DesinstalarPrograma(_ string) error        { return nil }
func (s *sistemaFalso) MedirTemperatura() (int64, error)          { return 0, nil }
