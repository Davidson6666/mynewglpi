//go:build windows

package servico

import (
	"errors"

	"golang.org/x/sys/windows"

	"cybertec/agente/internal/acoes"
)

// The search for Windows updates (David, 2026-11-06: "mostra o resultado completo e de verdade", when the old action only asked Windows
// to scan and never knew what it found). It uses the Windows Update Agent by its scripting objects (com_windows.go), ONLY to SEARCH:
// it asks what is waiting for this machine and reads the answer. It never downloads, installs, hides or changes anything. The
// criteria are a constant; nothing from the server reaches it. Members looked up: CreateUpdateSearcher, Search, ResultCode, Updates,
// Count, Item, Title, MsrcSeverity, IsDownloaded, Type and, on the system information object, RebootRequired.

var (
	// CLSID of "Microsoft.Update.Session" and of "Microsoft.Update.SystemInfo".
	clsidSessaoDoWindowsUpdate = windows.GUID{Data1: 0x4cb43d7f, Data2: 0x7eee, Data3: 0x4906, Data4: [8]byte{0x86, 0x98, 0x60, 0xda, 0x1c, 0x38, 0xf2, 0xfe}}
	clsidInformacoesDoSistema  = windows.GUID{Data1: 0xc01b9ba0, Data2: 0xbea7, Data3: 0x41ba, Data4: [8]byte{0xb6, 0x04, 0xd0, 0xa3, 0x6f, 0x46, 0x9f, 0x33}}
)

const (
	// Not installed and not hidden: what the Settings screen would list as waiting.
	criterioDaBusca = "IsInstalled=0 and IsHidden=0"
	// The most updates read one by one (the totals are still counted from the collection).
	maxAtualizacoesLidas = 200
	tipoDriver           = 2
)

// BuscarAtualizacoes asks Windows Update what is waiting for this machine and returns the counts and the titles.
func (sistemaDoExecutor) BuscarAtualizacoes() (acoes.Atualizacoes, error) {
	a, err := buscarAtualizacoes()
	if err != nil {
		var e *erroCom
		if errors.As(err, &e) {
			return acoes.Atualizacoes{}, &acoes.ErroComCodigo{Codigo: e.hresult}
		}
		return acoes.Atualizacoes{}, err
	}
	return a, nil
}

func buscarAtualizacoes() (acoes.Atualizacoes, error) {
	var a acoes.Atualizacoes
	encerrar, err := iniciarCom()
	if err != nil {
		return a, err
	}
	defer encerrar()

	sessao, err := criarObjetoCom(&clsidSessaoDoWindowsUpdate)
	if err != nil {
		return a, err
	}
	defer sessao.liberar()
	buscador, err := sessao.invocar("CreateUpdateSearcher", metodoDoDispatch)
	if err != nil {
		return a, err
	}
	defer limpar(&buscador)
	if buscador.vt != vtDispatchWmi {
		return a, errors.New("o Windows Update não deu o buscador")
	}
	criterio, err := textoComo(criterioDaBusca)
	if err != nil {
		return a, err
	}
	defer limpar(&criterio)
	// The search itself: it can take a few minutes against a slow update source.
	resposta, err := objetoDe(&buscador).invocar("Search", metodoDoDispatch, criterio)
	if err != nil {
		return a, err
	}
	defer limpar(&resposta)
	if resposta.vt != vtDispatchWmi {
		return a, errors.New("o Windows Update não deu a resposta")
	}
	lista, err := objetoDe(&resposta).invocar("Updates", propriedadeDoDisp)
	if err != nil {
		return a, err
	}
	defer limpar(&lista)
	if lista.vt != vtDispatchWmi {
		return a, errors.New("o Windows Update não deu a lista")
	}
	colecao := objetoDe(&lista)
	total, err := colecao.invocar("Count", propriedadeDoDisp)
	if err != nil {
		return a, err
	}
	n, _ := inteiroDe(&total)
	a.Pendentes = n
	if n > maxAtualizacoesLidas {
		n = maxAtualizacoesLidas
	}
	for i := int32(0); i < int32(n); i++ {
		item, err := colecao.invocar("Item", propriedadeDoDisp, inteiroComo(i))
		if err != nil || item.vt != vtDispatchWmi {
			continue
		}
		u := objetoDe(&item)
		if titulo, err := u.invocar("Title", propriedadeDoDisp); err == nil {
			if t := textoDe(&titulo); t != "" {
				a.Titulos = append(a.Titulos, t)
			}
			limpar(&titulo)
		}
		if gravidade, err := u.invocar("MsrcSeverity", propriedadeDoDisp); err == nil {
			switch textoDe(&gravidade) {
			case "Critical":
				a.Criticas++
			case "Important":
				a.Importantes++
			}
			limpar(&gravidade)
		}
		if baixada, err := u.invocar("IsDownloaded", propriedadeDoDisp); err == nil {
			if v, ok := booleanoDe(&baixada); ok && v {
				a.Baixadas++
			}
			limpar(&baixada)
		}
		if tipo, err := u.invocar("Type", propriedadeDoDisp); err == nil {
			if v, ok := inteiroDe(&tipo); ok && v == tipoDriver {
				a.Drivers++
			}
			limpar(&tipo)
		}
		limpar(&item)
	}
	a.ReinicioPendente = reinicioPendenteDoWindows()
	return a, nil
}

// reinicioPendenteDoWindows asks the system information object whether Windows is waiting for a restart. It answers false when it cannot tell.
func reinicioPendenteDoWindows() bool {
	info, err := criarObjetoCom(&clsidInformacoesDoSistema)
	if err != nil {
		return false
	}
	defer info.liberar()
	v, err := info.invocar("RebootRequired", propriedadeDoDisp)
	if err != nil {
		return false
	}
	defer limpar(&v)
	b, _ := booleanoDe(&v)
	return b
}
