//go:build windows

package servico

import (
	"errors"
	"fmt"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"

	"cybertec/agente/internal/acoes"
)

// The processor temperature (David, 2026-11-05: "pode adicionar o bitlocker e temperatura, abro exceção pra esses dois"). The ONE
// place of the agent that uses WMI, and only here, in the executor (which has the privilege), only through the action medir_temperatura
// asked for by the team: the class MSAcpi_ThermalZoneTemperature of the namespace ROOT\WMI, field CurrentTemperature. The collector
// of the inventory stays without WMI. The query text is a constant; nothing from the server reaches it. Many desktops report nothing
// or a made-up constant: then the answer is "sem informação", never a guess.
//
// It goes through the WMI scripting object (SWbemLocator, by IDispatch): the direct locator interface is refused by this Windows build
// (E_NOINTERFACE, found on 2026-11-05), the scripting one is what every tool uses. Five names are looked up, all constants below.

var (
	ole32    = windows.NewLazySystemDLL("ole32.dll")
	oleaut32 = windows.NewLazySystemDLL("oleaut32.dll")

	procCoCreateInstance = ole32.NewProc("CoCreateInstance")
	procSysAllocString   = oleaut32.NewProc("SysAllocString")
	procSysFreeString    = oleaut32.NewProc("SysFreeString")
	procVariantClear     = oleaut32.NewProc("VariantClear")
)

var (
	// CLSID_SWbemLocator ("WbemScripting.SWbemLocator") and IID_IDispatch.
	clsidSWbemLocator = windows.GUID{Data1: 0x76a64158, Data2: 0xcb41, Data3: 0x11d1, Data4: [8]byte{0x8b, 0x02, 0x00, 0x60, 0x08, 0x06, 0xd9, 0xb6}}
	iidIDispatch      = windows.GUID{Data1: 0x00020400, Data2: 0, Data3: 0, Data4: [8]byte{0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}}
	iidNulo           = windows.GUID{}
)

const (
	consultaDaTemperatura = "SELECT CurrentTemperature FROM MSAcpi_ThermalZoneTemperature"
	espacoDeNomesWmi      = `root\wmi`
	campoDaTemperatura    = "CurrentTemperature"
	servidorLocalWmi      = "."
	// iFlags of ExecQuery: wbemFlagReturnImmediately only (no forward-only, so the answer can be counted and indexed).
	wbemRetornoImediato = 16

	clsctxInprocServer = 1
	localePadrao       = 0x0400
	metodoDoDispatch   = 1
	propriedadeDoDisp  = 2
	vtI4Wmi            = 3
	vtUI4Wmi           = 19
	vtBstrWmi          = 8
	vtDispatchWmi      = 9
	maxZonas           = 16
)

// objetoCom is a COM interface pointer: its first word points to the table of methods.
type objetoCom struct{ tabela *[32]uintptr }

func (o *objetoCom) chamar(indice int, args ...uintptr) uintptr {
	todos := append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)
	r, _, _ := syscall.SyscallN(o.tabela[indice], todos...)
	return r
}

func (o *objetoCom) liberar() {
	if o != nil {
		o.chamar(2)
	}
}

// variante is a VARIANT (24 bytes on 64-bit Windows).
type variante struct {
	vt    uint16
	_     [3]uint16
	val   uintptr
	extra uintptr
}

// excecaoDoDispatch is an EXCEPINFO (64 bytes on 64-bit Windows): the BSTRs are kept as plain addresses and freed after the call.
type excecaoDoDispatch struct {
	codigo    uint16
	_         [3]uint16
	fonte     uintptr
	descricao uintptr
	ajuda     uintptr
	_         uint32
	_         uint32
	_         uintptr
	_         uintptr
	scode     int32
	_         int32
}

type parametrosDoDispatch struct {
	argumentos  *variante
	nomeados    *int32
	nArgumentos uint32
	nNomeados   uint32
}

func bstr(s string) (uintptr, error) {
	p, err := windows.UTF16PtrFromString(s)
	if err != nil {
		return 0, err
	}
	r, _, _ := procSysAllocString.Call(uintptr(unsafe.Pointer(p)))
	if r == 0 {
		return 0, errors.New("sem memória para o texto")
	}
	return r, nil
}

// objetoDe reads the interface pointer a VARIANT holds (VT_DISPATCH) without turning a number into a pointer.
func objetoDe(v *variante) *objetoCom { return *(**objetoCom)(unsafe.Pointer(&v.val)) }

