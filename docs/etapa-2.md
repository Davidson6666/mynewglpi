# Etapa 2: Cadastros e ficha da máquina

Leia o `CLAUDE.md`, o `docs/etapa-1.md` e o `docs/glossario.md` antes de começar. A etapa 1 está concluída e não deve ser alterada sem registro em `docs/etapa-1.md`.

## Objetivo

Permitir que a equipe cadastre clientes, unidades, setores e máquinas, organize a carteira dos técnicos e encontre qualquer máquina em poucos segundos pela busca global. Ao final desta etapa, a ficha da máquina reúne as informações que o técnico precisa antes de atender, exceto o acesso remoto, que entra na etapa 3 junto com o registro de sessões.

## Escopo

### Incluído
- Cadastro, edição e desativação de clientes, unidades, setores, máquinas, tags e contratos.
- Vínculo de técnicos aos clientes da carteira.
- Vínculo de usuários de cliente às unidades que podem ver (`usuario_cliente_unidades`).
- Busca global na barra superior.
- Ficha da máquina com resumo, dados técnicos e histórico de alterações.
- Importação em lote por planilha CSV, com prévia e validação.
- Histórico de alterações nos cadastros.

### Fora de escopo
- Chamados, SLA e pausas (etapa 3).
- Registro de sessões remotas e botão de conexão com AnyDesk (etapa 3). Nesta etapa, o ID do AnyDesk aparece na ficha para o técnico ver e copiar, mas nada conecta sem registro.
- Agente de coleta e preenchimento automático de inventário (etapa 5). Nesta etapa, os campos de inventário são preenchidos manualmente.
- Portal do cliente (etapa 4).
- QR code e versão mobile dedicada (etapa 6).

## Decisões desta etapa

- **Remover `clientes.contrato_id`.** A relação correta é `contratos.cliente_id`, o que evita referência circular entre as tabelas. Atualize o glossário.
- **Novas permissões:** `cadastrar_clientes` (criar e editar clientes, unidades, setores e contratos), `editar_maquinas` (criar, editar e desativar máquinas), `importar_cadastros` e `gerenciar_carteira` (vincular técnicos a clientes e vincular unidades a usuários de cliente).
- **Permissões por perfil:**
  - Admin: todas.
  - Gestor: todas, exceto `gerenciar_usuarios` e `gerenciar_configuracoes`.
  - Técnico: `ver_clientes_carteira`, `ver_maquinas` e `editar_maquinas` (somente campos operacionais: usuário atual, tags e ID do AnyDesk). Não cadastra clientes, não importa planilhas e não altera carteira.
  - Técnico com acesso amplo: as do técnico, mais `ver_todos_clientes`.
- Essas permissões são propostas e devem ser confirmadas pelo David antes de virarem seed.
- **Histórico:** alterações de cadastro são registradas em `auditoria`, com `detalhes` contendo apenas os campos alterados, valor anterior e valor novo. Trocas relevantes de máquina (usuário atual, ID do AnyDesk, nome do sistema) também geram registro em `eventos_maquina`, porque é isso que a ficha exibe como histórico do equipamento.

## Requisitos detalhados

### Banco de dados
- Crie as tabelas: `clientes` (ajustada), `unidades`, `setores`, `maquinas`, `tags`, `maquina_tags`, `contratos`, `eventos_maquina`.
- Popule `usuario_cliente_unidades` a partir da interface de vínculo, e teste que a tabela controla as unidades visíveis.
- Chaves compostas por cliente: uma máquina só pode referenciar uma unidade e um setor do mesmo `cliente_id`. Isso deve ser garantido pelo banco, com chave estrangeira composta, e não só pela aplicação.
- Unicidade por cliente: `patrimonio` e `serial` não se repetem dentro do mesmo cliente, mas podem se repetir entre clientes diferentes.
- Índices para busca: índice trigram (`pg_trgm`) nos campos pesquisáveis de máquinas, clientes e usuário atual.
- RLS em todas as tabelas com `cliente_id`, com a mesma regra da etapa 1: técnico vê o que está na carteira, técnico com acesso amplo, gestor e admin veem tudo, usuário de cliente vê só o próprio cliente e as unidades permitidas.
- `eventos_maquina` e `auditoria` continuam somente de inserção para o papel da aplicação.
- Exclusão de cadastros é lógica (`ativo = false`). Exclusão física só pela política de retenção.

