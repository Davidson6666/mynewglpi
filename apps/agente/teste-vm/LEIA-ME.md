# Teste do passo 2 na máquina virtual (agente-teste-limpa)

Estes arquivos conduzem o roteiro de 6 passos da etapa 5, passo 2. **Eles foram escritos e conferidos quanto à
sintaxe, mas nunca foram executados em uma máquina virtual** (o ambiente em que foram escritos não tem acesso à
VM). O primeiro passo é rodar o passo 0 e corrigir qualquer ajuste que apareça. Nada aqui usa segredo real: o
código de instalação é gerado na ficha da máquina, vale 24 horas e uma vez.

Rede (2026-10-22): host 192.168.18.4 (Wi-Fi) e VM 192.168.18.9, no switch externo "Externo Agente Teste". O servidor de teste escuta SÓ em 192.168.18.4:8443. Máquinas: `agente-teste-limpa` (Windows 11 Pro 26H2, build 26300.9711, IP 192.168.18.9; contas `teste`, administrador, e
`usuario-comum`, usuário padrão) e `agente-teste-copia` (segunda VM, sem agente).

## Caminho recomendado: `vm.ps1` (do host, por PowerShell Direct)

`vm.ps1` conduz tudo sem rede e sem abrir porta na VM, só nas duas VMs de teste, grava cada comando em `apps\agente\dist\registro-comandos.md` e lê as senhas só do `.env` local. **Antes:** (a) a conta que roda o script precisa estar no grupo "Administradores do Hyper-V" **e ter feito logon depois da inclusão**; (b) `VM_ADMIN_USUARIO`, `VM_ADMIN_SENHA`, `VM_COMUM_USUARIO`, `VM_COMUM_SENHA` no `.env`; (c) uma regra de entrada no firewall do host para a porta 8443 **só para o IP da VM** (`New-NetFirewallRule -DisplayName "TESTE agente tls (temporaria)" -Direction Inbound -Protocol TCP -LocalPort 8443 -RemoteAddress 192.168.18.9 -Action Allow`, em PowerShell elevado; remova-a depois). Depois: `.\vm.ps1 -Acao Verificar`, `Restaurar`, `Preparar`, `Roteiro`, `Finalizar`.

O restante deste arquivo descreve o mesmo roteiro **passo a passo, à mão**, caso o `vm.ps1` não possa ser usado.

## No computador host, à mão (PowerShell como administrador, uma vez)

1. **Restaurar o checkpoint e ligar a VM** (o roteiro exige a VM limpa):
   ```powershell
   Restore-VMCheckpoint -VMName agente-teste-limpa -Name base-limpa-23-10-2026 -Confirm:$false
   Start-VM agente-teste-limpa
   ```
2. **Montar o kit** (não precisa de administrador): `.\apps\agente\teste-vm\montar-kit.ps1`. Ele cria
   `apps\agente\dist\kit-vm\` e o `SHA256.txt`. A soma do `agente.exe` vai para o relatório.
3. **Subir o sistema** (API de desenvolvimento na porta 3000, como sempre) e o **HTTPS de teste** na frente dele.
   O agente só fala HTTPS, com verificação de certificado, e **não tem nenhuma exceção para teste**; por isso o
   teste usa uma autoridade de certificação de teste, que a VM passa a confiar (e que morre sozinha em 30 dias):
   ```powershell
   $env:TRUST_PROXY = 'true'   # antes de subir a API, para ela enxergar o endereço da VM
   .\apps\agente\dist\kit-vm\proxytls.exe --escutar :8443 --destino http://127.0.0.1:3000 --nomes 192.168.18.4,localhost --pasta $env:USERPROFILE\ferramentas\agente-tls
   New-NetFirewallRule -DisplayName 'TESTE agente tls' -Direction Inbound -Protocol TCP -LocalPort 8443 -RemoteAddress 192.168.18.9 -Action Allow
   ```
   O `ca.pem` aparece em `%USERPROFILE%\ferramentas\agente-tls\ca.pem` (é um certificado público; a chave
   privada `ca-key.pem` **não sai deste computador**). Confirme o IP do host na rede da VM: `192.168.18.4`
   (adaptador "vEthernet (Default Switch)"). Se for outro, use-o em `--nomes` e em `-Servidor`.
4. **Levar os arquivos para a VM** (pasta `C:\teste`):
   ```powershell
   foreach ($a in 'agente.exe','segredo.test.exe','roteiro-vm.ps1','passo5-usuario-comum.ps1','roteiro-copia.ps1') {
     Copy-VMFile -Name agente-teste-limpa -SourcePath ".\apps\agente\dist\kit-vm\$a" -DestinationPath "C:\teste\$a" -FileSource Host -CreateFullPath
   }
   Copy-VMFile -Name agente-teste-limpa -SourcePath "$env:USERPROFILE\ferramentas\agente-tls\ca.pem" -DestinationPath C:\teste\ca.pem -FileSource Host
   ```
   (`Copy-VMFile` precisa dos "Serviços de convidado" ligados na VM; senão copie pelo meio que preferir.
   Confira depois, dentro da VM, que a soma do `agente.exe` é a do `SHA256.txt`.)

## Dentro da VM, logado como `teste` (PowerShell como administrador)

Libere a execução só nesta sessão: `Set-ExecutionPolicy -Scope Process Bypass`. Depois, na pasta `C:\teste`:

| Passo do roteiro          | Comando                                                                                                                                                                                                                                   | O que você faz no sistema                                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 0. Preparar               | `.\roteiro-vm.ps1 -Passo 0 -Servidor https://192.168.18.4:8443`                                                                                                                                                                           | nada                                                                                                                                |
| 1. Registrar e ver Online | `.\roteiro-vm.ps1 -Passo 1 -Servidor https://192.168.18.4:8443 -Codigo <código>`                                                                                                                                                          | antes: na ficha da máquina de teste, aba Agente, "Gerar código de instalação". Depois: confirmar "Online" quando o script perguntar |
| 2. Reiniciar a VM         | `.\roteiro-vm.ps1 -Passo 2`; depois que a VM voltar: `.\roteiro-vm.ps1 -Passo 2 -Depois`                                                                                                                                                  | confirmar "Online" de novo                                                                                                          |
| 3. Rede derrubada         | `.\roteiro-vm.ps1 -Passo 3`                                                                                                                                                                                                               | confirmar "Online" no fim                                                                                                           |
| 4. Código já usado        | `.\roteiro-vm.ps1 -Passo 4 -Codigo <o mesmo código do passo 1>`                                                                                                                                                                           | nada                                                                                                                                |
| 5. Usuário comum          | `.\roteiro-vm.ps1 -Passo 5` (como `teste`); depois, **logado como `usuario-comum`**, em PowerShell normal: `.\passo5-usuario-comum.ps1`                                                                                                   | nada                                                                                                                                |
| 6. Token copiado          | `.\roteiro-vm.ps1 -Passo 6` (leva o `token-copiado.dpapi` para fora e simula a cópia de disco); copie `C:\teste\token-copiado.dpapi` e `segredo.test.exe` + `roteiro-copia.ps1` para `agente-teste-copia` e rode lá `.\roteiro-copia.ps1` | confirmar no histórico da máquina o evento de cópia                                                                                 |

