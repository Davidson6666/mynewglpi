//go:build windows

package servico

import (
	"context"
	"errors"
	"os"
	"strings"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/acoes"
	"cybertec/agente/internal/inventario"
)

// Uninstalling a program (David, 2026-11-05: "desistalar um programa ou seja oq for"; the non-MSI case approved the same day, only by
// the silent uninstall the program declares for itself). The server sends ONLY the display name. The executor looks that name up in
// the same keys the inventory was read from, builds a plan from what the MACHINE says (acoes.PlanoDeDesinstalacao) and runs it:
//   - an MSI program: msiexec.exe /x {product code} /qn /norestart, from System32;
//   - another program: its own QuietUninstallString, only if it is a plain .exe in a program folder on a fixed disk;
//   - otherwise the action is refused ("este programa não tem desinstalação sem tela"). The form with a window is never used.
// Nothing from the server becomes a command; an uninstaller that does not end in 10 minutes is killed.

var chavesDeDesinstalacao = []string{
	`SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`,
	`SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall`,
}

// DesinstalarPrograma uninstalls the program of this display name.
func (sistemaDoExecutor) DesinstalarPrograma(nome string) error {
	nome, err := acoes.ValidarAlvo(acoes.ProgramaDesinstalar, nome)
	if err != nil {
		return err
	}
	achados := desinstaladoresDe(nome)
	if len(achados) == 0 {
		return acoes.ErrProgramaNaoEncontrado
	}
	plano, err := planoUnico(achados)
	if err != nil {
		return err
	}
	ctx, cancelar := context.WithTimeout(context.Background(), acoes.PrazoDoLimiteDaDesinstalacao)
	defer cancelar()
	switch plano.Tipo {
	case acoes.PlanoMSI:
		saida, err := executarMsiexecDesinstalar(ctx, plano.Produto)
		return resultadoDaDesinstalacao(saida, err)
	case acoes.PlanoSilencioso:
		if err := programaNumDiscoFixo(plano.Programa); err != nil {
			return acoes.ErrSemDesinstalacaoSilenciosa
		}
		saida, err := rodarDesinstalador(ctx, plano.Programa, plano.Argumentos)
		return resultadoDaDesinstalacao(saida, err)
	}
	return acoes.ErrSemDesinstalacaoSilenciosa
}

// planoUnico turns what was found into ONE plan. Two entries that lead to different plans are refused (the technician cannot tell
// which one was meant); two entries that lead to the same plan (the 64-bit and the 32-bit view) are one.
func planoUnico(achados []acoes.Desinstalador) (acoes.Plano, error) {
	var unico acoes.Plano
	for i, d := range achados {
		p := acoes.PlanoDeDesinstalacao(d)
		if i == 0 {
			unico = p
			continue
		}
		if p.Tipo != unico.Tipo || p.Produto != unico.Produto || p.Programa != unico.Programa ||
			strings.Join(p.Argumentos, "\x00") != strings.Join(unico.Argumentos, "\x00") {
			return acoes.Plano{}, acoes.ErrProgramaAmbiguo
		}
	}
	if unico.Tipo == acoes.PlanoNenhum {
		return acoes.Plano{}, acoes.ErrSemDesinstalacaoSilenciosa
	}
	return unico, nil
}

// resultadoDaDesinstalacao reads the exit code of an uninstaller: 0 done, 3010 and 1641 done but a restart is pending, 1605 the product
// is not installed, anything else did not work.
func resultadoDaDesinstalacao(saida int, err error) error {
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return acoes.ErrDesinstalacaoSemResposta
		}
		return err
	}
	switch saida {
	case 0:
		return nil
	case 3010, 1641:
		return acoes.ErrReinicioPendente
	case 1605:
		return acoes.ErrProgramaNaoEncontrado
	}
	return errors.New("o desinstalador terminou com erro")
}

// programaNumDiscoFixo checks that the uninstaller is an existing regular file on a fixed disk (never a network share or a removable
// drive), looked at without following a link.
func programaNumDiscoFixo(caminho string) error {
	if len(caminho) < 3 || caminho[1] != ':' {
		return errors.New("caminho sem letra de unidade")
	}
	raiz, err := windows.UTF16PtrFromString(caminho[:3])
	if err != nil {
		return err
	}
	if windows.GetDriveType(raiz) != windows.DRIVE_FIXED {
		return errors.New("o programa não está num disco fixo")
	}
	info, err := os.Lstat(caminho)
	if err != nil || !info.Mode().IsRegular() {
		return errors.New("o programa não é um arquivo comum")
	}
	return nil
}

// desinstaladoresDe lists the registry entries whose display name is this one (machine-wide installs, 64-bit and 32-bit views).
func desinstaladoresDe(nome string) []acoes.Desinstalador {
	var achados []acoes.Desinstalador
	for _, caminho := range chavesDeDesinstalacao {
		pai, err := registry.OpenKey(registry.LOCAL_MACHINE, caminho, registry.ENUMERATE_SUB_KEYS)
		if err != nil {
			continue
		}
		nomes, err := pai.ReadSubKeyNames(-1)
		pai.Close()
		if err != nil {
			continue
		}
		for _, chave := range nomes {
			k, err := registry.OpenKey(registry.LOCAL_MACHINE, caminho+`\`+chave, registry.QUERY_VALUE)
			if err != nil {
				continue
			}
			d, ok := lerDesinstalador(k, chave, nome)
			k.Close()
			if ok {
				achados = append(achados, d)
			}
		}
	}
	return achados
}

func lerDesinstalador(k registry.Key, chave, nome string) (acoes.Desinstalador, bool) {
	exibido, _, err := k.GetStringValue("DisplayName")
	if err != nil {
		return acoes.Desinstalador{}, false
	}
	// The same cleaning the inventory applied to the name it reported.
	if limpo := inventario.Texto(exibido, 255); limpo == nil || !strings.EqualFold(*limpo, nome) {
		return acoes.Desinstalador{}, false
	}
	// A system component or an update of another program is not listed by the inventory, so it is not a target.
	if v, _, err := k.GetIntegerValue("SystemComponent"); err == nil && v == 1 {
		return acoes.Desinstalador{}, false
	}
	if _, _, err := k.GetStringValue("ParentKeyName"); err == nil {
		return acoes.Desinstalador{}, false
	}
	d := acoes.Desinstalador{Chave: chave}
	d.UninstallString = valorExpandido(k, "UninstallString")
	d.QuietUninstallString = valorExpandido(k, "QuietUninstallString")
	if v, _, err := k.GetIntegerValue("WindowsInstaller"); err == nil && v == 1 {
		d.MSI = true
	}
	return d, true
}

// valorExpandido reads a text value of the key, with its environment references expanded by Windows (a REG_EXPAND_SZ).
func valorExpandido(k registry.Key, nome string) string {
	v, _, err := k.GetStringValue(nome)
	if err != nil {
		return ""
	}
	if exp, err := registry.ExpandString(v); err == nil {
		return exp
	}
	return v
}
