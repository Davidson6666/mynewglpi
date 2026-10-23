package inventario

import (
	"bufio"
	"io"
	"regexp"
	"strconv"
	"strings"
)

// ---------- AnyDesk (D5, fallback only) ----------

const chaveAnyDesk = "ad.anynet.id"

// limiteConfAnyDesk bounds what is read from system.conf: a file that is not what we expect is not
// read to the end.
const limiteConfAnyDesk = 1 << 20

var soDigitos = regexp.MustCompile(`^[0-9]+$`)

// AnyDeskValido: 8 to 12 digits and nothing else. Anything different is "not found".
func AnyDeskValido(id string) bool {
	return len(id) >= minDigitosAnydes && len(id) <= maxDigitosAnydes && soDigitos.MatchString(id)
}

// AnyDeskDeConf reads the stream of AnyDesk's system.conf line by line, keeps ONLY the value of the
// key ad.anynet.id and throws every other line away at once (no other key is looked at, kept or
// logged). It returns nil if the key is missing or the value is not 8 to 12 digits: it never guesses.
func AnyDeskDeConf(r io.Reader) *string {
	sc := bufio.NewScanner(io.LimitReader(r, limiteConfAnyDesk))
	sc.Buffer(make([]byte, 0, 4096), 4096)
	for sc.Scan() {
		linha := sc.Text()
		chave, valor, ok := strings.Cut(linha, "=")
		if !ok || strings.TrimSpace(chave) != chaveAnyDesk {
			continue
		}
		id := strings.TrimSpace(valor)
		if AnyDeskValido(id) {
			return &id
		}
		return nil
	}
	return nil
}

// ---------- Windows name ----------

// NomeDoWindows fixes the product name that Windows 11 still carries from Windows 10 in the registry
// ("Windows 10 Pro" on build 22000 or newer).
func NomeDoWindows(produto string, build int) string {
	produto = strings.TrimSpace(produto)
	if produto == "" {
		return "Windows"
	}
	if build >= 22000 && strings.HasPrefix(produto, "Windows 10") {
		return "Windows 11" + strings.TrimPrefix(produto, "Windows 10")
	}
	return produto
}

// ---------- MAC and IPv4 ----------

var reMAC = regexp.MustCompile(`^[0-9A-F]{2}(:[0-9A-F]{2}){5}$`)

// MACValido: AA:BB:CC:DD:EE:FF in capitals.
func MACValido(s string) bool { return reMAC.MatchString(s) }

// MACDe formats 6 bytes as AA:BB:CC:DD:EE:FF. An address that is all zeros or has a different size is nil.
func MACDe(b []byte) *string {
	if len(b) != 6 {
		return nil
	}
	zero := true
	partes := make([]string, 6)
	for i, x := range b {
		if x != 0 {
			zero = false
		}
		partes[i] = strings.ToUpper(strconv.FormatInt(int64(x)+0x100, 16)[1:])
	}
	if zero {
		return nil
	}
	s := strings.Join(partes, ":")
	return &s
}

// IPv4De formats 4 bytes as a.b.c.d.
func IPv4De(b []byte) string {
	if len(b) != 4 {
		return ""
	}
	return strconv.Itoa(int(b[0])) + "." + strconv.Itoa(int(b[1])) + "." + strconv.Itoa(int(b[2])) + "." + strconv.Itoa(int(b[3]))
}

// IPv4Valido accepts a dotted IPv4. It is the same shape the server accepts.
func IPv4Valido(s string) bool {
	p := strings.Split(s, ".")
	if len(p) != 4 {
		return false
	}
	for _, x := range p {
		if x == "" || len(x) > 3 || !soDigitos.MatchString(x) {
			return false
		}
		n, _ := strconv.Atoi(x)
		if n > 255 {
			return false
		}
	}
	return true
}

// IPv4Interno says whether an address is worth reporting as the machine's internal address: not the
// "any" address, not loopback (127.x) and not the self-assigned range (169.254.x.x) that appears when
// an adapter got no address.
func IPv4Interno(s string) bool {
	if !IPv4Valido(s) || s == "0.0.0.0" {
		return false
	}
	return !strings.HasPrefix(s, "127.") && !strings.HasPrefix(s, "169.254.")
}

// ---------- Serial numbers ----------

// SerieValida rejects what makers put where a serial number should be: placeholders and a string that
// is the same character repeated. Reporting them would create false "different serial" alerts.
func SerieValida(s string) bool {
	t := strings.ToLower(strings.TrimSpace(s))
	if t == "" {
		return false
	}
	for _, ruim := range []string{
		"to be filled by o.e.m.", "to be filled by oem", "default string", "system serial number", "none",
		"n/a", "na", "not specified", "not applicable", "unknown", "serial number", "chassis serial number",
		"0", "123456789", "xxxxxxxx", "0123456789",
	} {
		if t == ruim {
			return false
		}
	}
	igual := true
	for i := 1; i < len(t); i++ {
		if t[i] != t[0] {
			igual = false
			break
		}
	}
	return !(igual && len(t) > 1)
}