### Clientes
- Campos: razão social, nome fantasia, CNPJ, endereço, observações internas e status ativo.
- CNPJ validado pelo dígito verificador, com máscara na tela.
- Cliente desativado não aparece na busca padrão, mas continua no histórico e pode ser reativado.
- Ficha do cliente: unidades, setores, máquinas, contratos, técnicos da carteira e usuários de cliente.

### Unidades e setores
- Unidade: nome, endereço e responsável local.
- Setor pertence a uma unidade e tem nome (financeiro, recepção, diretoria).
- Não é possível desativar uma unidade que ainda tenha máquinas ativas. O sistema lista as máquinas e pede para movê-las ou desativá-las antes.

### Máquinas
- Campos: nome, unidade, setor, patrimônio, serial, usuário atual, sistema operacional, IP interno, ID do AnyDesk, garantia até, nota fiscal, tags e status ativo.
- Campos `status_agente` e `ultimo_contato_em` ficam visíveis, mas somente leitura, e aparecem como "sem agente" até a etapa 5.
- Tags livres, por cliente, com criação na hora pelo técnico com `editar_maquinas`.
- Troca de usuário atual gera registro em `eventos_maquina`, com o valor anterior e o novo.

### Contratos
- Tipo (avulso, mensal ou por horas), horas incluídas, início e fim.
- Nesta etapa, o contrato é apenas cadastro. O saldo de horas e a cobrança entram nas etapas seguintes.

### Carteira e vínculos
- Gestor e admin atribuem clientes a cada técnico, com a lista de clientes ao lado para facilitar a seleção.
- Um cliente pode ter mais de um técnico na carteira.
- Remover um técnico da carteira não apaga histórico de chamados ou máquinas.
- Vínculo de unidades a um usuário de cliente: feito pela equipe, nunca pelo próprio cliente.

### Busca global
- Campo fixo na barra superior, acessível de qualquer tela.
- Busca por nome da máquina, IP, usuário atual, serial, patrimônio, ID do AnyDesk e nome do cliente.
- Resultado aparece enquanto a pessoa digita, com no máximo 10 resultados por grupo (clientes, máquinas).
- Respeita o RLS: a busca nunca retorna um cadastro que o usuário não pode ver.
- Em uma busca com ID do AnyDesk, o resultado aparece com o indicador "dado sensível" e não é exibido em lista nem exportado.

### Ficha da máquina
- Cabeçalho: nome, cliente, unidade, setor, status do agente (ou "sem agente") e usuário atual.
- Abas:
  - **Resumo:** dados principais e garantia com alerta quando estiver perto de vencer.
  - **Dados técnicos:** sistema, IP, serial, patrimônio, nota fiscal e ID do AnyDesk com botão de copiar.
  - **Chamados:** lista vazia até a etapa 3, com a mensagem "Nenhum chamado ainda".
  - **Histórico:** trocas de usuário, de ID do AnyDesk e de sistema, com data, hora e quem alterou.
- Botão "Editar" visível somente para quem tem `editar_maquinas`.
- Ficha funciona no celular sem rolagem horizontal.

### Importação em lote
- Formatos: clientes, unidades, setores e máquinas, cada um com modelo de planilha disponível para baixar.
- Fluxo em três passos: enviar arquivo, revisar a prévia com erros por linha e confirmar.
- Erros são mostrados por linha, com o motivo em português. Linhas com erro não são importadas, e as demais só entram após confirmação.
- Limite de 5.000 linhas por arquivo.
- Cada importação gera um registro em `auditoria` com quantidade de linhas, quem importou e o nome do arquivo.
- Não aceita arquivo que não seja CSV ou XLSX.

### Interface
- Lista de clientes com busca, filtro por carteira do técnico e indicador de máquinas ativas por cliente.
- Estados de carregamento, vazio e erro em todas as telas.
- Modo escuro e claro, com os tokens de `docs/design.md`.
- Todas as telas funcionam em largura de celular sem rolagem horizontal.

## Critérios de aceite

Todos precisam passar por teste automatizado.

