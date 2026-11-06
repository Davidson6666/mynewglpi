package regras

import (
	"go/ast"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// The legacy agent runs on Windows 7 SP1 and Server 2008 R2, and there is no Windows 7 machine to try it on (David, 2026-11-06). This test
// is the replacement for that machine, as far as a test can be: EVERY function or name of the Windows libraries the agent uses (the
// packages golang.org/x/sys/windows, svc, mgr and registry, and each function loaded by name) has to be listed in win7_permitidas.txt with
// the oldest Windows that has it, taken from the "Requirements" table of the function on Microsoft Learn. A function that needs Windows 8
// or newer cannot be listed, so it cannot be used. The list is also kept free of names nobody uses.
//
// Line format:  <package>.<Name> minimo=<value> fonte=<where it was checked>
//   minimo: XP, Vista, 7 (functions); constante, tipo, erro (not functions: no minimum). Anything else (8, 10...) fails here.
//   Functions loaded by name: proc:<Name>, and libraries: dll:<name.dll>.

var minimosAceitos = map[string]bool{"XP": true, "Vista": true, "7": true, "constante": true, "tipo": true, "erro": true}

// pacotesDoWindows maps an import path to the name this test uses for it.
var pacotesDoWindows = map[string]string{
	"golang.org/x/sys/windows":          "windows",
	"golang.org/x/sys/windows/svc":      "svc",
	"golang.org/x/sys/windows/svc/mgr":  "mgr",
	"golang.org/x/sys/windows/registry": "registry",
}

func lerPermitidas(t *testing.T) map[string]string {
	t.Helper()
	bruto, err := os.ReadFile(filepath.Join("win7_permitidas.txt"))
	if err != nil {
		t.Fatal(err)
	}
	lista := map[string]string{}
	for i, l := range strings.Split(strings.ReplaceAll(string(bruto), "\r\n", "\n"), "\n") {
		l = strings.TrimSpace(l)
		if l == "" || strings.HasPrefix(l, "#") {
			continue
		}
		campos := strings.Fields(l)
		if len(campos) < 3 || !strings.HasPrefix(campos[1], "minimo=") || !strings.HasPrefix(campos[2], "fonte=") {
			t.Errorf("win7_permitidas.txt:%d: linha fora do formato: %q", i+1, l)
			continue
		}
		min := strings.TrimPrefix(campos[1], "minimo=")
		if !minimosAceitos[min] {
			t.Errorf("win7_permitidas.txt:%d: %s tem mínimo %q: só vale o que existe no Windows 7 (XP, Vista, 7)", i+1, campos[0], min)
		}
		if _, dup := lista[campos[0]]; dup {
			t.Errorf("win7_permitidas.txt:%d: %s aparece duas vezes", i+1, campos[0])
		}
		lista[campos[0]] = min
	}
	return lista
}

// usados returns every name of the Windows libraries that the production code uses.
func usados(t *testing.T) map[string]string {
	t.Helper()
	r := map[string]string{}
	for _, a := range codigoDeProducao(t) {
		alias := map[string]string{} // local name -> our name
		for _, i := range a.ast.Imports {
			caminho := strings.Trim(i.Path.Value, `"`)
			if nome, ok := pacotesDoWindows[caminho]; ok {
				local := nome
				if i.Name != nil {
					local = i.Name.Name
				}
				alias[local] = nome
			}
		}
		ast.Inspect(a.ast, func(n ast.Node) bool {
			switch x := n.(type) {
			case *ast.SelectorExpr:
				if id, ok := x.X.(*ast.Ident); ok {
					if nome, ok := alias[id.Name]; ok {
						r[nome+"."+x.Sel.Name] = a.caminho
					}
				}
			case *ast.CallExpr:
				var f string
				switch fn := x.Fun.(type) {
				case *ast.SelectorExpr:
					f = fn.Sel.Name
				case *ast.Ident:
					f = fn.Name
				}
				if len(x.Args) == 0 {
					break
				}
				lit, ok := x.Args[0].(*ast.BasicLit)
				if !ok {
					break
				}
				texto := strings.Trim(lit.Value, `"`)
				switch f {
				case "NewProc":
					r["proc:"+texto] = a.caminho
				case "NewLazyDLL", "NewLazySystemDLL":
					r["dll:"+texto] = a.caminho
				}
			}
			return true
		})
	}
	return r
}

func TestSoFuncoesDoWindows7(t *testing.T) {
	permitidas := lerPermitidas(t)
	vistos := usados(t)
	if len(vistos) < 20 {
		t.Fatalf("achei só %d nomes do Windows no código: o teste não está lendo o que devia", len(vistos))
	}
	var faltam, sobram []string
	for nome, arquivo := range vistos {
		if _, ok := permitidas[nome]; !ok {
			faltam = append(faltam, nome+" ("+arquivo+")")
		}
	}
	for nome := range permitidas {
		if _, ok := vistos[nome]; !ok {
			sobram = append(sobram, nome)
		}
	}
	sort.Strings(faltam)
	sort.Strings(sobram)
	if len(faltam) > 0 {
		t.Errorf("nomes do Windows usados e sem linha em win7_permitidas.txt (confira o mínimo na documentação da Microsoft antes de listar):\n  %s", strings.Join(faltam, "\n  "))
	}
	if len(sobram) > 0 {
		t.Errorf("linhas de win7_permitidas.txt que ninguém usa (tire-as):\n  %s", strings.Join(sobram, "\n  "))
	}
}

// The pseudo-handle of the process token exists only from Windows 8 (the function is not in the list, and this says why).
func TestNaoUsaOTokenPseudoDoWindows8(t *testing.T) {
	for _, a := range codigoDeProducao(t) {
		if strings.Contains(semComentarios(a), "GetCurrentProcessToken") {
			t.Errorf("%s usa GetCurrentProcessToken: o pseudo-token do processo só existe a partir do Windows 8; use OpenCurrentProcessToken", a.caminho)
		}
	}
}
