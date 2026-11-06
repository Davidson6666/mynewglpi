//go:build windows

package papel

import (
	"errors"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"cybertec/agente/internal/acoes"
)

var (
	user32                = windows.NewLazySystemDLL("user32.dll")
	procSystemParametersW = user32.NewProc("SystemParametersInfoW")
)

const (
	spiSetDeskWallpaper = 0x0014
	spifUpdateIniFile   = 0x0001
	spifSendChange      = 0x0002
)

// Aplicar puts the picture as the wallpaper of the user who runs it: first the two values of the style in the registry of THIS user, then
// the call of Windows, which reads them and tells every window about the change. The file was already checked by Validar.
func Aplicar(arquivo, estilo string) error {
	style, tile, ok := acoes.ValoresDoEstilo(estilo)
	if !ok {
		return ErrArquivoInvalido
	}
	chave, err := registry.OpenKey(registry.CURRENT_USER, `Control Panel\Desktop`, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer chave.Close()
	if err := chave.SetStringValue("WallpaperStyle", style); err != nil {
		return err
	}
	if err := chave.SetStringValue("TileWallpaper", tile); err != nil {
		return err
	}
	caminho, err := windows.UTF16PtrFromString(arquivo)
	if err != nil {
		return err
	}
	if procSystemParametersW.Find() != nil {
		return errors.New("SystemParametersInfoW não encontrada")
	}
	r, _, erro := procSystemParametersW.Call(spiSetDeskWallpaper, 0, uintptr(unsafe.Pointer(caminho)), spifUpdateIniFile|spifSendChange)
	if r == 0 {
		return erro
	}
	return nil
}
