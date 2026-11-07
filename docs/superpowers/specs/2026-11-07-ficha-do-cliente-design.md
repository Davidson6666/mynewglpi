# Ficha do cliente (design)

Data: 2026-11-07. Pedido do David ("criar uma ficha do cliente ao lado de Máquinas, com todos esses tópicos da ficha de papel", "tudo o que tiver na ficha, senha, tudo", "adicionar campo novo ou repetir campo, tem empresa com 3 roteadores", "exportar e importar, PDF, planilha", "deixa pronto para usar a API do Bling"). Aprovado por ele: jeito misto de guardar, senhas guardadas, permissões abaixo, Bling só leitura.

## Intenção

A equipe preenche hoje uma ficha de papel por cliente (dados gerais, contatos-chave, ativos de rede e infraestrutura). O David e o gestor querem essa ficha dentro do sistema, para se localizar: onde está o roteador, qual o IP, quem é o contato, qual a senha. As mesmas informações já existem no Bling; por isso exportar, corrigir fora do sistema, importar de volta e, mais tarde, puxar o cadastro do Bling.

## Objetivos

- Aba **Ficha do cliente** ao lado de Máquinas, só para a equipe (o portal do cliente nunca alcança).
- Seção 1, dados gerais: o que o cliente já tem (razão social, nome fantasia, CNPJ, endereço) mais **inscrição estadual, telefone principal, horário de funcionamento, data do cadastro e técnico responsável**.
- Seção 2, contatos-chave: lista (função, nome, e-mail, telefone), com "Adicionar contato".
- Seção 3, ativos de rede e infraestrutura: lista (tipo, nome do item, marca/modelo, IP/acesso local, usuário, **senha**, observações/porta), com "Adicionar ativo". Tipos: roteador/gateway, link de internet, switch, access point/Wi-Fi, servidor/NAS, nobreak/filtro de linha, outro.
- **Campos extras** com rótulo e valor livres, em qualquer contato, ativo ou na ficha toda; cada campo extra pode ser marcado como **secreto** (guardado como a senha).
- Exportar em **planilha (.xlsx)** e **PDF**; importar a planilha de volta, com revisão antes de salvar.
- Conector do **Bling** pronto, desligado até haver chaves.

## Não objetivos

- Reimportar PDF (leitura de PDF editado não é confiável). O PDF só exporta.
- Escrever no Bling. Só leitura, e só cadastro de contato (nunca pedido, nota fiscal ou valor).
- Ficha por unidade. É por cliente (as unidades continuam no cadastro).
- Histórico versão a versão da ficha. A auditoria diz quem mudou, sem os valores.

## Restrições e decisões sobre segurança (David, 2026-11-07)

- **Senhas guardadas**, por decisão dele ("fica com o meu chefe"). Isto amplia a regra do CLAUDE.md (que só proíbe senha de acesso remoto do AnyDesk). Registrar no CLAUDE.md.
- **Criptografia em repouso:** AES-256-GCM, com a chave em `SEGREDOS_CHAVE` (variável de ambiente, 32 bytes base64url, nunca no código). Sem a chave, a ficha funciona sem senhas e as rotas de senha respondem "indisponível".
- **O banco esconde a senha de quem não pode:** a aplicação não tem `SELECT` na coluna cifrada; escreve e lê por funções do banco que conferem a permissão e a visibilidade do cliente (o mesmo padrão das colunas de token do agente). A tela recebe só `temSenha`.
- **Permissões novas:** `editar_ficha_cliente` (admin, gestor, técnico e técnico com acesso amplo) e `ver_senhas_da_ficha` (admin e gestor; a lista da equipe inclui sozinha). Ver a ficha: quem vê o cliente (técnico só da carteira, por RLS). Técnico **não** vê nem grava senha.
- **Auditoria:** `ficha_alterada` (só nomes de seção, nunca valores), `ficha_senha_vista` (qual item, nunca o valor), `ficha_exportada` (formato e se levou senhas), `ficha_importada`. Exportar com senhas só para quem tem `ver_senhas_da_ficha`, marcando uma caixa; o arquivo sai em texto puro (aviso na tela).
- **Dados pessoais** (nome, e-mail e telefone de contatos) entram na exportação e na exclusão sob pedido da LGPD (`docs/retencao.md`, `docs/lgpd`): a ficha não tem prazo automático: a equipe apaga um contato editando a ficha (pendência de retenção em `docs/retencao.md`).

## Abordagens consideradas

