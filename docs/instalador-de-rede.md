# Instalador de rede

Ferramenta da equipe para instalar o agente nas máquinas Windows de uma rede local de cliente (primeiro caso: o hospital), a partir de **um computador da equipe** que está na mesma rede. Decisão do David em 2026-10-29, com a autorização do hospital. Código em `apps/agente/ferramentas/instaladorrede/`.

Ela **não é o agente**. O agente continua sem abrir porta, sem chamar programa externo e sem poder instalar nada em outra máquina; as regras automáticas do módulo ignoram a pasta `ferramentas/` e proíbem o agente de importá-la.

O método manual (pendrive, `INSTALAR.bat`, máquina por máquina) continua valendo e gera máquinas do mesmo jeito.

## Como se usa

1. No sistema, na página do cliente, **Gerar código de implantação**. Validade padrão de **7 dias** e limite de máquinas **sem limite prático** (teto de 100.000, migração `0042`).
2. No computador da equipe, abrir o PowerShell e rodar `instalador-rede.exe` (com o kit `agente-producao` ao lado, ou `-kit <pasta>`).
3. A ferramenta pergunta, nesta ordem: a confirmação da autorização do cliente (digitar `SIM`), a faixa de endereços (ex.: `192.168.10.0/24`), quais máquinas instalar (`todas`, `1,3,5-8`), o usuário e a senha de administrador (**digitados sem aparecer na tela**), o código de implantação (também sem aparecer) e, por fim, a palavra `INSTALAR`.
4. Ao terminar, mostra o relatório por máquina e grava um registro local.
5. As máquinas aparecem **pendentes** em "Máquinas aguardando aprovação" na página do cliente. A equipe aprova cada uma.

## O que a ferramenta garante

- **Só rede privada** (10/8, 172.16/12, 192.168/16), no máximo **1024 endereços** (uma /22). Faixa pública ou grande demais é recusada.
- **Só lê a porta 5985** (WinRM) de cada endereço; não lê nada de dentro das máquinas antes de instalar.
- **Só duas coisas viajam:** `agente.exe` e `instalar.ps1`, conferidos antes (soma SHA-256 do `agente.exe` igual à do `instalar.ps1`). Nenhum outro arquivo da pasta, nunca a `chave.txt`.
- **Senha e código só na memória.** Chegam ao PowerShell pelo **ambiente do processo filho**, nunca pela linha de comando (que outros processos da máquina leem) nem escritos no roteiro. Ficam fora do relatório e do registro.
- **Registro local sem segredo:** quem rodou (usuário do Windows), quando, quais máquinas e o resultado. Fica em `%LOCALAPPDATA%\Cybertec\InstaladorRede\lotes.log`.
- **Limite de simultâneas** (4) e **tempo por máquina** (10 minutos). `Ctrl+C` cancela e o que não rodou vem como "não executada".
- A ferramenta **não altera** a configuração de acesso remoto do computador da equipe (não mexe em `TrustedHosts` nem liga o `PSRemoting`).

## O que as máquinas do hospital precisam já ter

Isto é feito **pela TI do hospital**, normalmente por política de grupo; a ferramenta não faz.

- **WinRM ligado** e a porta **5985** liberada no firewall do Windows para o endereço do computador da equipe.
- Uma conta de **administrador** válida em todas elas (de domínio, ou o mesmo administrador local).
- Se as máquinas **não estão em domínio**, o computador da equipe precisa confiar nelas (`TrustedHosts`), e o administrador local precisa poder administrar remotamente (política `LocalAccountTokenFilterPolicy`). Essa configuração é do computador da equipe e é feita à mão, uma vez, por quem administra aquele computador.
- Windows com PowerShell 5.1 ou mais novo.

## Proteção do computador da equipe

Quem usa esse computador consegue instalar em todas as máquinas da rede. Por isso: **uma conta de Windows por técnico**, **BitLocker ligado**, **nenhum usuário comum**, e a senha de administrador do hospital **não fica guardada** (digita-se a cada lote). Avisar o David se o computador for perdido ou emprestado.

## Estado

- **Provado por teste automático:** faixa e limites, escolha das máquinas, lote (ordem, concorrência, tempo, cancelamento, repetidos), segredo fora da linha de comando, do roteiro, do relatório e do registro, conferência do kit, formato do código, descoberta de porta aberta e execução real do PowerShell com variável de ambiente.
- **Ainda NÃO provado:** a instalação remota de ponta a ponta. Falta o teste em **duas máquinas virtuais** (uma com a ferramenta, uma de alvo com WinRM) e depois em um PC de teste real, antes de usar no hospital. Sem isso, não considerar a ferramenta pronta.

## Remoção

O `REMOVER.bat` do kit continua valendo, por máquina. A remoção em lote **ainda não existe** nesta ferramenta.

## Atalhos de preparação do teste (pendrive)

Na pasta `instalador de rede teste 1` do pendrive há dois `.bat` que fazem a preparação do WinRM sem digitar comandos: `1 - PREPARAR MAQUINA ALVO.bat` (liga o acesso remoto na máquina-alvo, mostra o IP, copia e grava em `ip-alvo.txt`) e `2 - PREPARAR PC DOS TECNICOS.bat` (lê o `ip-alvo.txt`, acrescenta o IP à lista de confiança do computador da equipe, sem usar `*`, e abre o instalador). Os dois têm a opção `D` para desfazer. São para o teste; no hospital, quem liga o WinRM nas máquinas é a TI deles.
