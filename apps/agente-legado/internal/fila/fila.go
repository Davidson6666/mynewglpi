// Package fila is the agent's offline queue (D6 of docs/etapa-5.md). While the server cannot be
// reached, the inventories that were collected and not delivered are kept on disk, so that a restart
// or a power cut loses nothing. Heartbeats never enter the queue (an old heartbeat is worth nothing).
//
// What is kept: at most 20 items, 2 MB of inventory data and 7 days (counted from the collection
// time). Past any limit the OLDEST item goes first: the agent never stops collecting, never grows
// without end and never fills the customer's disk. The 7 days are one less than the 8 days the
// server accepts for a late delivery, so the oldest item still arrives before it expires.
//
// How it is kept: one file, AES-256-GCM, with a random key that is itself kept in a second file
// protected by the account of the service (DPAPI on Windows, through segredo.Cofre). The machine
// token is NOT here (it has its own file) and an item has no field for it. A file that cannot be
// opened (corrupt, tampered with, key lost or from another account) is deleted and the queue starts
// empty: the agent reports only a code and never enters a failure loop.
//
// The queue is used by one goroutine at a time (the agent's loop); it takes no locks.
package fila

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"cybertec/agente-legado/internal/arquivo"
	"cybertec/agente-legado/internal/segredo"
)

const (
	// MaxItens, MaxBytes and MaxIdade are the limits of D6.
	MaxItens = 20
	MaxBytes = 2 << 20
	MaxIdade = 7 * 24 * time.Hour

	tamanhoChave = 32
)

// Format markers (also the additional authenticated data of the encryption, so a file cannot be
// passed off as the other kind).
var (
	cabecalhoFila  = []byte("CBAQ1\n")
	cabecalhoChave = []byte("CBAK1\n")
)

// Codes of the problems found when opening the queue. They are the only thing that goes to the log.
const (
	ProblemaChaveIlegivel = "fila_chave_ilegivel"
	ProblemaFilaIlegivel  = "fila_ilegivel"
)

// Item is one inventory that was collected and not delivered. It keeps the SAME key of delivery
// through all the tries, so that a repeated delivery never makes a second record in the server.
type Item struct {
	Chave      string          `json:"chave"`
	ColetadoEm time.Time       `json:"coletadoEm"`
	Hash       string          `json:"hash"`
	Dados      json.RawMessage `json:"dados"`
}

// valido says whether the item can be stored and sent: it has its key of delivery and real data.
func (it Item) valido() bool {
	return it.Chave != "" && len(it.Dados) > 0 && string(it.Dados) != "null"
}

// Fila is the queue, oldest item first.
type Fila struct {
	caminho      string
	caminhoChave string
	cofre        segredo.Cofre
	agora        func() time.Time
	chave        []byte
	itens        []Item
}

// Abrir loads the queue (or starts an empty one). `problema` is "" when everything was fine, or the
// code of what had to be thrown away. It only fails when the disk itself cannot be written.
func Abrir(caminho, caminhoChave string, cofre segredo.Cofre, agora func() time.Time) (f *Fila, problema string, err error) {
	if agora == nil {
		agora = time.Now
	}
	f = &Fila{caminho: caminho, caminhoChave: caminhoChave, cofre: cofre, agora: agora}

	chave, problema := f.lerChave()
	if chave == nil {
		// No key (first use) or a key that cannot be opened: whatever was queued under another key is
		// unreadable by definition, so it goes away with it.
		_ = os.Remove(f.caminho)
		chave = make([]byte, tamanhoChave)
		if _, err := rand.Read(chave); err != nil {
			return nil, problema, fmt.Errorf("sem aleatoriedade: %w", err)
		}
		protegida, err := cofre.Proteger(chave)
		if err != nil {
			return nil, problema, fmt.Errorf("não foi possível proteger a chave da fila: %w", err)
		}
		if err := arquivo.EscreverAtomico(f.caminhoChave, append(append([]byte{}, cabecalhoChave...), protegida...)); err != nil {
			return nil, problema, err
		}
	}
	f.chave = chave

	itens, lido := f.lerItens()
	if !lido {
		_ = os.Remove(f.caminho)
		if problema == "" {
			problema = ProblemaFilaIlegivel
		}
	}
	f.itens = itens
	if f.expirar() > 0 {
		if err := f.gravar(); err != nil {
			return nil, problema, err
		}
	}
	return f, problema, nil
}

// lerChave returns the key, or nil with a code when there is none / it cannot be opened.
func (f *Fila) lerChave() ([]byte, string) {
	dados, err := os.ReadFile(f.caminhoChave)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ""
	}
	if err != nil || len(dados) <= len(cabecalhoChave) || string(dados[:len(cabecalhoChave)]) != string(cabecalhoChave) {
		return nil, ProblemaChaveIlegivel
	}
	claro, err := f.cofre.Revelar(dados[len(cabecalhoChave):])
	if err != nil || len(claro) != tamanhoChave {
		return nil, ProblemaChaveIlegivel
	}
	return claro, ""
}