1. Tudo genérico (pares rótulo/valor): livre demais, sem validação, frágil para exportar e para o Bling.
2. Tudo fixo (uma coluna por campo): validado, mas segundo roteador ou campo novo exige mudar o sistema.
3. **Misto (escolhida):** colunas fixas na seção 1; listas com "Adicionar" para contatos e ativos; campos extras livres. Valida o padrão e continua flexível.

## Desenho

**Tabelas (migração 0057), todas com `cliente_id`, RLS (`app_eh_equipe()` e cliente visível) e chave composta para o mesmo cliente:**
- `ficha_cliente` (um por cliente): `inscricao_estadual`, `telefone_principal`, `horario_funcionamento`, `data_cadastro`, `tecnico_responsavel`, `atualizado_em`, `atualizado_por_id`.
- `ficha_contatos`: `funcao`, `nome`, `email`, `telefone`, `posicao`.
- `ficha_ativos`: `tipo`, `nome`, `marca_modelo`, `ip_acesso`, `usuario`, `senha_cifrada` (sem `SELECT` para a aplicação), `tem_senha` (coluna gerada, legível), `observacoes`, `posicao`.
- `ficha_campos_extras`: `escopo` (`geral`, `contato` ou `ativo`), `contato_id`/`ativo_id` (um só, conforme o escopo), `rotulo`, `valor`, `secreto`, `valor_cifrado` (sem `SELECT`), `posicao`.
- Limites: 50 contatos, 100 ativos, 300 campos extras por cliente; textos de 1 a 300 caracteres (observações até 2000).

**API (equipe):**
- `GET /api/clientes/:id/ficha`: documento completo, senhas só como `temSenha`.
- `PUT /api/clientes/:id/ficha`: grava o documento inteiro numa transação (itens com `id` são atualizados, sem `id` criados, ausentes apagados). Cada senha vem como `senha`: ausente = mantém, `null` = apaga, texto = grava (só com `ver_senhas_da_ficha`, senão 403). Trava otimista por `atualizadoEm` (409 se mudou).
- `POST /api/clientes/:id/ficha/itens/:itemId/senha`: mostra uma senha (auditado, só com `ver_senhas_da_ficha`).
- `GET /api/clientes/:id/ficha/exportar?formato=xlsx|pdf&senhas=0|1`.
- `POST /api/clientes/:id/ficha/importar` (multipart `.xlsx`): lê, valida e devolve o **documento proposto**; não grava. A tela o abre no formulário para revisão e o usuário salva pelo `PUT`. A importação não muda razão social, nome fantasia, CNPJ nem endereço (isso é do cadastro do cliente e do Bling).
- Planilha escrita à mão (OOXML mínimo com `fflate`, que já é dependência), sem biblioteca nova; lida com `read-excel-file` (já aprovada) e com a mesma proteção contra zip bomb da importação. Folhas: "Dados gerais", "Contatos", "Ativos de rede", "Campos extras". Uma célula de texto nunca vira fórmula.
- PDF com `pdfkit` (mesma técnica dos relatórios e orçamentos), no formato da ficha de papel; sem senhas, a menos que pedido e permitido.

**Bling (`apps/api/src/bling`, desligado por padrão):**
- Variáveis: `BLING_ATIVO` (padrão `false`), `BLING_CLIENT_ID`, `BLING_CLIENT_SECRET`, `BLING_REDIRECT_URI`.
- OAuth 2.0 só com código de autorização: o administrador (`gerenciar_configuracoes`) toca em "Conectar ao Bling"; a API redireciona com `state` assinado, recebe o código (vale 30 segundos), troca por token com as credenciais no cabeçalho Basic, e guarda os tokens **cifrados** (`SEGREDOS_CHAVE`) numa tabela de uma linha. O token de renovação dura 30 dias e é renovado a cada uso. Limite do Bling: 3 requisições por segundo, com fila e espera.
- Consulta por CNPJ de um cliente: devolve razão social, fantasia, CNPJ, IE, endereço, telefone e e-mail do contato do Bling como **proposta**; a equipe revê e aplica pela edição do cliente e da ficha. Nunca grava no Bling.
- **Não provado contra o Bling de verdade** (precisa do aplicativo criado por ele e das chaves). Testado com um Bling falso; os nomes dos campos da resposta seguem a documentação v3 e devem ser conferidos na primeira conexão.

**Tela:** aba "Ficha do cliente" (formulário em seções, botões "Adicionar contato", "Adicionar ativo", "Adicionar campo", senha escondida com "Mostrar", "Exportar" com opções, "Importar planilha", "Salvar"). Linguagem de tarefa, sem rolagem horizontal no celular, modo escuro.

## O que fica para quem constrói

Textos exatos dos rótulos, layout do PDF, ordem das colunas da planilha, mensagens de erro.