Os resultados de cada passo ficam em `C:\teste\resultados\passo-N.txt`. Traga esses arquivos de volta
(`Copy-VMFile -FileSource Guest` não existe; use uma pasta compartilhada ou copie o texto).

## O que cada passo prova, e o que ele NÃO prova

- **6 e a "cópia do token":** o token é protegido por DPAPI na conta do serviço. O arquivo copiado para outra máquina
  **nem chega a abrir** (o `roteiro-copia.ps1` mostra isso), então a outra máquina nunca fala com o servidor com ele.
  A resposta do servidor a um token que aparece em outra máquina (401, revogação, evento de cópia) é provada pelo
  passo 6b, que muda o `MachineGuid` (parte da impressão digital) na VM original: é o que acontece com uma imagem de disco
  clonada. Isto difere do texto do roteiro original ("tentar usar o token copiado") justamente porque a
  proteção do token impede o uso. **Decisão a confirmar.**
- **5:** o administrador consegue _ler_ o arquivo do token (a pasta dá acesso aos administradores) e **não consegue
  decifrar** (só a conta do serviço tem a chave). O usuário comum não consegue nem listar a pasta.
- A conta virtual `NT SERVICE\CybertecAgente` e DPAPI nessa conta: se o passo 1 falhar ao gravar o token (erro de
  DPAPI), é um achado da D1 (conta do serviço) e **não** se troca para SYSTEM sem a aprovação do David.

## Depois do teste

```powershell
Remove-NetFirewallRule -DisplayName 'TESTE agente tls'          # no host
Stop-Process -Name proxytls                                      # no host
Restore-VMCheckpoint -VMName agente-teste-limpa -Name base-limpa-23-10-2026 -Confirm:$false   # no host: tira a autoridade de teste e o agente
```

## Regra do certificado de teste

O `proxytls` **nunca reemite o certificado em silêncio**. Ele guarda `servidor.pem` na pasta `%USERPROFILE%\ferramentas\agente-tls` e o reaproveita. Se o endereço mudar, o certificado vencer ou a autoridade sumir, ele para (código 3), escreve `AVISO-REEMISSAO.txt` e `vm.ps1 -Acao Servidor` termina com a mensagem "PARADO PARA CONFIRMAÇÃO". **Avise o David antes**; só depois rode de novo com `-ConfirmoReemitir`. Se a autoridade for criada de novo, a VM precisa confiar nela de novo (o `Preparar` já instala o `ca.pem` atual).

## Passo 11: atualização automática (etapa 5, passo 6)

Rode `Servidor`, `Restaurar` e `Preparar` e depois `.\vm.ps1 -Acao Passo11Atualizacao`. O host faz uma chave de TESTE da atualização (em `dist\chave-teste-atualizacao`, fora do repositório, descartável), compila os programas do kit com ela, publica no banco de testes versões **boas e erradas de propósito** (assinada por outra chave, arquivo trocado, tamanho diferente, texto adulterado, mais antiga, "programa" que não inicia) e, para cada cenário, escolhe a versão estável. Dentro da VM: fase 1 instala o agente 0.5.0 e confere o segundo serviço e as permissões; fase 2 roda cada cenário; fase 3 ataca o **atualizador** direto (um administrador deixa uma oferta na pasta de preparo e liga o serviço); fase 4 testa link no lugar do manifesto; fase 5 testa o instalador por cima de uma instalação sem o atualizador; fase 6 roda como administrador os testes dos pacotes de verificação; fase 9 desinstala.