1. Um técnico sem a cliente na carteira não vê o cliente, suas unidades nem suas máquinas, inclusive acessando diretamente pelo ID.
2. Uma máquina não pode ser salva com unidade ou setor de outro cliente. Isso é rejeitado pelo banco, mesmo ignorando a aplicação.
3. Patrimônio ou serial repetido dentro do mesmo cliente é rejeitado. O mesmo valor em outro cliente é aceito.
4. Um usuário de cliente vê somente as unidades vinculadas a ele, e nenhuma máquina de unidade não vinculada.
5. Uma unidade com máquinas ativas não pode ser desativada.
6. A troca de usuário atual de uma máquina gera registro em `eventos_maquina` com valores anterior e novo.
7. Uma alteração de cadastro gera registro em `auditoria` sem valores de senha, token ou ID do AnyDesk.
8. A busca global não retorna cadastros fora da carteira do usuário, e o resultado com ID do AnyDesk é marcado como sensível.
9. A busca responde em menos de um segundo com 5.000 máquinas cadastradas no ambiente de teste.
10. Na importação, uma linha com erro não impede a importação das demais, e nada é gravado antes da confirmação.
11. Um CNPJ com dígito verificador inválido é rejeitado.
12. A ficha da máquina não mostra o botão de conexão remota nesta etapa.
13. Tabelas de histórico não aceitam `UPDATE` nem `DELETE` com o papel da aplicação.
14. Todas as telas desta etapa funcionam em celular sem rolagem horizontal.

## Entregáveis

- Migrações, seeds de novas permissões e atualização dos perfis conforme a tabela acima.
- Testes de isolamento para cada tabela nova, no banco e na API.
- Modelos de planilha para importação.
- `docs/etapa-2.md` com decisões tomadas e pendências.
- Glossário atualizado com a remoção de `clientes.contrato_id` e as novas permissões.
- README atualizado.

## Ordem sugerida

1. Ajuste do glossário e das permissões, com seed atualizado e teste de combinação.
2. Migrações de clientes, unidades, setores, contratos e chaves compostas, com RLS.
3. Testes de isolamento para essas tabelas, antes de criar qualquer tela.
4. Cadastro e edição de clientes, unidades e setores.
5. Máquinas, tags e eventos de máquina.
6. Carteira de técnicos e vínculo de unidades a usuários de cliente.
7. Busca global com índices trigram.
8. Ficha da máquina.
9. Importação em lote com prévia.
10. Suíte completa, incluindo os critérios de aceite, e documentação.

## Quando parar

Pare e pergunte ao David se encontrar:
- Dúvida sobre quais campos de máquina são operacionais e quais são de gestão.
- Necessidade de alterar tabelas de histórico já criadas.
- Mudança nas permissões propostas acima.
- Formato de planilha real da loja que não se encaixe no modelo.

---

## Decisões (registradas durante a etapa)

### 2026-10-16: respostas do David
- **Técnico** mantém as permissões da etapa 1 (`ver_chamados`, `atender_chamados`, `abrir_chamados`, `conectar_remoto`, `ver_sessoes_remotas`) e tem `ver_clientes_carteira`, `ver_maquinas` e `editar_maquinas`.
- **Divisão de permissões de máquina:**
  - `editar_maquinas`: só campos operacionais. Técnico, técnico com acesso amplo, gestor e admin.
  - `cadastrar_maquinas` (nova): criar, editar todos os campos e desativar. Gestor e admin.
  - A regra também vale no banco, por gatilho que confere o usuário e as colunas alteradas.
