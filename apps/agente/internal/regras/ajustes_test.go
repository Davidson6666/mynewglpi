package regras

// The Windows tweaks (David, 2026-11-19; docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md). The executor file of the tweaks
// writes HKLM values under a fixed list of roots, changes the start type of a service and calls the Windows power function (a pointer to
// one byte, hence "unsafe"). It is added to the allow lists of regras_test.go by this name; the locks of what it may do are in this file.
const arquivoDosAjustes = "internal/servico/ajustes_windows.go"
