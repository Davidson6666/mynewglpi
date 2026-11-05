package acoes

// LerSaude is the daily health reading (David, 2026-11-05): the agent starts the executor with it by itself, once a day, so that
// the privileged half of the machine health (disks, battery, event log, BitLocker) reaches the inventory. It is NOT in Catalogo:
// the server can never ask for it, and Validar and DeArgumentos refuse it. It only reads.
const LerSaude = "ler_saude"

// ArgumentosLerSaude is the start arguments of the health reading: the id (a local UUID), the code and a zero warning time.
func ArgumentosLerSaude(id string) []string { return []string{id, LerSaude, "0"} }

// EhLerSaude says whether the start arguments are exactly a health reading, and returns its id.
func EhLerSaude(args []string) (string, bool) {
	if len(args) != 3 || args[1] != LerSaude || args[2] != "0" || !IDValido(args[0]) {
		return "", false
	}
	return args[0], true
}
