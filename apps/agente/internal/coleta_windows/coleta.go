//go:build windows

// Package coleta_windows reads the machine: the registry and the Windows APIs, for the fields of the
// approved list (D4 of docs/etapa-5.md) and nothing else. It is the ONLY package of the agent that
// reads the registry for inventory or calls these system APIs (David, 2026-10-23): a test in
// internal/regras pins the list of functions, registry keys and value names used here, and keeps
// os/exec, PowerShell, WMI and unsafe out of every other package.
//
// It never reads file contents, browsers, e-mail, other users, processes, environment variables,
// Wi-Fi, open connections or any password or token. The AnyDesk ID is read from one line of
// system.conf (D5); the program is never executed.
package coleta_windows

import (
	"os"
	"strconv"
	"time"

	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/impressao"
	"cybertec/agente/internal/inventario"
)

// Windows is the collector for this machine.
type Windows struct {
	versao string
	inicio time.Time
	// arquivoAnyDesk is the path of AnyDesk's system.conf. Empty = the standard place
	// (%ProgramData%\AnyDesk\system.conf, found through the known-folder API, not an environment variable).
	arquivoAnyDesk string
}

// Novo makes the collector. `versao` is the agent's version and `inicio` is when the service started
// (the time active counts from there).
func Novo(versao string, inicio time.Time) *Windows {
	return &Windows{versao: versao, inicio: inicio}
}

// Chaves e valores do registro lidos (a lista é conferida por um teste de regras).
const (
	chaveBIOS      = `HARDWARE\DESCRIPTION\System\BIOS`
	chaveCPU       = `HARDWARE\DESCRIPTION\System\CentralProcessor\0`
	chaveVersaoWin = `SOFTWARE\Microsoft\Windows NT\CurrentVersion`
)

var _ inventario.Coletor = (*Windows)(nil)