// idDoNome asks an IDispatch for the number of one of its members (a constant name).
func (o *objetoCom) idDoNome(nome string) (int32, error) {
	p, err := windows.UTF16PtrFromString(nome)
	if err != nil {
		return 0, err
	}
	var id int32
	// IDispatch::GetIDsOfNames is method 5: (riid, names, count, locale, ids).
	if r := o.chamar(5, uintptr(unsafe.Pointer(&iidNulo)), uintptr(unsafe.Pointer(&p)), 1, localePadrao, uintptr(unsafe.Pointer(&id))); r != 0 {
		return 0, &erroWmi{hresult: uint32(r), passo: "o nome " + nome}
	}
	return id, nil
}

// invocar calls a method or reads a property of an IDispatch. The arguments are given in natural order (they are reversed for COM here).
// The caller frees what comes back with limpar.
func (o *objetoCom) invocar(nome string, modo uint16, args ...variante) (variante, error) {
	id, err := o.idDoNome(nome)
	if err != nil {
		return variante{}, err
	}
	invertidos := make([]variante, len(args))
	for i, a := range args {
		invertidos[len(args)-1-i] = a
	}
	var dp parametrosDoDispatch
	if len(invertidos) > 0 {
		dp.argumentos = &invertidos[0]
		dp.nArgumentos = uint32(len(invertidos))
	}
	var saida variante
	// IDispatch::Invoke is method 6: (id, riid, locale, flags, params, result, exception, arg error).
	var excecao excecaoDoDispatch
	r := o.chamar(6, uintptr(id), uintptr(unsafe.Pointer(&iidNulo)), localePadrao, uintptr(modo), uintptr(unsafe.Pointer(&dp)),
		uintptr(unsafe.Pointer(&saida)), uintptr(unsafe.Pointer(&excecao)), 0)
	runtime.KeepAlive(invertidos)
	if r != 0 {
		hresult := uint32(r)
		// DISP_E_EXCEPTION: the WMI itself failed, and says why in the exception record.
		if hresult == 0x80020009 && excecao.scode != 0 {
			hresult = uint32(excecao.scode)
		}
		procSysFreeString.Call(excecao.fonte)
		procSysFreeString.Call(excecao.descricao)
		procSysFreeString.Call(excecao.ajuda)
		return variante{}, &erroWmi{hresult: hresult, passo: nome}
	}
	return saida, nil
}

func limpar(v *variante) { procVariantClear.Call(uintptr(unsafe.Pointer(v))) }

func textoComo(s string) (variante, error) {
	b, err := bstr(s)
	if err != nil {
		return variante{}, err
	}
	return variante{vt: vtBstrWmi, val: b}, nil
}

func inteiroComo(n int32) variante { return variante{vt: vtI4Wmi, val: uintptr(uint32(n))} }

// MedirTemperatura reads the hottest plausible thermal zone, in degrees Celsius. The query, the namespace and the field are the
// constants above: nothing else is ever asked of WMI.
func (sistemaDoExecutor) MedirTemperatura() (int64, error) {
	decimos, err := numerosDoWmi(espacoDeNomesWmi, consultaDaTemperatura, campoDaTemperatura)
	if err != nil {
		var e *erroWmi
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

// erroWmi is a failure of the WMI with the code it gave.
type erroWmi struct {
	hresult uint32
	passo   string
}

func (e *erroWmi) Error() string { return fmt.Sprintf("o WMI recusou %s (%#x)", e.passo, e.hresult) }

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
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_MULTITHREADED); err != nil {
		return nil, err
	}
	defer windows.CoUninitialize()

	var localizador *objetoCom
	if r, _, _ := procCoCreateInstance.Call(uintptr(unsafe.Pointer(&clsidSWbemLocator)), 0, clsctxInprocServer,
		uintptr(unsafe.Pointer(&iidIDispatch)), uintptr(unsafe.Pointer(&localizador))); r != 0 || localizador == nil {
		return nil, &erroWmi{hresult: uint32(r), passo: "a criação do objeto"}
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
		if err == nil && (valor.vt == vtI4Wmi || valor.vt == vtUI4Wmi) {
			numeros = append(numeros, int64(int32(valor.val)))
		}
		limpar(&valor)
		limpar(&zona)
	}
	return numeros, nil
}
