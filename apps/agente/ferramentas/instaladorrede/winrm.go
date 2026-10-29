package instaladorrede

import (
	"context"
	"errors"
	"fmt"
	"net/netip"
	"strings"
)

// Processo runs a program of this computer. The real one is os/exec (processo_windows.go); tests use a fake.
// env holds extra variables for the child only: that is how the secrets reach PowerShell, because the command line of a process is
// readable by every other process of the machine and the environment of a child is not.
type Processo interface {
	Executar(ctx context.Context, programa string, args []string, env []string, stdin string) (saida string, err error)
}

// WinRM installs the agent on one machine through PowerShell remoting (WinRM, the Windows way of running a command on another
// machine). It copies only the two files of the kit and runs the installer in silent mode; it changes nothing in this computer's
// remoting settings (see docs/instalador-de-rede.md for what the machines must already allow).
type WinRM struct {
	Proc Processo
	Kit  Kit
}

const marcaOK = "CYBERTEC_RESULTADO=OK"
const marcaErro = "CYBERTEC_RESULTADO=ERRO"

// roteiro is the PowerShell text sent on stdin. It holds NO secret: user, password, code, target and kit folder come from the
// environment of the process and are cleared as soon as they are read.
const roteiro = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$senha = ConvertTo-SecureString $env:CYBERTEC_ADM_SENHA -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential($env:CYBERTEC_ADM_USUARIO, $senha)
$codigo = $env:CYBERTEC_CODIGO
$alvo = $env:CYBERTEC_ALVO
$kit = $env:CYBERTEC_KIT
$env:CYBERTEC_ADM_SENHA = $null
$env:CYBERTEC_CODIGO = $null
$env:CYBERTEC_ADM_USUARIO = $null
$sessao = $null
try {
  $sessao = New-PSSession -ComputerName $alvo -Credential $cred
  $dest = Invoke-Command -Session $sessao -ScriptBlock {
    $d = Join-Path $env:TEMP 'cybertec-instalador-rede'
    if (Test-Path $d) { Remove-Item $d -Recurse -Force }
    New-Item -ItemType Directory -Path $d | Out-Null
    $d
  }
  foreach ($f in @('agente.exe', 'instalar.ps1')) {
    Copy-Item -ToSession $sessao -Path (Join-Path $kit $f) -Destination $dest -Force
  }
  $saida = Invoke-Command -Session $sessao -ArgumentList $dest, $codigo -ScriptBlock {
    param($d, $c)
    $env:CYBERTEC_CODIGO = $c
    try {
      $o = (& (Join-Path $d 'instalar.ps1') -Silencioso *>&1 | Out-String)
      if ($LASTEXITCODE -ne 0) { throw ('a instalação terminou com erro: ' + $o) }
      $o
    } finally {
      $env:CYBERTEC_CODIGO = $null
      Remove-Item $d -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  Write-Output $saida
  Write-Output 'CYBERTEC_RESULTADO=OK'
} catch {
  Write-Output ('CYBERTEC_RESULTADO=ERRO ' + $_.Exception.Message)
  exit 1
} finally {
  if ($sessao) { Remove-PSSession $sessao -ErrorAction SilentlyContinue }
}
`

func (w WinRM) validar(p Pedido) error {
	a, err := netip.ParseAddr(p.IP)
	if err != nil || !a.Is4() || a.String() != p.IP {
		return fmt.Errorf("endereço inválido: %q", p.IP)
	}
	if !ehPrivado(a) {
		return fmt.Errorf("%s não é de rede privada", p.IP)
	}
	if p.Credencial.Usuario == "" || p.Credencial.Senha == "" {
		return errors.New("falta o usuário ou a senha de administrador")
	}
	if p.Codigo == "" {
		return errors.New("falta o código de implantação")
	}
	return nil
}

// fim keeps only the end of a long output: the reason of a failure is at the end.
func fim(texto string, n int) string {
	texto = strings.TrimSpace(texto)
	if len(texto) <= n {
		return texto
	}
	return "..." + texto[len(texto)-n:]
}

func (w WinRM) Instalar(ctx context.Context, p Pedido) (string, error) {
	if err := w.validar(p); err != nil {
		return "", err
	}
	saida, err := w.Proc.Executar(ctx, "powershell.exe",
		[]string{"-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "-"},
		[]string{
			"CYBERTEC_ADM_USUARIO=" + p.Credencial.Usuario,
			"CYBERTEC_ADM_SENHA=" + p.Credencial.Senha,
			"CYBERTEC_CODIGO=" + p.Codigo,
			"CYBERTEC_ALVO=" + p.IP,
			"CYBERTEC_KIT=" + w.Kit.Pasta,
		}, roteiro)
	if i := strings.Index(saida, marcaErro); i >= 0 {
		motivo := strings.TrimSpace(strings.SplitN(saida[i+len(marcaErro):], "\n", 2)[0])
		return "", errors.New(fim(motivo, 600))
	}
	if err != nil {
		return "", fmt.Errorf("o PowerShell terminou com erro (%v). Fim da saída: %s", err, fim(saida, 800))
	}
	if !strings.Contains(saida, marcaOK) {
		return "", fmt.Errorf("o roteiro não chegou ao fim. Fim da saída: %s", fim(saida, 800))
	}
	return "instalada", nil
}
