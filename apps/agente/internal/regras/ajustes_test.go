package regras

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/ajustes"
)

// The Windows tweaks (David, 2026-11-19; docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md). The executor file of the tweaks
// writes HKLM values under a fixed list of roots, changes the start type of a service and calls the Windows power function (a pointer to
// one byte, hence "unsafe"). It is added to the allow lists of regras_test.go by this name; the locks of what it may do are in this file.
const arquivoDosAjustes = "internal/servico/ajustes_windows.go"

func TestOPacoteAjustesNaoFalaComRedeNemIniciaProgramas(t *testing.T) {
	achou := false
	for _, a := range codigoDeProducao(t) {
		if !strings.HasPrefix(a.caminho, "internal/ajustes/") {
			continue
		}
		achou = true
		for _, imp := range importacoes(a) {
			if imp != "errors" && imp != "strings" { // strings: pure text functions, no I/O
				t.Errorf("%s importa %q: o pacote ajustes é puro (só decide o que fazer)", a.caminho, imp)
			}
		}
	}
	if !achou {
		t.Fatal("não achei o pacote internal/ajustes")
	}
}

func TestOArquivoDosAjustesSoGravaNoHKLMDaLista(t *testing.T) {
	codigo := codigoDe(t, arquivoDosAjustes)
	if n := strings.Count(codigo, "if !chavePermitida(chave)"); n != 3 {
		t.Errorf("ler, gravar e remover conferem a chave antes de abrir: achei %d conferências (esperava 3)", n)
	}
	if strings.Count(codigo, "registry.CreateKey(") != 1 {
		t.Error("só o gravar cria a chave")
	}
	for _, proibido := range []string{"registry.CURRENT_USER", "registry.USERS", "registry.CLASSES_ROOT", "DeleteKey", "registry.ALL_ACCESS",
		"registry.WRITE", "SetBinaryValue", "SetQWordValue", "SetExpandStringValue", "SetStringsValue"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o arquivo dos ajustes menciona %q (fase 1: só valores DWORD e texto em HKLM)", proibido)
		}
	}
	if !strings.Contains(codigo, "ajustes.ChavesPermitidas()") {
		t.Error("a lista de chaves vem do catálogo")
	}
}

func TestOsAjustesNaoIniciamProgramas(t *testing.T) {
	codigo := strings.ToLower(codigoDe(t, arquivoDosAjustes))
	for _, proibido := range []string{"exec.", "os/exec", "createprocess", "shellexecute", "rodardosistema", "rodardesinstalador", "powercfg.exe", "cmd", "powershell"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o arquivo dos ajustes menciona %q: nenhum programa é iniciado", proibido)
		}
	}
	original := codigoDe(t, arquivoDosAjustes)
	if strings.Count(original, "procCallNtPowerInformation.Call(systemReserveHiberFile,") != 1 || !strings.Contains(original, "const systemReserveHiberFile = 10") {
		t.Error("a hibernação usa só a função de energia do Windows, com o nível fixo SystemReserveHiberFile")
	}
	if strings.Count(original, "windows.ChangeServiceConfig(s.Handle, windows.SERVICE_NO_CHANGE, tipo, windows.SERVICE_NO_CHANGE, nil, nil, nil, nil, nil, nil, nil)") != 1 {
		t.Error("o serviço muda só o tipo de início (todo o resto SERVICE_NO_CHANGE)")
	}
	for _, proibido := range []string{"CreateService", "DeleteService", "SetRecoveryActions", "UpdateConfig"} {
		if strings.Contains(original, proibido) {
			t.Errorf("o arquivo dos ajustes menciona %q", proibido)
		}
	}
}

func TestNenhumItemExcluidoEstaNoCatalogo(t *testing.T) {
	codigo := strings.ToLower(codigoDe(t, "internal/ajustes/catalogo.go"))
	for _, proibido := range []string{"bitlocker", "fvevol", "fdvdeny", "rdp", "shutup", "oosu", "autoadminlogon", "defaultpassword", "openssh",
		"sshd", "submitsamplesconsent", "spynet", "wuauserv", "noautoupdate", "disablewindowsupdateaccess", "windefend", "smartscreen", "enablelua"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o catálogo menciona %q: itens excluídos pelo David (2026-11-19) não entram", proibido)
		}
	}
}

func TestNenhumAjusteMexeEmServicoProtegido(t *testing.T) {
	for _, a := range ajustes.Catalogo {
		for _, op := range a.Operacoes {
			if op.Tipo == ajustes.OpServico && acoes.ServicoProtegido(acoes.ServicoParar, op.Nome) {
				t.Errorf("%s mexe no serviço protegido %s", a.ID, op.Nome)
			}
		}
	}
}

func TestOIDDoAjusteNuncaViraCaminhoNemComando(t *testing.T) {
	codigo := codigoDe(t, arquivoDosAjustes)
	if strings.Count(codigo, "filepath.Join(") != 1 || !strings.Contains(codigo, `filepath.Join(pastaDados, "ajustes.json")`) {
		t.Error("o único caminho montado é o arquivo fixo ajustes.json")
	}
	for _, proibido := range []string{"Sprintf", "+ id", "id +", "+ alvo", "alvo +"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o arquivo dos ajustes menciona %q: o id só serve para achar o ajuste no catálogo", proibido)
		}
	}
	puro := codigoDe(t, "internal/acoes/ajustes.go")
	if !strings.Contains(puro, "ajustes.Existe(alvo)") {
		t.Error("o alvo é conferido contra o catálogo antes de qualquer coisa")
	}
}