// lerItens decrypts the queue file. A missing file is an empty queue (ok = true).
func (f *Fila) lerItens() (itens []Item, ok bool) {
	dados, err := os.ReadFile(f.caminho)
	if errors.Is(err, os.ErrNotExist) {
		return nil, true
	}
	aead, err := f.aead()
	if err != nil || len(dados) < len(cabecalhoFila)+aead.NonceSize()+aead.Overhead() ||
		string(dados[:len(cabecalhoFila)]) != string(cabecalhoFila) {
		return nil, false
	}
	corpo := dados[len(cabecalhoFila):]
	claro, err := aead.Open(nil, corpo[:aead.NonceSize()], corpo[aead.NonceSize():], cabecalhoFila)
	if err != nil {
		return nil, false
	}
	if err := json.Unmarshal(claro, &itens); err != nil {
		return nil, false
	}
	for _, it := range itens {
		if !it.valido() {
			return nil, false
		}
	}
	return itens, true
}

func (f *Fila) aead() (cipher.AEAD, error) {
	bloco, err := aes.NewCipher(f.chave)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(bloco)
}

// EmMemoria is a queue that never touches the disk: the fallback when the disk queue cannot be opened,
// so that the agent still keeps what it collected until the next cycle (a restart loses it).
func EmMemoria(agora func() time.Time) *Fila {
	if agora == nil {
		agora = time.Now
	}
	return &Fila{agora: agora}
}

// gravar writes the whole queue, encrypted, atomically (it is small: at most 2 MB).
func (f *Fila) gravar() error {
	if f.caminho == "" {
		return nil // memory only
	}
	if len(f.itens) == 0 {
		err := os.Remove(f.caminho)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	claro, err := json.Marshal(f.itens)
	if err != nil {
		return err
	}
	aead, err := f.aead()
	if err != nil {
		return err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return fmt.Errorf("sem aleatoriedade: %w", err)
	}
	conteudo := append(append([]byte{}, cabecalhoFila...), nonce...)
	conteudo = aead.Seal(conteudo, nonce, claro, cabecalhoFila)
	return arquivo.EscreverAtomico(f.caminho, conteudo)
}

// expirar drops the items older than 7 days (from the collection time) and returns how many went.
func (f *Fila) expirar() int {
	limite := f.agora().Add(-MaxIdade)
	mantidos := f.itens[:0:0]
	for _, it := range f.itens {
		if !it.ColetadoEm.Before(limite) {
			mantidos = append(mantidos, it)
		}
	}
	n := len(f.itens) - len(mantidos)
	f.itens = mantidos
	return n
}

func (f *Fila) bytes() int {
	total := 0
	for _, it := range f.itens {
		total += len(it.Dados)
	}
	return total
}

// Enfileirar adds an item at the end and applies the limits, dropping the OLDEST items first. It
// returns how many items were dropped (by age or by size/count). The item that was just added is
// kept unless it alone is bigger than the whole limit.
func (f *Fila) Enfileirar(it Item) (descartados int, err error) {
	if !it.valido() {
		return 0, errors.New("item da fila sem chave ou sem dados")
	}
	descartados = f.expirar()
	f.itens = append(f.itens, it)
	for len(f.itens) > MaxItens || (f.bytes() > MaxBytes && len(f.itens) > 0) {
		f.itens = f.itens[1:]
		descartados++
	}
	if err := f.gravar(); err != nil {
		return descartados, err
	}
	return descartados, nil
}

// Primeiro is the oldest item that is still valid, or false when the queue is empty. It does not
// remove it: the item leaves only after the server accepted it (Remover).
func (f *Fila) Primeiro() (Item, bool) {
	if f.expirar() > 0 {
		_ = f.gravar()
	}
	if len(f.itens) == 0 {
		return Item{}, false
	}
	return f.itens[0], true
}

// Ultimo is the newest item, or false when the queue is empty (the cycle compares the machine with it
// to know whether something changed since the last thing that was collected).
func (f *Fila) Ultimo() (Item, bool) {
	if len(f.itens) == 0 {
		return Item{}, false
	}
	return f.itens[len(f.itens)-1], true
}

// Esvaziar drops every item (the server no longer knows this agent: nothing in the queue can be
// delivered). The key stays.
func (f *Fila) Esvaziar() error {
	f.itens = nil
	return f.gravar()
}

// Remover drops the oldest item (it was delivered, or the server refused it for good).
func (f *Fila) Remover() error {
	if len(f.itens) == 0 {
		return nil
	}
	f.itens = f.itens[1:]
	return f.gravar()
}

// Tamanho is how many items are waiting.
func (f *Fila) Tamanho() int { return len(f.itens) }

// Apagar deletes the queue and its key from the disk (uninstall) and empties it in memory.
func (f *Fila) Apagar() error {
	f.itens = nil
	var falha error
	if f.caminho == "" {
		return nil
	}
	for _, c := range []string{f.caminho, f.caminhoChave} {
		if err := os.Remove(c); err != nil && !errors.Is(err, os.ErrNotExist) {
			falha = err
		}
	}
	return falha
}
