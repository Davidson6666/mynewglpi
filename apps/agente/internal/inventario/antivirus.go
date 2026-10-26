package inventario

import (
	"regexp"
	"strings"
)

// The antivirus products the agent recognises BY NAME among the installed programs (and Microsoft Defender by its service). The
// Windows Security Center API gives the state but not the names, and the agent does not use WMI, so the names come from here. A
// product that is not on the list shows as "protegido" or "atencao" with no name: the state is still the real one.
var produtosAntivirus = []struct {
	padrao *regexp.Regexp
	nome   string
}{
	{regexp.MustCompile(`(?i)kaspersky`), "Kaspersky"},
	{regexp.MustCompile(`(?i)\beset\b`), "ESET"},
	{regexp.MustCompile(`(?i)\bavast\b`), "Avast"},
	{regexp.MustCompile(`(?i)\bavg\b`), "AVG"},
	{regexp.MustCompile(`(?i)bitdefender`), "Bitdefender"},
	{regexp.MustCompile(`(?i)\bnorton\b`), "Norton"},
	{regexp.MustCompile(`(?i)mcafee`), "McAfee"},
	{regexp.MustCompile(`(?i)trend micro|officescan|apex one`), "Trend Micro"},
	{regexp.MustCompile(`(?i)\bsophos\b`), "Sophos"},
	{regexp.MustCompile(`(?i)malwarebytes`), "Malwarebytes"},
	{regexp.MustCompile(`(?i)\bavira\b`), "Avira"},
	{regexp.MustCompile(`(?i)panda (security|dome|endpoint|free)|panda adaptive`), "Panda"},
	{regexp.MustCompile(`(?i)f-secure`), "F-Secure"},
	{regexp.MustCompile(`(?i)webroot`), "Webroot"},
	{regexp.MustCompile(`(?i)crowdstrike`), "CrowdStrike"},
	{regexp.MustCompile(`(?i)sentinelone|sentinel agent`), "SentinelOne"},
	{regexp.MustCompile(`(?i)symantec endpoint|symantec protection`), "Symantec"},
	{regexp.MustCompile(`(?i)cortex xdr`), "Cortex XDR"},
	{regexp.MustCompile(`(?i)comodo`), "Comodo"},
	{regexp.MustCompile(`(?i)emsisoft`), "Emsisoft"},
	{regexp.MustCompile(`(?i)g data`), "G DATA"},
	{regexp.MustCompile(`(?i)360 total security`), "360 Total Security"},
}

// DetectarAntivirus lists the known antivirus products among the installed programs, plus Microsoft Defender when its service
// (WinDefend) is running. Sorted and without repeats; never invents a name.
func DetectarAntivirus(software []Program, servicos []Servico) []string {
	achados := map[string]bool{}
	for _, p := range software {
		for _, a := range produtosAntivirus {
			if a.padrao.MatchString(p.Nome) {
				achados[a.nome] = true
			}
		}
	}
	for _, s := range servicos {
		if strings.EqualFold(s.Nome, "WinDefend") && s.Estado == "rodando" {
			achados["Microsoft Defender"] = true
		}
	}
	nomes := make([]string, 0, len(achados))
	for n := range achados {
		nomes = append(nomes, n)
	}
	// Sorted by Normalizar later; sorted here too so that the function alone is deterministic.
	for i := 1; i < len(nomes); i++ {
		for j := i; j > 0 && nomes[j] < nomes[j-1]; j-- {
			nomes[j], nomes[j-1] = nomes[j-1], nomes[j]
		}
	}
	return nomes
}

// EstadoDoCentroDeSeguranca translates the health the Windows Security Center API reports for the antivirus category.
func EstadoDoCentroDeSeguranca(saude uint32, lido bool) string {
	if !lido {
		return EstadoAVDesconhecido
	}
	switch saude {
	case 0: // WSC_SECURITY_PROVIDER_HEALTH_GOOD
		return EstadoAVProtegido
	case 1: // NOT_MONITORED: the Security Center has no antivirus to watch
		return EstadoAVNaoMonitorado
	case 2, 3: // POOR (out of date, off) or SNOOZE (the user paused it)
		return EstadoAVAtencao
	}
	return EstadoAVDesconhecido
}