- **Campos operacionais:** usuário atual, tags, ID do AnyDesk, sistema operacional, IP interno e setor (só dentro da mesma unidade). **Campos de gestão:** patrimônio, serial, nota fiscal, garantia, unidade, nome e ativo.
- **Técnico não cria máquina nesta etapa.** Equipamento fora do cadastro é registrado no chamado e o gestor cadastra. Revisar depois do uso real.
- **Etapa 5:** quando o agente preencher sistema operacional e IP, a ficha deve indicar a origem de cada valor (manual ou coletado).
- **Auditoria (tabela de histórico já existente):** novas chaves em `detalhes`, `alteracoes` e `importacao`, e novas ações. ID do AnyDesk e observações internas entram só como `{campo, alterado: true}`. Nada que já existe muda.
- **`eventos_maquina`:** ganha `cliente_id` e `autor_id`. Guarda o valor anterior e o novo do ID do AnyDesk. Condições: a tabela é invisível para usuários de cliente, no banco e na API; esses valores nunca aparecem em exportação, relatório ou log.
- **`eventos_maquina.tipo`:** lista fechada desde já, incluindo os valores da etapa 5: `maquina_criada`, `maquina_desativada`, `maquina_reativada`, `troca_usuario`, `troca_anydesk`, `troca_sistema`, `troca_ip`, `troca_hardware`, `instalacao_agente`, `revogacao_agente`.
- **Planilhas:** a chave de referência é `clientes.codigo_cliente`, único, definido pela loja. O CNPJ continua como dado cadastral, opcional e validado. Mapeamento da exportação do GLPI fica pendente.
- **Aprovados:** `ativo` em unidades, setores, contratos e tags; `cliente_id` em `maquina_tags`; `status_agente` começando como `sem_agente`; busca por ID do AnyDesk só para a equipe, com o selo "dado sensível" e sem mostrar o ID.
- **XLSX:** exceljs aprovado com condições (limites de 5 MB, 5.000 linhas e tamanho descompactado; versão fixada; `pnpm audit` limpo; histórico de avisos conferido). Instalação só depois de avisar o David (CLAUDE.md §11). Ver seção "Dependência nova: exceljs".

### 2026-10-16: detalhes de implementação (decididos pelo agente)
- **Carteira e unidades de usuário de cliente** passam a ser geridos com `gerenciar_carteira` (antes, as políticas da etapa 1 usavam `gerenciar_usuarios`). O vínculo do usuário de cliente com o cliente continua com `gerenciar_usuarios`. Registrado também em `docs/etapa-1.md`.
- **Eventos de máquina gerados no banco:** criação, desativação, reativação e trocas de usuário, ID do AnyDesk, sistema e IP são registrados por gatilho. Assim nenhum caminho (tela, importação, API) esquece o registro.
- **Setor da máquina:** a chave estrangeira composta `(setor_id, unidade_id, cliente_id)` garante que o setor pertence à mesma unidade e ao mesmo cliente da máquina.
- **Unidade e setor com máquinas ativas** não podem ser desativados, regra também garantida por gatilho no banco.
- **`status_agente` e `ultimo_contato_em`** ficam somente leitura para o papel da aplicação até a etapa 5.
- **Contratos e tags** não aparecem para usuários de cliente.
- **Importação:** só cria registros novos (não atualiza existentes). A prévia não grava nada; a confirmação reenvia o arquivo, que é validado de novo, e grava só as linhas válidas, numa única transação.
- **CSV:** aceita separador `;` ou `,`, UTF-8 (com ou sem BOM) ou Windows-1252, que é o padrão do Excel em português. Tags numa mesma célula, separadas por vírgula. Datas no formato dd/mm/aaaa.

## Dependência nova: exceljs (NÃO instalada, aguardando o David)

Levantamento feito em 2026-10-16 (registro npm e base de avisos do GitHub):

| Item | Resultado |
|---|---|
| Versão candidata | `exceljs` 4.4.0, licença MIT, repositório github.com/exceljs/exceljs |
| Última versão publicada | 2023-10-19: sem lançamento há três anos |
| Avisos do próprio pacote | só um antigo (XSS, < 1.6.0, 2018), não afeta a 4.4.0 |
| `tmp` (dependência) | dois avisos **altos** em 2026 (path traversal); corrigidos na 0.2.7, que a faixa `^0.2.0` já resolve |
| `uuid` (dependência, `^8.3.0`) | aviso **médio** de 2026 (corrigido só na 11.1.1); a faixa do exceljs não alcança a correção, então `pnpm audit` acusaria. Seria preciso forçar `uuid` 11 via `overrides` e testar |
| `jszip`, `unzipper`, `fast-csv` | avisos antigos, já corrigidos nas versões que a faixa resolve |

Alternativa só de leitura, que é o que a importação precisa: `read-excel-file` 9.3.12 (MIT, publicada em outubro de 2026, nenhum aviso registrado, dependências `fflate`, `saxen`, `unzipper-esm`, `worker-f`).

**Situação:** a importação foi construída com CSV, e o leitor de XLSX entra num único ponto (`apps/api/src/importacao/leitura.ts`) depois da decisão.