// Coletar reads everything on the approved list. What cannot be read stays empty and its code is
// returned (for the local log); it never aborts the inventory.
func (w *Windows) Coletar() (inventario.Inventario, []string) {
	var inv inventario.Inventario
	var problemas []string
	falha := func(codigo string) { problemas = append(problemas, codigo) }

	inv.Agente.Versao = w.versao
	inv.Agente.SegundosAtivo = int64(time.Since(w.inicio).Seconds())

	// Machine: host name, maker, model, serial number of the equipment.
	if nome, err := os.Hostname(); err == nil {
		inv.Maquina.Nome = nome
	} else {
		falha("nome_da_maquina_nao_lido")
	}
	inv.Maquina.Fabricante = inventario.Texto(lerTexto(chaveBIOS, "SystemManufacturer"), 120)
	inv.Maquina.Modelo = inventario.Texto(lerTexto(chaveBIOS, "SystemProductName"), 120)
	if inv.Maquina.Fabricante == nil || inv.Maquina.Modelo == nil {
		falha("fabricante_ou_modelo_nao_lido")
	}
	var tabelaSMBIOS []byte
	if tabela, err := (impressao.FonteWindows{}).TabelaSMBIOS(); err == nil {
		tabelaSMBIOS = tabela
		// The system UUID is thrown away: it is not part of the inventory.
		_, serie := impressao.LerSMBIOS(tabela)
		inv.Maquina.NumeroSerie = inventario.Texto(serie, 120)
		if inv.Maquina.TipoEquipamento = inventario.TipoDeChassi(tabela); inv.Maquina.TipoEquipamento == nil {
			falha("chassi_nao_lido")
		}
	} else {
		falha("serie_nao_lida")
	}

	// System: name, version, build, architecture.
	produto := lerTexto(chaveVersaoWin, "ProductName")
	build, _ := strconv.Atoi(lerTexto(chaveVersaoWin, "CurrentBuildNumber"))
	inv.Sistema.Nome = inventario.NomeDoWindows(produto, build)
	versao := lerTexto(chaveVersaoWin, "DisplayVersion")
	if versao == "" {
		versao = lerTexto(chaveVersaoWin, "ReleaseId")
	}
	inv.Sistema.Versao = inventario.Texto(versao, 60)
	if build > 0 {
		b := strconv.Itoa(build)
		if ubr, ok := lerNumero(chaveVersaoWin, "UBR"); ok {
			b += "." + strconv.FormatUint(ubr, 10)
		}
		inv.Sistema.Build = &b
	} else {
		falha("build_nao_lido")
	}
	inv.Sistema.Arquitetura = arquitetura()
	if seg, ok := lerNumero(chaveVersaoWin, "InstallDate"); ok && seg > 0 && seg < 1<<32 {
		dia := time.Unix(int64(seg), 0).UTC().Format("2006-01-02")
		inv.Sistema.InstaladoEm = &dia
	}
	if produto == "" {
		falha("nome_do_sistema_nao_lido")
	}

	// Hardware: processor, installed memory, disks.
	inv.Hardware.Processador.Modelo = inventario.Texto(lerTexto(chaveCPU, "ProcessorNameString"), 160)
	if inv.Hardware.Processador.Modelo == nil {
		falha("processador_nao_lido")
	}
	inv.Hardware.Processador.Nucleos = nucleosFisicos()
	if inv.Hardware.Processador.Nucleos == nil {
		falha("nucleos_nao_lidos")
	}
	inv.Hardware.Memoria = memoriaInstalada()
	if inv.Hardware.Memoria == nil {
		falha("memoria_nao_lida")
	}
	inv.Hardware.Discos = discos(falha)
	inv.Hardware.Threads = processadoresLogicos()
	if mhz, ok := lerNumero(chaveCPU, "~MHz"); ok && mhz > 0 && mhz < 20000 {
		v := int(mhz)
		inv.Hardware.FrequenciaMhz = &v
	}
	inv.Hardware.MemoriaModulos = inventario.ModulosDeMemoria(tabelaSMBIOS)
	// The slots and the socket come from the same SMBIOS table (agent 0.24.0): nothing more is read from the machine.
	inv.Hardware.MemoriaArranjo = inventario.ArranjoDeMemoria(tabelaSMBIOS)
	inv.Hardware.ProcessadorSocket = inventario.SocketDoProcessador(tabelaSMBIOS)
	inv.Hardware.GPUs = placasDeVideo(falha)
	inv.Hardware.Monitores = monitores(falha)
	inv.Hardware.PlacaMae.Fabricante = inventario.Texto(lerTexto(chaveBIOS, "BaseBoardManufacturer"), 120)
	inv.Hardware.PlacaMae.Modelo = inventario.Texto(lerTexto(chaveBIOS, "BaseBoardProduct"), 120)
	inv.Hardware.BIOS.Fabricante = inventario.Texto(lerTexto(chaveBIOS, "BIOSVendor"), 120)
	inv.Hardware.BIOS.Versao = inventario.Texto(lerTexto(chaveBIOS, "BIOSVersion"), 120)
	inv.Hardware.BIOS.Data = inventario.Texto(lerTexto(chaveBIOS, "BIOSReleaseDate"), 30)

	// Network: the MAC of the main interface and the IPv4 of the active adapters.
	inv.Rede.MacPrincipal, inv.Rede.IPv4, inv.Rede.Conexao = rede(falha)

	// Software (the uninstall keys of the system), services (name and state) and the session user.
	inv.Software = programas(falha)
	inv.Servicos = servicos(falha)

	// Antivirus: the state from the Security Center and the products recognised by name (programs and the Defender service).
	saude, lido := saudeDoAntivirus()
	inv.Sistema.Antivirus.Estado = inventario.EstadoDoCentroDeSeguranca(saude, lido)
	if !lido {
		falha("antivirus_nao_lido")
	}
	inv.Sistema.Antivirus.Produtos = inventario.DetectarAntivirus(inv.Software, inv.Servicos)

	inv.AnyDesk.ID = w.anydesk()

	// Health: the half this account may read (the executor adds the rest; see nucleo).
	inv.Saude = saudeDoColetor(falha)

	inv.Normalizar()
	return inv, problemas
}

// Verificar is the cheap look (current user, AnyDesk ID, IPv4 addresses) taken every 5 minutes.
func (w *Windows) Verificar() inventario.Verificacao {
	_, ips, _ := rede(func(string) {})
	v := inventario.Verificacao{AnyDesk: w.anydesk(), IPv4: ips}
	// Same cleaning as the full inventory, so that the two compare equal when nothing changed.
	var parcial inventario.Inventario
	parcial.AnyDesk.ID = v.AnyDesk
	parcial.Rede.IPv4 = v.IPv4
	parcial.Normalizar()
	return parcial.DaVerificacao()
}

// ---------- the registry: one value at a time ----------

func lerTexto(caminho, nome string) string {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, caminho, registry.QUERY_VALUE)
	if err != nil {
		return ""
	}
	defer k.Close()
	v, _, err := k.GetStringValue(nome)
	if err != nil {
		return ""
	}
	return v
}

func lerNumero(caminho, nome string) (uint64, bool) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, caminho, registry.QUERY_VALUE)
	if err != nil {
		return 0, false
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue(nome)
	if err != nil {
		return 0, false
	}
	return v, true
}
