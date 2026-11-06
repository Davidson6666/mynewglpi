//go:build windows

package servico

import (
	"errors"

	"golang.org/x/sys/windows"

	"cybertec/agente/internal/acoes"
)

// The processor temperature (David, 2026-11-05: "pode adicionar o bitlocker e temperatura, abro exceção pra esses dois"). The ONE
// place of the agent that uses WMI, and only here, in the executor (which has the privilege), only through the action medir_temperatura
// asked for by the team: the class MSAcpi_ThermalZoneTemperature of the namespace ROOT\WMI, field CurrentTemperature. The collector
// of the inventory stays without WMI. The query text is a constant; nothing from the server reaches it. Many desktops report nothing
// or a made-up constant: then the answer is "sem informação", never a guess.
//
// It goes through the WMI scripting object (SWbemLocator, by IDispatch; com_windows.go): the direct locator interface is refused by this
// Windows build (E_NOINTERFACE, found on 2026-11-05), the scripting one is what every tool uses. Five names are looked up.

// CLSID_SWbemLocator ("WbemScripting.SWbemLocator").
var clsidSWbemLocator = windows.GUID{Data1: 0x76a64158, Data2: 0xcb41, Data3: 0x11d1, Data4: [8]byte{0x8b, 0x02, 0x00, 0x60, 0x08, 0x06, 0xd9, 0xb6}}

const (
	consultaDaTemperatura = "SELECT CurrentTemperature FROM MSAcpi_ThermalZoneTemperature"
	espacoDeNomesWmi      = `root\wmi`
	campoDaTemperatura    = "CurrentTemperature"
	servidorLocalWmi      = "."
	// iFlags of ExecQuery: wbemFlagReturnImmediately only (no forward-only, so the answer can be counted and indexed).
	wbemRetornoImediato = 16
	maxZonas            = 16
)

// MedirTemperatura reads the hottest plausible thermal zone, in degrees Celsius. The query, the namespace and the field are the
// constants above: nothing else is ever asked of WMI.
func (sistemaDoExecutor) MedirTemperatura() (int64, error) {
	decimos, err := numerosDoWmi(espacoDeNomesWmi, consultaDaTemperatura, campoDaTemperatura)
	if err != nil {
		var e *erroCom
		if errors.As(err, &e) {
			return 0, traduzirErroDoWmi(e.hresult)
		}
		return 0, err
	}
	var maior int64 = -1
	for _, d := range decimos {
		// Tenths of a kelvin to degrees Celsius; only what a processor can plausibly be is kept (a desktop board often answers a constant).
		if c := (d - 2732 + 5) / 10; d > 2732 && c >= 10 && c <= 120 && c > maior {
			maior = c
		}
	}
	if maior < 0 {
		return 0, acoes.ErrSemTemperatura
	}
	return maior, nil
}

// traduzirErroDoWmi turns a WMI failure into what the action answers. A machine whose WMI has no thermal class, or whose firmware does
// not support it, is "no information"; anything else (access denied, WMI not running) is a failure that keeps its code.
func traduzirErroDoWmi(hresult uint32) error {
	switch hresult {
	case 0x8004100C, // WBEM_E_NOT_SUPPORTED
		0x80041010, // WBEM_E_INVALID_CLASS
		0x80041002, // WBEM_E_NOT_FOUND
		0x8004100E, // WBEM_E_INVALID_NAMESPACE
		0x80041024: // WBEM_E_PROVIDER_NOT_CAPABLE
		return acoes.ErrSemTemperatura
	}
	return &acoes.ErroComCodigo{Codigo: hresult}
}

// numerosDoWmi runs one WQL query on one namespace of the local WMI and returns the integer field of each row (at most 16 rows).
func numerosDoWmi(espacoDeNomes, consultaWql, campo string) ([]int64, error) {
	encerrar, err := iniciarCom()
	if err != nil {
		return nil, err
	}
	defer encerrar()

	localizador, err := criarObjetoCom(&clsidSWbemLocator)
	if err != nil {
		return nil, err
	}
	defer localizador.liberar()

	servidor, err := textoComo(servidorLocalWmi)
	if err != nil {
		return nil, err
	}
	defer limpar(&servidor)
	espaco, err := textoComo(espacoDeNomes)
	if err != nil {
		return nil, err
	}
	defer limpar(&espaco)
	servicos, err := localizador.invocar("ConnectServer", metodoDoDispatch, servidor, espaco)
	if err != nil {
		return nil, err
	}
	defer limpar(&servicos)
	if servicos.vt != vtDispatchWmi {
		return nil, errors.New("o WMI não deu o serviço")
	}

	consulta, err := textoComo(consultaWql)
	if err != nil {
		return nil, err
	}
	defer limpar(&consulta)
	lingua, err := textoComo("WQL")
	if err != nil {
		return nil, err
	}
	defer limpar(&lingua)
	zonas, err := objetoDe(&servicos).invocar("ExecQuery", metodoDoDispatch, consulta, lingua, inteiroComo(wbemRetornoImediato))
	if err != nil {
		return nil, err
	}
	defer limpar(&zonas)
	if zonas.vt != vtDispatchWmi {
		return nil, errors.New("o WMI não deu a lista")
	}
	conjunto := objetoDe(&zonas)

	total, err := conjunto.invocar("Count", propriedadeDoDisp)
	if err != nil {
		return nil, err
	}
	n := int32(total.val)
	if n > maxZonas {
		n = maxZonas
	}
	var numeros []int64
	for i := int32(0); i < n; i++ {
		zona, err := conjunto.invocar("ItemIndex", metodoDoDispatch, inteiroComo(i))
		if err != nil || zona.vt != vtDispatchWmi {
			continue
		}
		valor, err := objetoDe(&zona).invocar(campo, propriedadeDoDisp)
		if err == nil {
			if v, ok := inteiroDe(&valor); ok {
				numeros = append(numeros, v)
			}
		}
		limpar(&valor)
		limpar(&zona)
	}
	return numeros, nil
}
