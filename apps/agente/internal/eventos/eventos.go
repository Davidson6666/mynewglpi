// Package eventos is how the agent tells the system what went wrong on the machine (David, 2026-11-15;
// docs/superpowers/specs/2026-11-15-diagnostico-e-logs-design.md): a FIXED code and the moment, never a text, a path, a user name or
// anything read from the machine. The codes come from what the agent already writes in its own log (the diary): one table maps a diary
// event to a code, so no part of the agent changes to report a problem. The events wait in a small file and go to the server after a
// heartbeat that worked, so a problem that happened while the server could not be reached is still delivered later.
package eventos

import (
	"encoding/json"
	"os"
	"sync"
	"time"

	"cybertec/agente/internal/arquivo"
)

// CodigosDoAgente are the codes the agent may send (the same list as the server's CODIGOS_ENVIADOS_PELO_AGENTE, packages/shared/src/diagnostico.ts;
// a test of the rules keeps the two lists equal).
var CodigosDoAgente = []string{
	"COLETA_WMI_INDISPONIVEL",
	"COLETA_FALHOU",
	"INVENTARIO_RECUSADO",
	"SERVIDOR_INACESSIVEL",
	"CERTIFICADO_DESCONHECIDO",
	"CODIGO_DE_REGISTRO_EXPIRADO",
	"EXECUTOR_NAO_INICIOU",
	"SAUDE_SEM_LEITURA",
	"ATUALIZACAO_FALHOU",
}

const (
	// Maximo is how many events wait; when it is full the oldest are dropped.
	Maximo = 500
	// MaxLote is the most events in one delivery (the server's limit).
	MaxLote = 100
	// JanelaDeDuplicados: the same code is not recorded again for this long (a server down for a day is one event per hour, not one per heartbeat).
	JanelaDeDuplicados = time.Hour
)

// Evento is one thing that happened: the code and when.
type Evento struct {
	Codigo     string    `json:"codigo"`
	OcorridoEm time.Time `json:"ocorridoEm"`
}

// Fila is the file of events that wait to be sent.
type Fila struct {
	mu      sync.Mutex
	caminho string
	agora   func() time.Time
	itens   []Evento
	ultimo  map[string]time.Time
}

// Abrir reads the file (a missing or broken file is an empty queue, never an error: the diary must never be the reason the agent stops).
func Abrir(caminho string, agora func() time.Time) *Fila {
	if agora == nil {
		agora = time.Now
	}
	f := &Fila{caminho: caminho, agora: agora, ultimo: map[string]time.Time{}}
	bruto, err := os.ReadFile(caminho)
	if err != nil || len(bruto) > 1<<20 {
		return f
	}
	var lidos []Evento
	if json.Unmarshal(bruto, &lidos) != nil {
		return f
	}
	for _, e := range lidos {
		if !doAgente(e.Codigo) {
			continue
		}
		f.itens = append(f.itens, e)
		if e.OcorridoEm.After(f.ultimo[e.Codigo]) {
			f.ultimo[e.Codigo] = e.OcorridoEm
		}
	}
	if len(f.itens) > Maximo {
		f.itens = f.itens[len(f.itens)-Maximo:]
	}
	return f
}

func doAgente(codigo string) bool {
	for _, c := range CodigosDoAgente {
		if c == codigo {
			return true
		}
	}
	return false
}

// Registrar records a problem. A code that is not on the list is ignored.
func (f *Fila) Registrar(codigo string) {
	if !doAgente(codigo) {
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	agora := f.agora().UTC()
	if u, ok := f.ultimo[codigo]; ok && agora.Sub(u) < JanelaDeDuplicados {
		return
	}
	f.ultimo[codigo] = agora
	f.itens = append(f.itens, Evento{Codigo: codigo, OcorridoEm: agora})
	if len(f.itens) > Maximo {
		f.itens = f.itens[len(f.itens)-Maximo:]
	}
	f.gravar()
}

// Lote is the next events to send, oldest first, up to MaxLote.
func (f *Fila) Lote() []Evento {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := len(f.itens)
	if n > MaxLote {
		n = MaxLote
	}
	return append([]Evento(nil), f.itens[:n]...)
}

// Todos is everything that waits (tests and the size of the queue).
func (f *Fila) Todos() []Evento {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]Evento(nil), f.itens...)
}

// Confirmar removes the first n events, after the server took them.
func (f *Fila) Confirmar(n int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if n > len(f.itens) {
		n = len(f.itens)
	}
	if n <= 0 {
		return
	}
	f.itens = append([]Evento(nil), f.itens[n:]...)
	f.gravar()
}

func (f *Fila) gravar() {
	bruto, err := json.Marshal(f.itens)
	if err != nil {
		return
	}
	// A failure to write is ignored: the events are lost, the agent goes on.
	_ = arquivo.EscreverAtomico(f.caminho, bruto)
}

// DoDiario is the hook for the diary: every line the agent writes passes here, and the ones that are a problem become a code.
func (f *Fila) DoDiario() func(nome string, pares []string) {
	return func(nome string, pares []string) {
		m := map[string]string{}
		for i := 0; i+1 < len(pares); i += 2 {
			m[pares[i]] = pares[i+1]
		}
		if codigo, ok := Mapear(nome, m); ok {
			f.Registrar(codigo)
		}
	}
}

// Mapear says which code (if any) a diary event is. Only what the team can act on is mapped; a server that answers 5xx is not a problem of
// the machine's network, so it is not reported.
func Mapear(nome string, pares map[string]string) (string, bool) {
	switch nome {
	case "inventario_leitura_falhou", "inventario_nao_montado":
		return "COLETA_FALHOU", true
	case "inventario_recusado":
		return "INVENTARIO_RECUSADO", true
	case "inventario_falhou", "batimento_falhou":
		switch pares["tipo"] {
		case "certificado":
			return "CERTIFICADO_DESCONHECIDO", true
		case "rede", "redirecionamento":
			return "SERVIDOR_INACESSIVEL", true
		}
	case "atualizacao_download_falhou", "atualizacao_recusada":
		return "ATUALIZACAO_FALHOU", true
	case "saude_executor_nao_iniciou", "acao_executor_nao_iniciou":
		return "EXECUTOR_NAO_INICIOU", true
	case "saude_sem_resposta":
		return "SAUDE_SEM_LEITURA", true
	}
	return "", false
}
