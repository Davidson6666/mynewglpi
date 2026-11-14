# Status de backup das máquinas (design)

Data: 2026-11-14. Pedido do David: saber, por máquina, se o backup está em dia. Respostas dele: o backup é o do Windows **e também programa de terceiros**; qual programa de terceiros vale para cada máquina **fica à escolha do técnico**. Aprovou a abordagem B (Windows mais uma lista fixa de terceiros).

## Intenção

A equipe quer ver, num só lugar, quais máquinas de um cliente têm o backup funcionando e quais estão sem backup, com o backup parado ou com o último backup velho, sem entrar máquina por máquina. O sistema só **lê metadado** (programa, serviço rodando, data e resultado do último backup). Nunca lê conteúdo nem caminho de arquivo, nunca roda, para ou configura backup.

## Decisões (David ou minhas, marcadas)

- **Abordagem B** (David): Windows mais uma lista fixa de programas de terceiros no código, escolhida pelo técnico. Sem pasta digitada, sem texto do servidor chegando ao agente (a regra "nenhum texto do servidor vira comando" continua inteira).
- **O técnico escolhe o que esperar** (David): para cada máquina, ou para o cliente todo, marca qual backup deve existir: o do Windows, um programa da lista, ou "sem backup nesta máquina" (por exemplo, máquina que só acessa sistema na nuvem). A escolha da máquina vale mais que a do cliente.
- **Quem escolhe** (minha; **como construído: `editar_maquinas`**, porque o técnico não tem `cadastrar_maquinas` e a escolha é do técnico): quem tem `editar_maquinas`. Ver o status vale para quem vê as máquinas. **Sem permissão nova.** Se você preferir uma permissão própria, é só dizer: mexer em permissão é decisão sua.
- **Prazo** (minha): cada expectativa tem "no máximo N dias sem backup", padrão 3, de 1 a 30. Dentro do prazo: **em dia**. Passou do prazo: **atrasado**. Serviço do programa parado ou programa que sumiu da máquina: **parado**. O programa esperado não aparece e a máquina nunca teve: **não encontrado**. Máquina sem leitura recente (inventário velho, agente antigo): **sem informação**, nunca "em dia".
- **Alerta** (minha; **ainda não construído**: o sino de hoje só leva chamados, então o aviso de máquina pede uma extensão própria): quando o estado de uma máquina passa para atrasado, parado ou não encontrado, a equipe recebe um aviso no sino, uma vez por máquina e problema. Telegram fica de fora (a regra de hoje só leva chamados).
- **Lista de terceiros** (minha proposta, **você aprova um por um** antes de entrar): Veeam, Acronis, Macrium Reflect, Iperius Backup, EaseUS Todo Backup, Backblaze e Duplicati. Cada item tem o nome do programa (como aparece na lista de programas do inventário) e o nome do serviço. Esses nomes são palpites e **precisam ser conferidos numa máquina real** com o programa instalado antes de valerem. Programa novo entra por mudança no código, com o seu aval.

## O que não entra, de propósito

- Reparar, iniciar ou configurar backup. O sistema só mostra.
- Verificar se o backup é restaurável, o tamanho, o destino ou o conteúdo.
- Backup de nuvem sem programa (OneDrive, Google Drive em pasta): não é backup de verdade e não tem sinal confiável.
- Linux e macOS (o agente comum é só Windows).
- Pasta digitada pelo técnico (abordagem C): descartada.

## Abordagens consideradas

- **A. Só Windows.** O agente lê a data do último backup. Não cobre os clientes que usam programa de terceiros. Descartada.
- **B. Windows mais lista fixa de terceiros (escolhida).** Cobre o que o David descreveu sem abrir entrada livre do servidor para o agente.
- **C. B mais pasta escolhida.** Cobre qualquer programa, mas o servidor passaria a mandar um caminho ao agente. Descartada.

## Em fases (cada uma entrega valor e se confere sozinha)

1. **Sem mexer no agente.** O servidor já recebe do agente a lista de programas e a lista de serviços de cada máquina. Com isso ele diz, para cada programa da lista fixa: instalado ou não, serviço rodando ou parado, e há quanto tempo o inventário chegou. Entram a escolha do técnico, a tela, o estado (parado, não encontrado, sem informação) e os avisos. **Sem data de último backup nesta fase**: para terceiros, "em dia" quer dizer "instalado e com o serviço rodando", e a tela diz isso.
2. **Agente 0.22.0: backup do Windows.** O executor (que já lê a saúde uma vez por dia, só leitura) passa a ler também o Backup do Windows: data do último backup com sucesso e se o último falhou, pelo log de eventos do próprio Windows (provedor Microsoft-Windows-Backup) e pelo Histórico de Arquivos. Vai como mais um grupo opcional da saúde (agentes antigos continuam aceitos). É leitura de log, na mesma exceção do log de eventos já aprovada; **nenhum programa novo é iniciado**. Os eventos e as chaves exatos serão conferidos numa máquina real antes de eu dizer que funciona. **Como construído:** só o log `Microsoft-Windows-Backup` (evento 4 = sucesso, 5 e 14 = falha). O Histórico de Arquivos e o backup do OneDrive do Windows 11 **não** são lidos (sem evento que eu confirme sem uma máquina real); a tela diz isso.
3. **Data do último backup por programa de terceiros, um de cada vez.** Só entra o programa que tiver um sinal confiável e verificado numa máquina real (em geral, evento no log do Windows). O que não tiver fica na fase 1 (instalado e rodando). Cada programa é um passo seu de aprovação.

## Desenho

- **Compartilhado:** `PROGRAMAS_DE_BACKUP` (id, nome, padrões de nome do programa e do serviço), função pura `estadoDoBackup(...)` que junta expectativa, inventário e prazo, e os esquemas de entrada.
- **Banco (migração 0062):** `backup_esperado` (cliente, máquina opcional, programa da lista ou `windows` ou `nenhum`, dias máximos; uma linha por cliente e uma por máquina no máximo; a máquina e o cliente sempre do mesmo cliente por chave composta; RLS da equipe dentro da carteira; gravação por função que confere `cadastrar_maquinas`) e `backup_avisos` (só inserção: um aviso por máquina, problema e dia). Auditoria de cada mudança de expectativa, sem dados da máquina.
- **API:** `GET /api/clientes/:id/backup` (máquinas com expectativa, estado e motivo, mais o que o cliente espera por padrão), `PUT /api/clientes/:id/backup` (padrão do cliente), `PUT /api/maquinas/:id/backup` (da máquina). Só equipe, dentro da carteira.
- **Tela:** aba "Backup" do cliente (resumo no topo: quantas em dia, atrasadas, paradas, sem informação; a expectativa do cliente; a lista de máquinas com o estado, a razão em frase simples e a escolha de cada máquina). Como construído, o cartão na ficha da máquina **não** foi feito: a escolha da máquina está na lista da aba.
- **Rotina de cada minuto:** uma passada por dia calcula os estados e cria os avisos novos no sino.
- **LGPD:** só metadado (nome do programa, serviço, data, resultado). Nada de caminho, arquivo ou conteúdo. Retenção igual à do inventário.

## Pendências suas

- Aprovar a lista inicial de terceiros (ou trocar por outros que os seus clientes usam de fato).
- Confirmar o padrão de 3 dias.
- Decidir se `cadastrar_maquinas` serve ou se quer permissão própria.
