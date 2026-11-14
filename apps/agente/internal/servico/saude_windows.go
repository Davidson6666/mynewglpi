//go:build windows

package servico

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"

	"cybertec/agente/internal/arquivo"
	"cybertec/agente/internal/inventario"
)

// The executor's half of the machine health (David, 2026-11-05; docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md). The
// agent starts the executor once a day with the local code ler_saude; this file reads, as LocalSystem and ONLY to read:
//   - each internal disk: its model, the failure prediction and, for NVMe, the health log (temperature, hours on, percentage used).
//     The disk is opened with NO read or write access: both queries are allowed on such a handle.
//   - the notebook battery: design and full-charge capacity, cycles.
//   - the event log: how many blue screens, unexpected shutdowns, disk errors and program crashes in 30 days, and the date of the
//     last successful Windows update. Only counts and one date: never the text of an event.
//   - the Windows backup log (agent 0.22.0): the moment of the newest successful backup and whether the newest backup event is a
//     failure. Only a moment and a flag: never the text of an event.
//   - BitLocker of the Windows disk, by the shell property Explorer uses.
// It writes one file, saude.json, in the agent's data folder. Nothing is changed, removed or started.

// ArquivoSaude is where the executor leaves the reading.
func ArquivoSaude(dados string) string { return filepath.Join(dados, "saude.json") }

// limiteArquivoSaude bounds what the agent reads back.
const limiteArquivoSaude = 64 << 10

// gravarSaude reads the machine and writes the reading for the agent.
func gravarSaude(dados string) {
	sp := lerSaudeDaMaquina()
	bruto, err := json.Marshal(sp)
	if err != nil {
		return
	}
	_ = arquivo.EscreverAtomico(ArquivoSaude(dados), bruto)
}

