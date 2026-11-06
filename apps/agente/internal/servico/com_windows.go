//go:build windows

package servico

import (
	"fmt"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// The small piece of COM the executor needs to talk to two Windows scripting objects by name (David, 2026-11-05 and 2026-11-06): the WMI
// scripting locator (the processor temperature, temperatura_windows.go) and the Windows Update Agent (the search for updates,
// atualizacoes_windows.go). Both are used through IDispatch: look a member up by a constant name, call it, read what it gives. Nothing here
// knows what the objects do; the two files that use it are pinned by internal/regras/programas_test.go.

var (
	ole32    = windows.NewLazySystemDLL("ole32.dll")
	oleaut32 = windows.NewLazySystemDLL("oleaut32.dll")

	procCoCreateInstance = ole32.NewProc("CoCreateInstance")
	procSysAllocString   = oleaut32.NewProc("SysAllocString")
	procSysFreeString    = oleaut32.NewProc("SysFreeString")
	procVariantClear     = oleaut32.NewProc("VariantClear")
)

// iidIDispatch is IID_IDispatch; iidNulo is the empty IID that IDispatch methods ask for.
var (
	iidIDispatch = windows.GUID{Data1: 0x00020400, Data2: 0, Data3: 0, Data4: [8]byte{0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}}
	iidNulo      = windows.GUID{}
)

const (
	clsctxInprocServer = 1
	localePadrao       = 0x0400
	metodoDoDispatch   = 1
	propriedadeDoDisp  = 2

	vtI4Wmi       = 3
	vtUI4Wmi      = 19
	vtBstrWmi     = 8
	vtBoolWmi     = 11
	vtDispatchWmi = 9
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

// erroCom is a failure of a COM object with the code it gave.
type erroCom struct {
	hresult uint32
	passo   string
}

func (e *erroCom) Error() string {
	return fmt.Sprintf("o objeto do Windows recusou %s (%#x)", e.passo, e.hresult)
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
		return 0, fmt.Errorf("sem memória para o texto")
	}
	return r, nil
}

// objetoDe reads the interface pointer a VARIANT holds (VT_DISPATCH) without turning a number into a pointer.
func objetoDe(v *variante) *objetoCom { return *(**objetoCom)(unsafe.Pointer(&v.val)) }

// textoDe reads the text a VARIANT holds (VT_BSTR); "" when it holds anything else.
func textoDe(v *variante) string {
	if v.vt != vtBstrWmi || v.val == 0 {
		return ""
	}
	return windows.UTF16PtrToString(*(**uint16)(unsafe.Pointer(&v.val)))
}

// inteiroDe reads the number a VARIANT holds (VT_I4 or VT_UI4).
func inteiroDe(v *variante) (int64, bool) {
	if v.vt != vtI4Wmi && v.vt != vtUI4Wmi {
		return 0, false
	}
	return int64(int32(v.val)), true
}

// booleanoDe reads the VARIANT_BOOL a VARIANT holds (VT_BOOL: -1 is true).
func booleanoDe(v *variante) (valor, ok bool) {
	if v.vt != vtBoolWmi {
		return false, false
	}
	return int16(v.val) != 0, true
}

// criarObjetoCom makes the COM object of a class and asks for its IDispatch.
func criarObjetoCom(clsid *windows.GUID) (*objetoCom, error) {
	var o *objetoCom
	if r, _, _ := procCoCreateInstance.Call(uintptr(unsafe.Pointer(clsid)), 0, clsctxInprocServer,
		uintptr(unsafe.Pointer(&iidIDispatch)), uintptr(unsafe.Pointer(&o))); r != 0 || o == nil {
		return nil, &erroCom{hresult: uint32(r), passo: "a criação do objeto"}
	}
	return o, nil
}

// idDoNome asks an IDispatch for the number of one of its members (a constant name).
func (o *objetoCom) idDoNome(nome string) (int32, error) {
	p, err := windows.UTF16PtrFromString(nome)
	if err != nil {
		return 0, err
	}
	var id int32
	// IDispatch::GetIDsOfNames is method 5: (riid, names, count, locale, ids).
	if r := o.chamar(5, uintptr(unsafe.Pointer(&iidNulo)), uintptr(unsafe.Pointer(&p)), 1, localePadrao, uintptr(unsafe.Pointer(&id))); r != 0 {
		return 0, &erroCom{hresult: uint32(r), passo: "o nome " + nome}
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
	var excecao excecaoDoDispatch
	// IDispatch::Invoke is method 6: (id, riid, locale, flags, params, result, exception, arg error).
	r := o.chamar(6, uintptr(id), uintptr(unsafe.Pointer(&iidNulo)), localePadrao, uintptr(modo), uintptr(unsafe.Pointer(&dp)),
		uintptr(unsafe.Pointer(&saida)), uintptr(unsafe.Pointer(&excecao)), 0)
	runtime.KeepAlive(invertidos)
	if r != 0 {
		hresult := uint32(r)
		// DISP_E_EXCEPTION: the object itself failed, and says why in the exception record.
		if hresult == 0x80020009 && excecao.scode != 0 {
			hresult = uint32(excecao.scode)
		}
		procSysFreeString.Call(excecao.fonte)
		procSysFreeString.Call(excecao.descricao)
		procSysFreeString.Call(excecao.ajuda)
		return variante{}, &erroCom{hresult: hresult, passo: nome}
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

// iniciarCom starts COM on this thread (the caller keeps the thread until the returned function runs).
func iniciarCom() (encerrar func(), err error) {
	runtime.LockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_MULTITHREADED); err != nil {
		runtime.UnlockOSThread()
		return nil, err
	}
	return func() {
		windows.CoUninitialize()
		runtime.UnlockOSThread()
	}, nil
}
