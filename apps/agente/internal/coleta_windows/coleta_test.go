//go:build windows

package coleta_windows

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cybertec/agente/internal/inventario"
)

// The real collection on this machine. It runs as whoever runs the tests (the service account is
// proven in the test virtual machine), and it checks the things that must always be true.
func TestColetaRealDessaMaquinaFicaDentroDoContrato(t *testing.T) {
	w := Novo("0.3.0-teste", time.Now().Add(-90*time.Second))
	inv, problemas := w.Coletar()
	t.Logf("problemas ao ler (códigos): %v", problemas)

	if inv.Maquina.Nome == "" {
		t.Error("nome da máquina vazio")
	}
	if !strings.HasPrefix(inv.Sistema.Nome, "Windows") {
		t.Errorf("sistema: %q", inv.Sistema.Nome)
	}
	if inv.Sistema.Build == nil || inv.Sistema.Arquitetura == nil {
		t.Errorf("build ou arquitetura não lidos: %v %v", inv.Sistema.Build, inv.Sistema.Arquitetura)
	}
	if inv.Hardware.Memoria == nil || *inv.Hardware.Memoria < 256<<20 {
		t.Errorf("memória: %v", inv.Hardware.Memoria)
	}
	if inv.Hardware.Processador.Modelo == nil || inv.Hardware.Processador.Nucleos == nil {
		t.Errorf("processador: %+v", inv.Hardware.Processador)
	}
	if len(inv.Hardware.Discos) == 0 || inv.Hardware.Discos[0].Tamanho <= 0 {
		t.Errorf("discos: %+v", inv.Hardware.Discos)
	}
	for _, d := range inv.Hardware.Discos {
		if d.Tipo != "ssd" && d.Tipo != "hdd" && d.Tipo != "outro" {
			t.Errorf("tipo de disco: %q", d.Tipo)
		}
	}
	if len(inv.Software) == 0 {
		t.Error("nenhum programa lido")
	}
	if len(inv.Servicos) < 20 {
		t.Errorf("só %d serviços", len(inv.Servicos))
	}
	if inv.Agente.SegundosAtivo < 89 || inv.Agente.SegundosAtivo > 120 {
		t.Errorf("tempo ativo: %d", inv.Agente.SegundosAtivo)
	}

	// What goes out is inside the contract and does not carry what is forbidden.
	bruto, err := inv.Marshal()
	if err != nil {
		t.Fatal(err)
	}
	if len(bruto) > 512*1024 {
		t.Errorf("o envio tem %d bytes (limite 512 KB)", len(bruto))
	}
	baixo := strings.ToLower(string(bruto))
	for _, p := range []string{`c:\\users`, "appdata", "\\\\"} {
		if strings.Contains(baixo, p) {
			t.Errorf("o envio contém %q", p)
		}
	}
	t.Logf("resumo: %s | %s | build %v | %v | %d núcleos | %d MB | discos %d | %d programas | %d serviços | %d IPv4 | MAC %v | usuário lido: %v | AnyDesk lido: %v | %d bytes", inv.Maquina.Nome, inv.Sistema.Nome, texto(inv.Sistema.Build), texto(inv.Sistema.Arquitetura), nucleos(inv), memoriaMB(inv), len(inv.Hardware.Discos), len(inv.Software), len(inv.Servicos), len(inv.Rede.IPv4), inv.Rede.MacPrincipal != nil, inv.Usuario.ContaAtual != nil, inv.AnyDesk.ID != nil, len(bruto))
	for _, d := range inv.Hardware.Discos {
		t.Logf("disco %s tipo %s tamanho %d GB serial lido: %v", d.Nome, d.Tipo, d.Tamanho>>30, d.NumeroSerie != nil)
	}
	// A second collection of an idle machine is "the same inventory" for the comparison.
	inv2, _ := w.Coletar()
	if inv.Estavel() != inv2.Estavel() {
		t.Log("duas coletas seguidas deram versões diferentes (uma máquina em uso pode mudar serviços ou programas): não é falha")
	}
}

func TestVerificarCoincideComAColetaCompleta(t *testing.T) {
	w := Novo("0.3.0-teste", time.Now())
	inv, _ := w.Coletar()
	if w.Verificar().Mudou(inv.DaVerificacao()) {
		t.Errorf("a verificação barata difere da coleta completa: %+v x %+v", w.Verificar(), inv.DaVerificacao())
	}
}

func TestAnyDeskLeDeUmArquivoSoAChaveDoID(t *testing.T) {
	pasta := t.TempDir()
	arq := filepath.Join(pasta, "system.conf")
	conteudo := "ad.session.pwd=SEGREDO-1\r\nad.anynet.id=987654321\r\nad.anynet.pwd_hash=SEGREDO-2\r\n"
	if err := os.WriteFile(arq, []byte(conteudo), 0o600); err != nil {
		t.Fatal(err)
	}
	w := &Windows{versao: "x", inicio: time.Now(), arquivoAnyDesk: arq}
	id := w.anydesk()
	if id == nil || *id != "987654321" {
		t.Fatalf("ID: %v", id)
	}

	w.arquivoAnyDesk = filepath.Join(pasta, "nao-existe.conf")
	if w.anydesk() != nil {
		t.Error("sem arquivo é 'não encontrado'")
	}
	if err := os.WriteFile(arq, []byte("ad.anynet.id=abc\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	w.arquivoAnyDesk = arq
	if w.anydesk() != nil {
		t.Error("valor que não é número deveria ser 'não encontrado'")
	}
}

func TestColetaNaoGravaNemMudaNada(t *testing.T) {
	// The AnyDesk file is only opened for reading: a read-only file is read all the same, and is not touched.
	pasta := t.TempDir()
	arq := filepath.Join(pasta, "system.conf")
	if err := os.WriteFile(arq, []byte("ad.anynet.id=123456789\n"), 0o400); err != nil {
		t.Fatal(err)
	}
	antes, _ := os.Stat(arq)
	w := &Windows{versao: "x", inicio: time.Now(), arquivoAnyDesk: arq}
	if id := w.anydesk(); id == nil {
		t.Fatal("arquivo somente leitura não foi lido")
	}
	depois, _ := os.Stat(arq)
	if !antes.ModTime().Equal(depois.ModTime()) || antes.Size() != depois.Size() {
		t.Error("o arquivo mudou")
	}
}

var _ inventario.Coletor = (*Windows)(nil)

func texto(p *string) string {
	if p == nil {
		return "(nulo)"
	}
	return *p
}

func nucleos(inv inventario.Inventario) int {
	if inv.Hardware.Processador.Nucleos == nil {
		return 0
	}
	return *inv.Hardware.Processador.Nucleos
}

func memoriaMB(inv inventario.Inventario) int64 {
	if inv.Hardware.Memoria == nil {
		return 0
	}
	return *inv.Hardware.Memoria >> 20
}
