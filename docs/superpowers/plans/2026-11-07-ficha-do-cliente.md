# Ficha do cliente: plano de implementação

> Execução: `superpowers:executing-plans` (inline). Cada tarefa começa por teste que falha. Commits pequenos em inglês.

**Objetivo:** aba "Ficha do cliente" (dados gerais, contatos, ativos de rede, campos extras, senhas cifradas), exportar/importar planilha e PDF, conector do Bling pronto e desligado.

**Desenho:** `docs/superpowers/specs/2026-11-07-ficha-do-cliente-design.md`.

## Restrições globais

- Senhas e campos secretos: AES-256-GCM com `SEGREDOS_CHAVE`; a aplicação não lê a coluna cifrada, só funções do banco (permissão `ver_senhas_da_ficha` + cliente visível).
- Permissões novas: `editar_ficha_cliente` (admin, gestor, técnico, técnico amplo), `ver_senhas_da_ficha` (admin, gestor).
- Auditoria nunca leva valor de senha, de campo secreto nem dado de contato.
- Sem dependência nova. Rodar os testes de isolamento antes de concluir; `/security-review` ao fim.
- Interface em português, sem rolagem horizontal no celular, modo escuro.

## Revisão (casos fáceis de esquecer, cada um com teste na tarefa dona)

1. Técnico de outra carteira pede a ficha por ID: 404. (T2, T3)
2. Técnico tenta gravar senha: 403, e a ficha dele nunca traz senha. (T3)
3. `PUT` com `senha` ausente mantém a senha; `null` apaga. (T3)
4. Dois usuários salvam a ficha ao mesmo tempo: o segundo recebe 409. (T3)
5. Célula da planilha começando com `=`: não vira fórmula no arquivo exportado nem na leitura. (T4)
6. Planilha com folha ou coluna faltando, linhas demais ou arquivo que não é xlsx: erro claro, nada gravado. (T4)

## T1. Compartilhado

**Arquivos:** criar `packages/shared/src/ficha-cliente.ts` (+ `.test.ts`); editar `permissoes.ts`, `permissoes.test.ts`, `auditoria.ts`, `index.ts`.

**Produz:** `TIPOS_ATIVO_FICHA`, `ROTULO_TIPO_ATIVO`, `LIMITES_FICHA`, `fichaSchema` (documento de entrada do `PUT`), tipos `FichaCliente`, `FichaContato`, `FichaAtivo`, `FichaCampoExtra`; permissões `editar_ficha_cliente` e `ver_senhas_da_ficha` (rótulos; técnico recebe só a primeira); ações de auditoria `ficha_alterada`, `ficha_senha_vista`, `ficha_exportada`, `ficha_importada`, `bling_conectado`, `bling_consultado`; `'ficha_senha'` em `CAMPOS_SENSIVEIS`.

**Testes:** o schema recusa texto vazio e acima do limite, tipo de ativo desconhecido, mais de 50 contatos/100 ativos/300 extras, campo extra com os dois alvos; aceita `senha: null`; perfis: técnico tem `editar_ficha_cliente` e não tem `ver_senhas_da_ficha`; gestor e admin têm as duas.

## T2. Banco (migração 0057)

**Arquivos:** `apps/api/drizzle/0057_ficha_do_cliente.sql` (+ journal), `apps/api/src/db/schema.ts`, `apps/api/test/ficha-banco.test.ts`, `apps/api/test/ficha.isolamento.test.ts`.

**Faz:** quatro tabelas do desenho com RLS (equipe e cliente visível), chaves compostas, limites em `CHECK`; `senha_cifrada` e `valor_cifrado` sem `SELECT` para `glpi_app`; `tem_senha` gerada; funções `ficha_senha_definir(tabela, item, cifrado)` e `ficha_senha_ler(tabela, item)` que exigem `ver_senhas_da_ficha` e cliente visível; novos valores de `acao_auditoria` e `ALTER TYPE`.

**Testes:** a aplicação não consegue `select senha_cifrada`; o técnico da carteira lê a linha mas `ficha_senha_ler` dá `42501`; gestor lê o cifrado; cliente de outro cadastro (técnico fora da carteira) não vê nem altera linha (isolamento); usuário de cliente do portal não vê nada; campo extra com dois alvos recusado pelo banco; permissões semeadas.

## T3. API da ficha

**Arquivos:** `apps/api/src/ficha/rotas.ts` e `servico.ts`, `config.ts` (`SEGREDOS_CHAVE`), `app.ts`, testes `ficha-api.test.ts`, `rotas-limite.test.ts`.

**Faz:** `GET`/`PUT /api/clientes/:id/ficha`, `POST .../itens/:itemId/senha`; trava otimista por `atualizadoEm`; cifra e decifra com `cifrar`/`decifrar` de `seguranca/tokens.ts`; sem `SEGREDOS_CHAVE`, as rotas de senha respondem 503; auditoria sem valores.

**Testes:** os da Revisão 1 a 4; `PUT` cria, atualiza e apaga itens por `id`; segundo roteador adicionado; campo extra secreto some da resposta e volta pela rota de senha; auditoria registra `ficha_alterada`/`ficha_senha_vista` sem valor.

## T4. Exportar e importar

**Arquivos:** `apps/api/src/ficha/xlsx.ts` (escrita OOXML com `fflate`), `leitura-xlsx.ts`, `pdf.ts`, rotas em `ficha/rotas.ts`, testes `ficha-xlsx.test.ts`, `ficha-exportar.test.ts`.

**Faz:** `GET .../exportar?formato=&senhas=`, `POST .../importar` (devolve o documento proposto, não grava), reaproveitando a proteção de `importacao/leitura.ts`.

**Testes:** exportar e importar de volta devolve o mesmo documento (ida e volta); a Revisão 5 e 6; exportar com senhas só com `ver_senhas_da_ficha` (senão 403) e auditado; PDF abre e não leva senha por padrão nem IP indevido de outro cliente.

## T5. Tela

**Arquivos:** `apps/web/src/components/ficha/*`, `apps/web/src/paginas/cliente.tsx`, `apps/web/src/lib/ficha.ts`, `apps/web/e2e/ficha-do-cliente.spec.ts`.

**Faz:** aba "Ficha do cliente"; seções; "Adicionar contato/ativo/campo"; senha escondida com "Mostrar"; exportar; importar com revisão; salvar com aviso de conflito.

**Testes (e2e, celular e desktop):** preencher e salvar; adicionar segundo roteador; técnico não vê o campo de senha; gestor mostra a senha; exportar baixa arquivo; sem rolagem horizontal.

## T6. Conector do Bling

**Arquivos:** `apps/api/src/bling/*` (cliente HTTP injetável, fila de 3 requisições por segundo, OAuth, tokens cifrados), migração 0058 (tabela de uma linha), `config.ts`, rotas `GET /api/bling/conectar`, `GET /api/bling/retorno`, `POST /api/clientes/:id/bling/consultar`, tela em Configurações, testes `bling-*.test.ts` com Bling falso.

**Testes:** desligado, tudo responde "indisponível"; `state` inválido é recusado; troca de código guarda tokens cifrados; token expirado renova uma vez; consulta por CNPJ devolve só os campos de cadastro; nunca há chamada de escrita; limite de 3 por segundo.

## T7. Fecho

Documentos (`CLAUDE.md`, `docs/glossario.md`, `docs/rotas.md`, `docs/progresso.md`, `README.md`, `.env.example`, `render.yaml`, `docs/hospedagem-render.md`), `/security-review`, suíte completa e e2e.