func TestAsAcoesDeAjusteNaoVaoEmLote(t *testing.T) {
	bruto, err := os.ReadFile(filepath.Join(raiz, "..", "..", "packages", "shared", "src", "acoes-remotas.ts"))
	if err != nil {
		t.Fatal(err)
	}
	bloco := regexp.MustCompile(`(?s)export const ACOES_EM_LOTE = \[(.*?)\] as const`).FindStringSubmatch(string(bruto))
	if bloco == nil {
		t.Fatal("não achei ACOES_EM_LOTE")
	}
	if strings.Contains(bloco[1], "ajuste_") {
		t.Error("ajustes não vão em lote na fase 1")
	}
}

func TestAcoesDeAjusteSaoAsTresDoCatalogo(t *testing.T) {
	var achadas []string
	for _, a := range acoes.Catalogo {
		if strings.HasPrefix(a, "ajuste_") {
			achadas = append(achadas, a)
		}
	}
	if strings.Join(achadas, ",") != "ajuste_aplicar,ajuste_desfazer,ajuste_ler" {
		t.Fatalf("ações de ajuste: %v", achadas)
	}
}

// Phase 2 (2026-11-21): the tweaks of the user profiles. The executor (SYSTEM) writes values in HKEY_USERS\<SID>\... of the profiles that are
// ALREADY LOADED (people with a session open), under a fixed list of keys. It never asks Windows for sessions or for user NAMES (only the
// names of the subkeys of HKEY_USERS, which are SIDs, are listed), never loads or unloads a hive and never creates a profile key.
const arquivoDosAjustesDeUsuario = "internal/servico/ajustes_usuarios_windows.go"

func TestOArquivoDosAjustesDeUsuarioSoGravaNasChavesDaListaDePerfisCarregados(t *testing.T) {
	codigo := codigoDe(t, arquivoDosAjustesDeUsuario)
	if n := strings.Count(codigo, "caminhoDoPerfil(perfil, chave)"); n != 3 {
		t.Errorf("ler, gravar e remover montam o caminho pela função que confere o SID e a chave: achei %d (esperava 3)", n)
	}
	if !strings.Contains(codigo, "ajustes.ChaveDoUsuarioPermitida(chave)") || !strings.Contains(codigo, "reSID.MatchString(perfil)") {
		t.Error("o caminho só sai depois de conferir a chave contra a lista do catálogo e o formato do SID")
	}
	if strings.Count(codigo, "registry.CreateKey(") != 1 {
		t.Error("só o gravar cria a chave, e só depois de confirmar que o perfil está carregado")
	}
	if !strings.Contains(codigo, "perfilCarregado(perfil)") {
		t.Error("o gravar confere que o perfil está carregado antes de criar qualquer chave")
	}
	for _, proibido := range []string{"registry.CURRENT_USER", "registry.CLASSES_ROOT", "registry.LOCAL_MACHINE", "DeleteKey", "registry.ALL_ACCESS",
		"registry.WRITE", "SetBinaryValue", "SetQWordValue", "SetExpandStringValue", "SetStringsValue", "RegLoadKey", "RegUnLoadKey", "LoadUserProfile",
		"WTS", "LookupAccount", "user.Current", "user.Lookup", "unsafe", "os/exec", "CreateProcess", "ShellExecute", "NetUser"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o arquivo dos ajustes de usuário menciona %q", proibido)
		}
	}
	if !strings.Contains(codigo, "registry.USERS") {
		t.Error("o arquivo dos ajustes de usuário usa HKEY_USERS")
	}
}

func TestOArquivoDosAjustesDeUsuarioSoListaSIDsDeContasReais(t *testing.T) {
	codigo := codigoDe(t, arquivoDosAjustesDeUsuario)
	if !strings.Contains(codigo, `^S-1-(5-21|12-1)(-[0-9]+)+$`) {
		t.Error("só SIDs de contas (locais, de domínio e da nuvem) são perfis; nunca .DEFAULT, _Classes nem contas do sistema")
	}
}

func TestOsAjustesDeUsuarioDoCatalogoSoTemValoresSimples(t *testing.T) {
	achou := false
	for _, a := range ajustes.Catalogo {
		for _, op := range a.Operacoes {
			if op.Tipo != ajustes.OpRegistroUsuario {
				continue
			}
			achou = true
			if strings.EqualFold(op.Nome, "") || strings.ContainsAny(op.Nome, `\/`) {
				t.Errorf("%s: nome de valor %q", a.ID, op.Nome)
			}
			for _, proibido := range []string{`\run`, `runonce`, `\shell`, `winlogon`, `userinit`, `policies\explorer\run`, `environment`, `startup`} {
				if strings.Contains(strings.ToLower(op.Chave), proibido) {
					t.Errorf("%s grava em %q: chave de inicialização de programas nunca entra", a.ID, op.Chave)
				}
			}
		}
	}
	if !achou {
		t.Fatal("não achei ajustes de usuário no catálogo")
	}
}

// Phase 3 (2026-11-21): the catalog names Edge and Brave only as the registry key of their POLICIES (what it writes); it never touches
// the data of a browser (profile, history, cookies, saved logins).
func TestOCatalogoSoCitaOEdgeComoPolitica(t *testing.T) {
	codigo := codigoDe(t, "internal/ajustes/catalogo.go")
	for _, proibido := range []string{"User Data", "Login Data", "Cookies", "History", "AppData", `\Users\`, "Chrome", "Firefox", "Web Data", "Bookmarks"} {
		if strings.Contains(codigo, proibido) {
			t.Errorf("o catálogo menciona %q: dados de navegador nunca entram", proibido)
		}
	}
	if !regexp.MustCompile("chaveEdge\\s+= `SOFTWARE.Policies.Microsoft.Edge`").MatchString(codigo) {
		t.Error("a chave do Edge é a das políticas")
	}
}
