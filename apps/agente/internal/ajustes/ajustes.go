// Package ajustes holds the Windows tweaks (docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md): a FIXED catalog, each tweak a
// typed list of operations, and the engine that applies, undoes and reads them. The server only ever sends the id of a tweak; everything
// a tweak does is written here. This package is pure: the system work comes through the interfaces below (implemented by the executor on
// Windows, internal/servico/ajustes_windows.go, and by fakes in the tests). It never touches the network and never starts a program.
package ajustes

import "errors"

// Estado is what a tweak looks like on the machine.
type Estado string

const (
	EstadoAplicado     Estado = "aplicado"
	EstadoNaoAplicado  Estado = "nao_aplicado"
	EstadoParcial      Estado = "parcial"
	EstadoDesconhecido Estado = "desconhecido"
)

// Inicio is the start type of a Windows service.
type Inicio string

const (
	InicioDesabilitado Inicio = "desabilitado"
	InicioManual       Inicio = "manual"
	InicioAutomatico   Inicio = "automatico"
	// InicioAutomaticoAtrasado is "automatic (delayed start)", the default of services like Windows Search.
	InicioAutomaticoAtrasado Inicio = "automatico_atrasado"
)

// iniciaSozinho says whether a service of this start type should be running.
func (i Inicio) iniciaSozinho() bool { return i == InicioAutomatico || i == InicioAutomaticoAtrasado }

// TipoOp is the kind of an operation. Only these exist: nothing a tweak does can be anything else.
type TipoOp int

const (
	// OpRegistro writes (or removes) one value under HKLM.
	OpRegistro TipoOp = iota + 1
	// OpServico sets the start type of one service (and stops it when the type is disabled).
	OpServico
	// OpHibernacao turns hibernation on or off.
	OpHibernacao
	// OpRegistroUsuario writes (or removes) one value in the registry of EACH user profile that is loaded (people with a session open;
	// "HKCU" of each of them). The previous value is kept per profile. Phase 2 (2026-11-21).
	OpRegistroUsuario
)

// TipoValor is the type of a registry value.
type TipoValor int

const (
	ValorDWord TipoValor = iota + 1
	ValorTexto
)

// Valor is a registry value with its type.
type Valor struct {
	Tipo  TipoValor
	DWord uint32
	Texto string
}

// Operacao is one step of a tweak.
type Operacao struct {
	Tipo TipoOp
	// Chave is the key under HKLM (OpRegistro). Nome is the value name (OpRegistro) or the service name (OpServico).
	Chave, Nome string
	// Aplicar is what OpRegistro writes. The default of Windows (used to undo when no previous value was kept) is "the value does not
	// exist" (PadraoRemover) or Padrao.
	Aplicar       Valor
	PadraoRemover bool
	Padrao        Valor
	// InicioAplicar and InicioPadrao are the start types of OpServico.
	InicioAplicar, InicioPadrao Inicio
	// Hibernar is the state OpHibernacao sets (false = off); the default of Windows is the opposite.
	Hibernar bool
}

// Ajuste is one tweak of the catalog.
type Ajuste struct {
	ID       string
	Reinicia bool
	// Operacoes run in order; they are undone in reverse order.
	Operacoes []Operacao
}

// AnteriorValor is what one user profile had in a registry value before an OpRegistroUsuario was applied.
type AnteriorValor struct {
	Existia bool
	Valor   Valor
}

// Anterior is what a machine had before an operation was applied, kept to undo it exactly.
type Anterior struct {
	// Perfis is only for OpRegistroUsuario: what each profile (by its SID) had. A profile that is not here was not touched by the tweak.
	Perfis map[string]AnteriorValor
	// Existia: the registry value or the service existed. A service that did not exist is "not applicable" and is skipped.
	Existia    bool
	Valor      Valor
	Inicio     Inicio
	Hibernacao bool
}

// Registro is the HKLM registry.
type Registro interface {
	Ler(chave, nome string) (Valor, bool, error)
	Gravar(chave, nome string, v Valor) error
	// Remover removes a value; a value that does not exist is not an error.
	Remover(chave, nome string) error
}

// Perfis is the registry of the user profiles that are loaded. The profile is named by its SID; the implementation checks the key against
// the allowed list and never writes in a profile that is not loaded.
type Perfis interface {
	// Carregados lists the SIDs of the profiles whose registry is loaded (people with a session open).
	Carregados() ([]string, error)
	Ler(perfil, chave, nome string) (Valor, bool, error)
	Gravar(perfil, chave, nome string, v Valor) error
	// Remover removes a value; a value that does not exist is not an error.
	Remover(perfil, chave, nome string) error
}

// Servicos is the service manager.
type Servicos interface {
	Inicio(nome string) (Inicio, bool, error)
	DefinirInicio(nome string, i Inicio) error
	// Parar stops a service; a service that is already stopped is not an error.
	Parar(nome string) error
	// Iniciar starts a service; a service that is already running is not an error.
	Iniciar(nome string) error
}

// Energia is hibernation.
type Energia interface {
	Hibernacao() (bool, error)
	DefinirHibernacao(ligada bool) error
}

// Armazem keeps the previous values, by tweak id, one entry per operation.
type Armazem interface {
	Carregar() (map[string][]Anterior, error)
	Salvar(map[string][]Anterior) error
}

var (
	// ErrForaDoCatalogo: the id is not a tweak of the catalog. Nothing is read or written.
	ErrForaDoCatalogo = errors.New("ajuste fora do catálogo")
	// ErrNaoSeAplica: nothing of the tweak exists on this machine (for example a service of another edition of Windows).
	ErrNaoSeAplica = errors.New("o ajuste não se aplica a esta máquina")
	// ErrProtegido: the tweak would touch a protected service. Nothing is changed.
	ErrProtegido = errors.New("o ajuste mexe num serviço protegido")
)
