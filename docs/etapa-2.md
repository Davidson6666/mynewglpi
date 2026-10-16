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
