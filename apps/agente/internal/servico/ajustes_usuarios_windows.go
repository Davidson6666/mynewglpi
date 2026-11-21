//go:build windows

package servico

import (
	"errors"
	"regexp"

	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/ajustes"
)

// The tweaks of the user profiles (David, 2026-11-19 design "alcance usuario"; built 2026-11-21). The executor runs as LocalSystem, so
// "HKCU" is not its own: each person's settings are in HKEY_USERS\<SID>. This file reads and writes values there, ONLY:
//   - in profiles that are already loaded (people with a session open); it never loads or unloads a hive, never creates the key of a
//     profile and never asks Windows for sessions or for user names (it lists the names of the subkeys of HKEY_USERS, which are SIDs);
//   - under the keys of ajustes.ChavesDoUsuario (checked on every read, write and removal);
//   - DWORD and text values, the same types as the machine tweaks.
// Locked by internal/regras/ajustes_test.go.

var reSID = regexp.MustCompile(`^S-1-(5-21|12-1)(-[0-9]+)+$`)

var errPerfilInvalido = errors.New("perfil de usuário inválido ou chave fora da lista dos ajustes")
var errPerfilNaoCarregado = errors.New("o perfil de usuário não está carregado")

// perfisWindows is the registry of the loaded user profiles.
type perfisWindows struct{}

// caminhoDoPerfil is the path under HKEY_USERS of a key of a profile, after checking the SID and the key against the list.
func caminhoDoPerfil(perfil, chave string) (string, error) {
	if !reSID.MatchString(perfil) || !ajustes.ChaveDoUsuarioPermitida(chave) {
		return "", errPerfilInvalido
	}
	return perfil + `\` + chave, nil
}

// perfilCarregado says whether the registry of the profile is loaded (the key HKEY_USERS\<SID> exists).
func perfilCarregado(perfil string) error {
	if !reSID.MatchString(perfil) {
		return errPerfilInvalido
	}
	k, err := registry.OpenKey(registry.USERS, perfil, registry.QUERY_VALUE)
	if errors.Is(err, registry.ErrNotExist) {
		return errPerfilNaoCarregado
	}
	if err != nil {
		return err
	}
	k.Close()
	return nil
}

func (perfisWindows) Carregados() ([]string, error) {
	k, err := registry.OpenKey(registry.USERS, "", registry.ENUMERATE_SUB_KEYS)
	if err != nil {
		return nil, err
	}
	defer k.Close()
	nomes, err := k.ReadSubKeyNames(-1)
	if err != nil {
		return nil, err
	}
	var sids []string
	for _, n := range nomes {
		if reSID.MatchString(n) { // not ".DEFAULT", not "_Classes", not the accounts of the system
			sids = append(sids, n)
		}
	}
	return sids, nil
}

func (perfisWindows) Ler(perfil, chave, nome string) (ajustes.Valor, bool, error) {
	caminho, err := caminhoDoPerfil(perfil, chave)
	if err != nil {
		return ajustes.Valor{}, false, err
	}
	k, err := registry.OpenKey(registry.USERS, caminho, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if errors.Is(err, registry.ErrNotExist) {
		return ajustes.Valor{}, false, nil
	}
	if err != nil {
		return ajustes.Valor{}, false, err
	}
	defer k.Close()
	_, tipo, err := k.GetValue(nome, nil)
	if errors.Is(err, registry.ErrNotExist) {
		return ajustes.Valor{}, false, nil
	}
	if err != nil {
		return ajustes.Valor{}, false, err
	}
	switch tipo {
	case registry.DWORD:
		n, _, err := k.GetIntegerValue(nome)
		return ajustes.Valor{Tipo: ajustes.ValorDWord, DWord: uint32(n)}, true, err
	case registry.SZ:
		s, _, err := k.GetStringValue(nome)
		return ajustes.Valor{Tipo: ajustes.ValorTexto, Texto: s}, true, err
	}
	return ajustes.Valor{}, true, errTipoDeValor
}

func (perfisWindows) Gravar(perfil, chave, nome string, v ajustes.Valor) error {
	caminho, err := caminhoDoPerfil(perfil, chave)
	if err != nil {
		return err
	}
	// Never create the key of a profile that is not loaded (CreateKey would make an empty HKEY_USERS\<SID>).
	if err := perfilCarregado(perfil); err != nil {
		return err
	}
	k, _, err := registry.CreateKey(registry.USERS, caminho, registry.SET_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return err
	}
	defer k.Close()
	switch v.Tipo {
	case ajustes.ValorDWord:
		return k.SetDWordValue(nome, v.DWord)
	case ajustes.ValorTexto:
		return k.SetStringValue(nome, v.Texto)
	}
	return errTipoDeValor
}

func (perfisWindows) Remover(perfil, chave, nome string) error {
	caminho, err := caminhoDoPerfil(perfil, chave)
	if err != nil {
		return err
	}
	k, err := registry.OpenKey(registry.USERS, caminho, registry.SET_VALUE|registry.WOW64_64KEY)
	if errors.Is(err, registry.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer k.Close()
	if err := k.DeleteValue(nome); err != nil && !errors.Is(err, registry.ErrNotExist) {
		return err
	}
	return nil
}
