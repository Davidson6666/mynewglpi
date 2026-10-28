//go:build windows

package servico

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/windows"

	"cybertec/agente/internal/arquivo"
	"cybertec/agente/internal/atalho"
	"cybertec/agente/internal/config"
	"cybertec/agente/internal/estado"
)

// CaminhoDoAtalho is where the shortcut "Abrir chamado Cybertec" lives: the PUBLIC desktop, so that every person who uses the
// machine sees it. Only this one file name is ever written or removed there.
func CaminhoDoAtalho() (string, error) {
	pasta, err := windows.KnownFolderPath(windows.FOLDERID_PublicDesktop, 0)
	if err != nil {
		return "", err
	}
	return filepath.Join(pasta, atalho.NomeDoArquivo), nil
}

// CriarAtalho writes the shortcut (administrator). It needs the id of this machine, which the agent asks the server for once after
// its first good heartbeat and keeps in estado.json: it waits up to `espera` for it. `portal` empty = the one of config.json (or the
// server's address); a `portal` given is validated and kept in config.json for the next time.
func CriarAtalho(portal string, espera time.Duration) (string, error) {
	if !EhAdministrador() {
		return "", errors.New("execute como administrador")
	}
	pasta, err := PastaDados()
	if err != nil {
		return "", err
	}
	caminhos := config.NovosCaminhos(pasta)
	cfg, err := config.Carregar(caminhos.Config)
	if err != nil {
		return "", fmt.Errorf("ler a configuração: %w", err)
	}
	if portal != "" {
		base, err := atalho.ValidarPortal(portal)
		if err != nil {
			return "", err
		}
		if cfg.Portal != base.String() {
			cfg.Portal = base.String()
			if err := config.Salvar(caminhos.Config, cfg); err != nil {
				return "", fmt.Errorf("gravar a configuração: %w", err)
			}
		}
	}
	destino := cfg.Portal
	if destino == "" {
		destino = cfg.Servidor
	}
	var maquina string
	fim := time.Now().Add(espera)
	for {
		e, _ := estado.Carregar(caminhos.Estado)
		if maquina = e.MaquinaID; maquina != "" || !time.Now().Before(fim) {
			break
		}
		time.Sleep(2 * time.Second)
	}
	if maquina == "" {
		return "", errors.New("o agente ainda não soube o código desta máquina: espere uns minutos (o agente precisa falar com o servidor) e rode de novo")
	}
	// The icon goes next to agente.exe (the program folder: everybody reads, only administrators write). Without that folder (a run from
	// somewhere else) the shortcut keeps the default icon instead of pointing to a file that is not there.
	icone := ""
	if programa, err := PastaPrograma(); err == nil {
		if info, err := os.Stat(programa); err == nil && info.IsDir() {
			caminhoIcone := filepath.Join(programa, atalho.NomeDoIcone)
			if err := arquivo.EscreverAtomico(caminhoIcone, atalho.Icone); err == nil {
				icone = caminhoIcone
			}
		}
	}
	conteudo, err := atalho.Conteudo(destino, maquina, icone)
	if err != nil {
		return "", err
	}
	caminho, err := CaminhoDoAtalho()
	if err != nil {
		return "", err
	}
	if err := arquivo.EscreverAtomico(caminho, []byte(conteudo)); err != nil {
		return "", fmt.Errorf("gravar o atalho: %w", err)
	}
	return caminho, nil
}

// RemoverAtalho removes the shortcut when it exists (administrator).
func RemoverAtalho() error {
	if !EhAdministrador() {
		return errors.New("execute como administrador")
	}
	caminho, err := CaminhoDoAtalho()
	if err != nil {
		return err
	}
	if err := os.Remove(caminho); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}
