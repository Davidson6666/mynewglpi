# Diagnóstico e logs: erros com causa e passo a passo (design)

Data: 2026-11-15. Pedido do David: quando algo dá errado numa máquina (por exemplo, o agente não sobe, o inventário some, o serviço WMI está parado), a equipe vê no sistema o que aconteceu, por quê e como resolver, sem depender de abrir o `agente.log` na máquina do cliente. Só para a equipe.

Respostas do David (2026-11-15):
- Endpoint separado para os eventos (não campo novo no inventário).
- Quem vê: toda a equipe dentro da carteira.
- Retenção de 30 dias.
- Catálogo de receitas mantido pelo código, sem tela de edição nesta fase.

## Intenção

Transformar erro em informação útil. Cada problema conhecido tem um código fixo, uma causa em português claro e um passo a passo para o técnico. O agente manda só o código, a data e a versão. O sistema junta isso com o catálogo e mostra a receita.

## Decisões

- **Códigos fixos, nunca texto livre.** O agente não manda mensagem, caminho, nome de usuário, nome de serviço nem trecho de log. Só um código do catálogo.
- **Endpoint próprio** `POST /api/agente/eventos`, autenticado como o inventário. O contrato do inventário não muda.
- **Só depois do cadastro.** Antes de se cadastrar, a máquina não tem como falar com o sistema. Para isso existe o código de instalação (abaixo).
- **Catálogo versionado no repositório** (pacote compartilhado). Como construído, o catálogo é **só código**: não há tabela `diagnosticos` (uma fonte só, sem cópia na migração). Nada de tela de edição nesta fase.
- **Retenção de 30 dias**, configurável, com função de limpeza do papel do sistema e registro na auditoria, como o inventário.
- **Histórico só de inserção** (regra do projeto). A aplicação não apaga nem altera.
- **Acesso registrado:** ver os eventos de um cliente é acesso a dado de cliente, então entra na auditoria (ação nova, sem o conteúdo).

## Códigos e níveis

Formato: `CATEGORIA_DESCRICAO`, em maiúsculas, até 40 caracteres, só letras e `_`. Nível: `info`, `aviso` ou `erro`.

Lista inicial (a revisar com o David antes de publicar):

| Código | Nível | Quando | Causa em uma frase |
|---|---|---|---|
| `COLETA_WMI_INDISPONIVEL` | erro | a coleta do inventário não consegue falar com o WMI | o serviço Winmgmt está parado ou o repositório WMI está corrompido |
| `COLETA_FALHOU` | erro | o inventário não foi montado | uma das coletas falhou (ver passo a passo) |
| `INVENTARIO_RECUSADO` | erro | o servidor respondeu recusa ao inventário | a versão da API ou o contrato não bate com o agente |
| `SERVIDOR_INACESSIVEL` | aviso | o agente não alcança o servidor | rede, proxy, firewall ou DNS do cliente |
| `CERTIFICADO_DESCONHECIDO` | erro | o Windows não confia no certificado do servidor | certificado da raiz não instalado ou interceptação de rede |
| `CODIGO_DE_REGISTRO_EXPIRADO` | erro | o código de instalação venceu | gerar um código novo na ficha da máquina |
| `EXECUTOR_NAO_INICIOU` | aviso | o executor (SYSTEM) não iniciou | serviço `CybertecExecutor` parado ou ausente |
| `SAUDE_SEM_LEITURA` | aviso | a leitura de saúde do executor falhou | executor sem permissão ou disco sem resposta |
| `ATUALIZACAO_FALHOU` | erro | a atualização assinada do agente não foi aplicada | assinatura, espaço em disco ou arquivo em uso |
| `MAQUINA_AGUARDA_APROVACAO` | aviso | o agente está certo, mas a máquina não foi aprovada | a equipe ainda não aprovou o cadastro |

Os códigos do servidor (como `MAQUINA_AGUARDA_APROVACAO`) são registrados pelo próprio servidor, não pelo agente.

## Receitas (catálogo)

Cada código tem: título, causa em português simples, passos numerados (cada um com o que fazer e o que deve aparecer), e "se não resolver" (o que coletar e a quem escalar). A receita fica no pacote compartilhado, e a migração a grava na tabela `diagnosticos` (somente leitura pela aplicação).

Antes de publicar uma receita, ela é testada numa máquina de teste ou na VM do projeto. Receita não testada aparece marcada como "não validada".

## Agente (versão 0.23.0, a definir)