// LerSaudePrivilegiada is what the AGENT calls: the last reading the executor left and when it was written.
func LerSaudePrivilegiada(dados string) (*inventario.SaudePrivilegiada, time.Time, bool) {
	f, err := os.Open(ArquivoSaude(dados))
	if err != nil {
		return nil, time.Time{}, false
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Size() > limiteArquivoSaude {
		return nil, time.Time{}, false
	}
	var sp inventario.SaudePrivilegiada
	if json.NewDecoder(f).Decode(&sp) != nil {
		return nil, time.Time{}, false
	}
	sp.Normalizar()
	return &sp, info.ModTime(), true
}

func lerSaudeDaMaquina() inventario.SaudePrivilegiada {
	sp := inventario.SaudePrivilegiada{Discos: discosSaude(), Bateria: bateriaSaude(), BitLocker: bitLockerDoWindows()}
	sp.Falhas, sp.UltimaAtualizacao = eventosSaude()
	sp.Backup = backupDoWindows()
	sp.Normalizar()
	return sp
}

// ---------- disks ----------

const (
	ioctlStorageQueryProperty  = 0x2D1400
	ioctlStoragePredictFailure = 0x2D1100

	propriedadeDoDispositivo    = 0  // StorageDeviceProperty
	propriedadeDoProtocolo      = 50 // StorageDeviceProtocolSpecificProperty
	protocoloNVMe               = 3  // ProtocolTypeNvme
	nvmeTipoPaginaDeLog         = 2  // NVMeDataTypeLogPage
	nvmePaginaDeSaude           = 2  // SMART / Health Information
	tamanhoDadosDoProtocolo     = 40 // STORAGE_PROTOCOL_SPECIFIC_DATA
	tamanhoPaginaDeSaude        = 512
	barramentoUSB               = 7
	barramentoNVMe              = 17
	maximoDeDiscosFisicos       = 16
	tamanhoDescritorDispositivo = 1024
)

func discosSaude() []inventario.DiscoSaude {
	var discos []inventario.DiscoSaude
	for i := 0; i < maximoDeDiscosFisicos; i++ {
		caminho, err := windows.UTF16PtrFromString(`\\.\PhysicalDrive` + strconv.Itoa(i))
		if err != nil {
			continue
		}
		// Access 0: no read, no write. Only queries are possible on this handle.
		h, err := windows.CreateFile(caminho, 0, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, 0, 0)
		if err != nil {
			continue
		}
		modelo, barramento, ok := modeloDoDisco(h)
		if !ok || barramento == barramentoUSB {
			windows.CloseHandle(h)
			continue
		}
		d := inventario.DiscoSaude{Nome: "Disco " + strconv.Itoa(i)}
		if modelo != "" {
			d.Nome += " (" + modelo + ")"
		}
		d.FalhaPrevista = falhaPrevista(h)
		if barramento == barramentoNVMe {
			if log := paginaDeSaudeNVMe(h); log != nil {
				d.TemperaturaC, d.HorasLigado, d.DesgastePercent = inventario.SaudeDoNVMe(log)
			}
		}
		windows.CloseHandle(h)
		discos = append(discos, d)
	}
	return discos
}

// modeloDoDisco reads the product id and the bus type of the STORAGE_DEVICE_DESCRIPTOR. The serial number is not read.
func modeloDoDisco(h windows.Handle) (string, uint32, bool) {
	consulta := make([]byte, 12)
	binary.LittleEndian.PutUint32(consulta[0:], propriedadeDoDispositivo)
	saida := make([]byte, tamanhoDescritorDispositivo)
	var n uint32
	if windows.DeviceIoControl(h, ioctlStorageQueryProperty, &consulta[0], uint32(len(consulta)), &saida[0], uint32(len(saida)), &n, nil) != nil || n < 32 {
		return "", 0, false
	}
	barramento := binary.LittleEndian.Uint32(saida[28:32])
	modelo := ""
	if off := binary.LittleEndian.Uint32(saida[16:20]); off > 0 && off < n {
		fim := off
		for fim < n && saida[fim] != 0 {
			fim++
		}
		modelo = string(saida[off:fim])
	}
	m := inventario.Texto(modelo, 120)
	if m == nil {
		return "", barramento, true
	}
	return *m, barramento, true
}

// falhaPrevista asks the disk whether it predicts a failure (STORAGE_PREDICT_FAILURE.PredictFailure). nil = it does not say.
func falhaPrevista(h windows.Handle) *bool {
	saida := make([]byte, 4+512)
	var n uint32
	if windows.DeviceIoControl(h, ioctlStoragePredictFailure, nil, 0, &saida[0], uint32(len(saida)), &n, nil) != nil || n < 4 {
		return nil
	}
	b := binary.LittleEndian.Uint32(saida[0:4]) != 0
	return &b
}

// paginaDeSaudeNVMe reads the NVMe health log page through the storage driver (no pass-through command).
func paginaDeSaudeNVMe(h windows.Handle) []byte {
	// STORAGE_PROPERTY_QUERY { PropertyId, QueryType } + STORAGE_PROTOCOL_SPECIFIC_DATA + room for the page.
	buf := make([]byte, 8+tamanhoDadosDoProtocolo+tamanhoPaginaDeSaude)
	binary.LittleEndian.PutUint32(buf[0:], propriedadeDoProtocolo)
	dados := buf[8:]
	binary.LittleEndian.PutUint32(dados[0:], protocoloNVMe)
	binary.LittleEndian.PutUint32(dados[4:], nvmeTipoPaginaDeLog)
	binary.LittleEndian.PutUint32(dados[8:], nvmePaginaDeSaude)
	binary.LittleEndian.PutUint32(dados[16:], tamanhoDadosDoProtocolo)
	binary.LittleEndian.PutUint32(dados[20:], tamanhoPaginaDeSaude)
	var n uint32
	if windows.DeviceIoControl(h, ioctlStorageQueryProperty, &buf[0], uint32(len(buf)), &buf[0], uint32(len(buf)), &n, nil) != nil {
		return nil
	}
	// STORAGE_PROTOCOL_DATA_DESCRIPTOR { Version, Size, STORAGE_PROTOCOL_SPECIFIC_DATA }: the page starts at the offset it gives.
	off := int(binary.LittleEndian.Uint32(buf[8+16:]))
	tam := int(binary.LittleEndian.Uint32(buf[8+20:]))
	if off <= 0 || tam < tamanhoPaginaDeSaude || 8+off+tamanhoPaginaDeSaude > len(buf) {
		return nil
	}
	return buf[8+off : 8+off+tamanhoPaginaDeSaude]
}

// ---------- battery ----------

const (
	ioctlBatteryQueryTag         = 0x294040
	ioctlBatteryQueryInformation = 0x294044
)

// guidDaBateria is GUID_DEVICE_BATTERY.
var guidDaBateria = windows.GUID{Data1: 0x72631e54, Data2: 0x78a4, Data3: 0x11d0, Data4: [8]byte{0xbc, 0xf7, 0x00, 0xaa, 0x00, 0xb7, 0xb3, 0x2a}}

func bateriaSaude() *inventario.Bateria {
	caminhos, err := windows.CM_Get_Device_Interface_List("", &guidDaBateria, windows.CM_GET_DEVICE_INTERFACE_LIST_PRESENT)
	if err != nil {
		return nil
	}
	for _, c := range caminhos {
		p, err := windows.UTF16PtrFromString(c)
		if err != nil {
			continue
		}
		h, err := windows.CreateFile(p, windows.GENERIC_READ, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, 0, 0)
		if err != nil {
			continue
		}
		bat := informacaoDaBateria(h)
		windows.CloseHandle(h)
		if bat != nil {
			return bat
		}
	}
	return nil
}

func informacaoDaBateria(h windows.Handle) *inventario.Bateria {
	var espera, etiqueta uint32
	var n uint32
	if windows.DeviceIoControl(h, ioctlBatteryQueryTag, (*byte)(unsafe.Pointer(&espera)), 4, (*byte)(unsafe.Pointer(&etiqueta)), 4, &n, nil) != nil || etiqueta == 0 {
		return nil
	}
	// BATTERY_QUERY_INFORMATION { BatteryTag, InformationLevel = BatteryInformation (0), AtRate }.
	consulta := make([]byte, 12)
	binary.LittleEndian.PutUint32(consulta[0:], etiqueta)
	saida := make([]byte, 36)
	if windows.DeviceIoControl(h, ioctlBatteryQueryInformation, &consulta[0], 12, &saida[0], 36, &n, nil) != nil || n < 36 {
		return nil
	}
	return inventario.BateriaDaInformacao(saida)
}

// ---------- event log: counts and one date ----------

var (
	wevtapi                    = windows.NewLazySystemDLL("wevtapi.dll")
	procEvtQuery               = wevtapi.NewProc("EvtQuery")
	procEvtNext                = wevtapi.NewProc("EvtNext")
	procEvtClose               = wevtapi.NewProc("EvtClose")
	procEvtCreateRenderContext = wevtapi.NewProc("EvtCreateRenderContext")
	procEvtRender              = wevtapi.NewProc("EvtRender")
)

const (
	evtCanal          = 0x1   // EvtQueryChannelPath
	evtMaisNovoPrimei = 0x200 // EvtQueryReverseDirection
	evtLote           = 64
	evtEsperaMs       = 5000
	evtMaximo         = 100_000
	errSemMaisItens   = syscall.Errno(259) // ERROR_NO_MORE_ITEMS
	ultimos30Dias     = "TimeCreated[timediff(@SystemTime) <= 2592000000]"
	evtTipoFileTime   = 17
)

// The fixed queries. Only the number of events that match is used.
var (
	consultaTelasAzuis   = "*[System[Provider[@Name='Microsoft-Windows-WER-SystemErrorReporting'] and EventID=1001 and " + ultimos30Dias + "]]"
	consultaDesligamento = "*[System[Provider[@Name='Microsoft-Windows-Kernel-Power'] and EventID=41 and " + ultimos30Dias + "]]"
	consultaErrosDisco   = "*[System[((Provider[@Name='disk'] and (EventID=7 or EventID=11 or EventID=51 or EventID=153)) or (Provider[@Name='Ntfs' or @Name='Microsoft-Windows-Ntfs'] and EventID=55)) and " + ultimos30Dias + "]]"
	consultaTravamentos  = "*[System[Provider[@Name='Application Error'] and EventID=1000 and " + ultimos30Dias + "]]"
	consultaAtualizacao  = "*[System[Provider[@Name='Microsoft-Windows-WindowsUpdateClient'] and EventID=19]]"
)

func eventosSaude() (*inventario.Falhas, *string) {
	if procEvtQuery.Find() != nil {
		return nil, nil
	}
	f := &inventario.Falhas{}
	contagens := []struct {
		canal, consulta string
		destino         *int
	}{
		{"System", consultaTelasAzuis, &f.TelasAzuis},
		{"System", consultaDesligamento, &f.DesligamentosInesperados},
		{"System", consultaErrosDisco, &f.ErrosDisco},
		{"Application", consultaTravamentos, &f.Travamentos},
	}
	lidas := 0
	for _, c := range contagens {
		if n, ok := contarEventos(c.canal, c.consulta); ok {
			*c.destino = n
			lidas++
		}
	}
	if lidas < len(contagens) {
		f = nil // a partial count would read as "no failures": nothing is better
	}
	return f, dataDaUltimaAtualizacao()
}

func consultar(canal, consulta string, flags uintptr) (uintptr, error) {
	c, err := windows.UTF16PtrFromString(canal)
	if err != nil {
		return 0, err
	}
	q, err := windows.UTF16PtrFromString(consulta)
	if err != nil {
		return 0, err
	}
	h, _, e := procEvtQuery.Call(0, uintptr(unsafe.Pointer(c)), uintptr(unsafe.Pointer(q)), flags)
	if h == 0 {
		return 0, e
	}
	return h, nil
}

func contarEventos(canal, consulta string) (int, bool) {
	h, err := consultar(canal, consulta, evtCanal)
	if err != nil {
		return 0, false
	}
	defer procEvtClose.Call(h)
	total := 0
	var eventos [evtLote]uintptr
	for total < evtMaximo {
		var n uint32
		r, _, e := procEvtNext.Call(h, evtLote, uintptr(unsafe.Pointer(&eventos[0])), evtEsperaMs, 0, uintptr(unsafe.Pointer(&n)))
		for i := uint32(0); i < n && i < evtLote; i++ {
			procEvtClose.Call(eventos[i])
		}
		if r == 0 {
			if errors.Is(e, errSemMaisItens) {
				break
			}
			return 0, false
		}
		total += int(n)
	}
	if total > evtMaximo {
		total = evtMaximo
	}
	return total, true
}

// dataDaUltimaAtualizacao is the day of the newest "installation successful" of Windows Update (System, event 19).
func dataDaUltimaAtualizacao() *string {
	quando, _ := instanteDoMaisNovo("System", consultaAtualizacao)
	if quando == nil {
		return nil
	}
	dia := quando.Format("2006-01-02")
	return &dia
}

// Windows backup (Backup and Restore of Windows 7 and Windows Server Backup write to this log): event 4 = the backup finished
// successfully; 5 and 14 = it failed. File History and the OneDrive backup of Windows 11 write elsewhere and are not read.
const canalDoBackup = "Microsoft-Windows-Backup"

var (
	consultaBackupSucesso = "*[System[Provider[@Name='Microsoft-Windows-Backup'] and EventID=4]]"
	consultaBackupFalha   = "*[System[Provider[@Name='Microsoft-Windows-Backup'] and (EventID=5 or EventID=14)]]"
)

// backupDoWindows reads the newest success and the newest failure of the backup log. nil = the log could not be read (unknown, never
// "no backup"); an empty group = the log is readable and has no event (the machine never made a backup).
func backupDoWindows() *inventario.BackupWindows {
	if procEvtQuery.Find() != nil {
		return nil
	}
	sucesso, ok1 := instanteDoMaisNovo(canalDoBackup, consultaBackupSucesso)
	falha, ok2 := instanteDoMaisNovo(canalDoBackup, consultaBackupFalha)
	if !ok1 || !ok2 {
		return nil
	}
	_, houve := instanteDoMaisNovo(canalDoBackup, "*")
	return inventario.BackupDosEventos(sucesso, falha, houve)
}

// instanteDoMaisNovo is the moment (UTC) of the newest event that matches the query; the second value says whether the query could be run
// at all (false = the log does not exist or cannot be read).
func instanteDoMaisNovo(canal, consulta string) (*time.Time, bool) {
	h, err := consultar(canal, consulta, evtCanal|evtMaisNovoPrimei)
	if err != nil {
		return nil, false
	}
	defer procEvtClose.Call(h)
	var evento uintptr
	var n uint32
	if r, _, _ := procEvtNext.Call(h, 1, uintptr(unsafe.Pointer(&evento)), evtEsperaMs, 0, uintptr(unsafe.Pointer(&n))); r == 0 || n != 1 {
		return nil, true // the query ran and nothing matches
	}
	defer procEvtClose.Call(evento)
	caminho, err := windows.UTF16PtrFromString("Event/System/TimeCreated/@SystemTime")
	if err != nil {
		return nil, false
	}
	ctx, _, _ := procEvtCreateRenderContext.Call(1, uintptr(unsafe.Pointer(&caminho)), 0)
	if ctx == 0 {
		return nil, false
	}
	defer procEvtClose.Call(ctx)
	// One EVT_VARIANT: an 8-byte value, a count and a type.
	var valor [16]byte
	var usado, propriedades uint32
	if r, _, _ := procEvtRender.Call(ctx, evento, 0, uintptr(len(valor)), uintptr(unsafe.Pointer(&valor[0])), uintptr(unsafe.Pointer(&usado)), uintptr(unsafe.Pointer(&propriedades))); r == 0 {
		return nil, false
	}
	if propriedades != 1 || binary.LittleEndian.Uint32(valor[12:16]) != evtTipoFileTime {
		return nil, false
	}
	ft := binary.LittleEndian.Uint64(valor[0:8])
	f := windows.Filetime{LowDateTime: uint32(ft), HighDateTime: uint32(ft >> 32)}
	quando := time.Unix(0, f.Nanoseconds()).UTC()
	return &quando, true
}

// ---------- BitLocker, by the shell property of the Windows disk ----------

var (
	shell32                            = windows.NewLazySystemDLL("shell32.dll")
	procSHGetPropertyStoreFromParsingN = shell32.NewProc("SHGetPropertyStoreFromParsingName")
	propsys                            = windows.NewLazySystemDLL("propsys.dll")
	procPSGetPropertyKeyFromName       = propsys.NewProc("PSGetPropertyKeyFromName")
)

// iidPropertyStore is IID_IPropertyStore.
var iidPropertyStore = windows.GUID{Data1: 0x886d8eeb, Data2: 0x8cf2, Data3: 0x4446, Data4: [8]byte{0x8d, 0x02, 0xcd, 0xba, 0x1d, 0xbd, 0xcf, 0x99}}

type armazemDePropriedades struct{ tabela *[8]uintptr }

const (
	vtI4  = 3
	vtUI4 = 19
)

func bitLockerDoWindows() *string {
	if procSHGetPropertyStoreFromParsingN.Find() != nil || procPSGetPropertyKeyFromName.Find() != nil {
		return nil
	}
	win, err := windows.GetSystemWindowsDirectory()
	if err != nil {
		return nil
	}
	volume := filepath.VolumeName(win) + `\`
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_MULTITHREADED); err != nil {
		return nil
	}
	defer windows.CoUninitialize()

	var chave struct {
		fmtid windows.GUID
		pid   uint32
	}
	nome, _ := windows.UTF16PtrFromString("System.Volume.BitLockerProtection")
	if r, _, _ := procPSGetPropertyKeyFromName.Call(uintptr(unsafe.Pointer(nome)), uintptr(unsafe.Pointer(&chave))); r != 0 {
		return nil
	}
	caminho, _ := windows.UTF16PtrFromString(volume)
	var armazem *armazemDePropriedades
	if r, _, _ := procSHGetPropertyStoreFromParsingN.Call(uintptr(unsafe.Pointer(caminho)), 0, 0, uintptr(unsafe.Pointer(&iidPropertyStore)), uintptr(unsafe.Pointer(&armazem))); r != 0 || armazem == nil {
		return nil
	}
	// IPropertyStore: 0 QueryInterface, 1 AddRef, 2 Release, 3 GetCount, 4 GetAt, 5 GetValue.
	defer syscall.SyscallN(armazem.tabela[2], uintptr(unsafe.Pointer(armazem)))
	var valor [24]byte // PROPVARIANT
	if r, _, _ := syscall.SyscallN(armazem.tabela[5], uintptr(unsafe.Pointer(armazem)), uintptr(unsafe.Pointer(&chave)), uintptr(unsafe.Pointer(&valor[0]))); r != 0 {
		return nil
	}
	switch binary.LittleEndian.Uint16(valor[0:2]) {
	case vtI4, vtUI4:
		return inventario.BitLockerDaPropriedade(binary.LittleEndian.Uint32(valor[8:12]))
	}
	return nil
}