### 2026-10-16: achados durante a implementação
- **Logs com parâmetros de consulta:** quando uma consulta falhava, o Drizzle colocava os parâmetros (que podem ter hash de senha ou ID do AnyDesk) na mensagem de erro, e o tratamento de erros gravava essa mensagem no log. Corrigido: erros de banco são registrados só com código, tabela e restrição.
- **RLS após inserção:** criar cliente ou unidade falhava porque a política de leitura consultava a própria tabela, e a linha nova ainda não aparecia para essa consulta. Corrigido na migração `0006_rls_leitura_apos_insercao.sql`.
- **Cabeçalhos de planilha escritos à mão** ("Código do Cliente") são aceitos: acentos, maiúsculas e preposições são ignorados na comparação.

## Critérios de aceite e onde são testados

| # | Critério | Teste |
|---|---|---|
| 1 | Técnico sem o cliente na carteira não vê cliente, unidades nem máquinas, nem por ID | `cadastros-db.isolamento.test.ts`, `cadastros-api.isolamento.test.ts` |
| 2 | Unidade ou setor de outro cliente rejeitado pelo banco | `cadastros-db.test.ts`, `cadastros-api.test.ts` |
| 3 | Patrimônio e serial únicos por cliente | `cadastros-db.test.ts`, `cadastros-api.test.ts` |
| 4 | Usuário de cliente vê só unidades vinculadas e suas máquinas | `cadastros-db.isolamento.test.ts`, `cadastros-api.isolamento.test.ts`, `cadastros-api.test.ts` |
| 5 | Unidade com máquinas ativas não é desativada | `cadastros-db.test.ts`, `cadastros-api.test.ts`, `apps/web/e2e/cadastros.spec.ts` |
| 6 | Troca de usuário gera `eventos_maquina` com antes e depois | `cadastros-db.test.ts`, `cadastros-api.test.ts`, `cadastros.spec.ts` |
| 7 | Auditoria sem senha, token ou ID do AnyDesk | `cadastros-db.test.ts` (o banco recusa), `cadastros-api.test.ts` (inclui logs) |
| 8 | Busca respeita a carteira; resultado pelo AnyDesk marcado como sensível | `cadastros-api.isolamento.test.ts`, `cadastros.spec.ts` |
| 9 | Busca em menos de 1 s com 5.000 máquinas | `cadastros-api.test.ts` |
| 10 | Linha com erro não impede as demais; nada gravado antes de confirmar | `importacao.test.ts`, `cadastros.spec.ts` |
| 11 | CNPJ com dígito inválido rejeitado | `cadastros-api.test.ts`, `cadastros.spec.ts` |
| 12 | Ficha sem botão de conexão remota | `cadastros.spec.ts` |
| 13 | Tabelas de histórico sem `UPDATE`/`DELETE` | `cadastros-db.test.ts` |
| 14 | Telas sem rolagem horizontal no celular | `cadastros.spec.ts` (todas as telas, diálogos e resultados de busca) |

Resultado: 22 testes no pacote compartilhado, 153 na API (38 de isolamento), 42 no navegador (celular e desktop). `pnpm audit` sem vulnerabilidades.

## Pendências

- **XLSX:** aguardando a decisão do David sobre `exceljs` ou `read-excel-file` (seção "Dependência nova"). Hoje a importação aceita só CSV.
- **Registro de acessos de leitura:** o CLAUDE.md §5 pede que acessos a dados de cliente sejam auditados. Ainda não há registro de leitura (por exemplo, abrir a ficha da máquina ou ver o ID do AnyDesk). Precisa de decisão: quais leituras registrar e novas ações em `auditoria`.
- **Cliente pessoa física:** só há CNPJ. Avaliar CPF.
- **Mapeamento da exportação do GLPI** para a importação.
- **Etapa 5:** indicar na ficha a origem (manual ou agente) de sistema operacional e IP.
- **Técnico cadastrando máquina:** revisar depois do uso real.
- **Importação por quem só tem carteira:** se um código já existe num cliente que a pessoa não vê, a importação inteira falha com "Já existe um cliente com este código". Só afeta permissões individuais fora dos perfis padrão.

### 2026-10-16: XLSX resolvido na etapa 3
- Decisão do David: `read-excel-file` 9.3.12, no lugar do exceljs. Implementado com os limites pedidos (5 MB, 5.000 linhas, 50 MB descompactados). Detalhes em `docs/etapa-3.md`.