- Registra eventos no próprio log com o código. Não muda o `agente.log` existente.
- Guarda os eventos a enviar num arquivo próprio na pasta do agente (fila pequena, até 500 eventos; se passar, descarta os mais antigos e registra um evento `COLETA_FALHOU` com o motivo "fila cheia").
- Envia depois do cadastro, em lote de até 100, junto do batimento (sem conexão: guarda e tenta depois).
- Limite de envio: no máximo um lote a cada 5 minutos, para não sobrecarregar a rede do cliente.
- Campos enviados: só `codigo` e `ocorridoEm`. O nível vem do catálogo e a versão do agente o servidor já sabe. Os eventos saem do próprio log do agente (o diário): uma tabela leva cada evento do diário ao código.

## Código de instalação (erro antes do cadastro)

- O instalador **já** mostra um código na tela, o do passo que falhou, com o número do Windows depois do traço (`internal/falha`, ex.: `gravar_endereco-5`). Como construído, o sistema usa esse mesmo código; não há formato novo `CYB-`.
- O detalhe técnico continua no `%TEMP%\cybertec-instalador.log`, como hoje.
- Na aba Implantação (ou em "Diagnosticar" no menu), o técnico digita o código e vê a receita correspondente. Não precisa ter máquina cadastrada.
- O código não contém dado do cliente nem da máquina.

## Banco

- Tabela `diagnosticos` (catálogo): código (chave), título, causa, passos (texto em JSON), se não resolver, validada (sim/não), atualizado em. Sem `cliente_id`, porque é o catálogo compartilhado. Leitura para toda a equipe autenticada.
- Tabela `agente_eventos` (histórico): cliente, máquina, código, nível, ocorrido em, recebido em, versão do agente. Só inserção. RLS: equipe dentro da carteira. Portal: nada.
- Função `agente_eventos_registrar(...)` para o agente (papel da aplicação, conferido pelo token), que só aceita códigos existentes no catálogo. Código desconhecido é recusado e contado, não gravado.
- Função `agente_eventos_limpar()` para o papel do sistema, apaga o que tem mais de 30 dias e registra na auditoria a quantidade apagada.
- Auditoria: ação nova `diagnostico_consultado` (ver eventos do cliente ou de uma máquina) e `diagnostico_codigo_consultado` (consulta de código de instalação, sem dado de cliente).

## API

- `POST /api/agente/eventos`: agente autenticado. Corpo com até 100 eventos, cada um validado pelo schema (código do catálogo, nível, data não futura além de 5 minutos, versão). Resposta: quantos gravados e quantos recusados.
- `GET /api/maquinas/:id/diagnostico` (`ver_maquinas`): eventos recentes da máquina, com a receita de cada código.
- `GET /api/diagnostico/eventos?clienteId=&codigo=&dias=` (`ver_clientes_carteira`): eventos da carteira, filtro por cliente, código e período (até 30 dias).
- `GET /api/diagnostico/codigos/:codigo` (equipe): receita.
- `POST /api/diagnostico/codigo-de-instalacao` `{ codigo }` (`cadastrar_maquinas`): decodifica o código e devolve a receita. Não consulta máquina.

## Telas

- **Aba Agente da máquina:** seção "Diagnóstico" com os últimos eventos (data, código, título), e para cada um a receita com os passos.
- **Página "Problemas"** (menu da equipe): lista de eventos da carteira, com filtro por cliente, código e período. Cada linha abre a receita.
- **"Diagnosticar"** (menu da equipe): campo para digitar o código de instalação e ver a receita.
- Mensagens em português claro, sem códigos técnicos na frente do técnico (o código aparece só como referência pequena).

## Riscos e limites

- **Sem internet, nada sobe.** Por isso o código de instalação existe.
- **Erro sem receita** aparece como "sem receita ainda", com o código e a data, para a equipe pedir a receita ao David.
- **O agente não usa WMI na coleta**, então `COLETA_WMI_INDISPONIVEL` não é emitido por ele hoje. A receita existe para o problema do instalador e para a equipe consultar. `CODIGO_DE_REGISTRO_EXPIRADO` e `MAQUINA_AGUARDA_APROVACAO` dependem do servidor ou do instalador e ainda não são emitidos.
- **Receita errada** é o pior resultado. Por isso a validação antes de publicar, e a marca "não validada".
- **Volume:** fila limitada e envio espaçado, para não encher o banco nem a rede do cliente.

## Fora desta fase

- Tela para editar o catálogo (decisão do David: por código).
- Notificação no sino ou no Telegram para eventos de erro.
- Eventos de sucesso e telemetria de uso.
- Parâmetros livres nos eventos (nomes de serviço, caminhos, mensagens).

## Pendências

- Revisão dos códigos e das receitas iniciais pelo David.
- Teste das receitas de WMI e de certificado na VM do projeto antes de publicar.
- Confirmar a versão do agente que leva isso (sugestão 0.23.0, separada do relatório da máquina).
