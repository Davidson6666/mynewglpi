# Alertas da frota: queda em massa (frente 2, parte A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O sistema avisa a equipe no Telegram quando muitas máquinas param de responder de uma vez (geral ou num cliente), começando em modo simulado, com os textos mostrados ao David antes de qualquer envio real.

**Architecture:** Uma função pura em `packages/shared` decide se houve queda, comparando duas amostras de máquinas online (agora e 15 min antes). A tarefa agendada que já roda a cada minuto em `executarTarefas` grava uma amostra por minuto, chama a função e envia o texto pelo `Telegram` que já existe (que já devolve `'simulado'` enquanto `TELEGRAM_ENVIO_ATIVO` estiver `false`). Cada alerta, enviado ou simulado, fica numa tabela só de inserção, que também serve para não repetir o mesmo aviso antes de 1 hora.

**Tech Stack:** TypeScript (estrito), Vitest, Drizzle ORM, PostgreSQL com RLS, Fastify (sem rota nova).

**Spec:** `docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md` (seção "2. Alertas", primeiro item). Parte B (`deploy/scripts/vigia.sh` por cron e o monitor UptimeRobot) fica para um plano separado.

## Global Constraints

- Limiar geral: queda quando **≥ 10** máquinas e **≥ 20%** das que estavam online 15 min antes param de responder em 15 min.
- Limiar por cliente: **≥ 5** máquinas e **≥ 80%** das que estavam online desse cliente.
- Repetição: o mesmo alerta (mesma chave) não é enviado de novo antes de **1 hora**.
- Nenhum aviso leva descrição de chamado, texto de evento, nome de usuário ou dado de cliente além do **nome do cliente**. Só contagem, nome do cliente e link para o sistema.
- Tabelas novas: só inserção (a aplicação não tem `UPDATE` nem `DELETE`).
- Textos da interface e das mensagens em português do Brasil; código e comentários em inglês.
- Envio real só com `TELEGRAM_ENVIO_ATIVO=true`, decisão do David. Este plano não liga esse interruptor.
- Nada deste plano exige versão nova do agente.

## Review Focus

- Amostra ausente (a API reiniciou ou a tarefa falhou no meio): não pode gerar queda falsa nem silenciar uma queda real. Esperado: a comparação só roda com duas amostras de intervalo próximo ao esperado; senão, não alerta e registra o motivo.
- Cliente com 1 ou 2 máquinas que param: não alerta por cliente (exige ≥ 5). Esperado: nenhum alerta.
- Telegram fora do ar: o alerta não some e não é duplicado. Esperado: registrado como `falhou`, nova tentativa no próximo minuto, sem duplicar o `enviado`.
- Sistema sem nenhuma máquina online: divisão por zero. Esperado: nenhum alerta, sem erro.
- Texto do alerta com nome de cliente contendo caractere especial ou HTML: o texto sai literal, sem quebrar a mensagem. Esperado: o nome aparece como digitado.

## File Structure

- Create: `packages/shared/src/alertas-frota.ts`: função pura `decidirQuedaEmMassa` e `textoDoAlerta`. Uma responsabilidade: a regra e o texto.
- Create: `packages/shared/src/alertas-frota.test.ts`: testes da regra e do texto.
- Modify: `packages/shared/src/index.ts`: exporta o novo módulo (seguir o padrão de `frota.ts`).
- Create: `apps/api/src/db/migrations/<próximo número>_alertas_da_frota.sql` (confirmar a pasta de migrações e o último número antes de criar; hoje o último é `0069`).
- Modify: `apps/api/src/db/schema.ts`: tabelas `frotaAmostras` e `alertasDaFrota`.
- Create: `apps/api/src/frota/vigia-queda.ts`: `vigiarQuedaEmMassa(d)`, chamada pela tarefa agendada.
- Create: `apps/api/src/frota/vigia-queda.test.ts`: teste de integração com banco e `TelegramFalso`.
- Modify: `apps/api/src/chamados/tarefas.ts` (`executarTarefas`): chama `vigiarQuedaEmMassa` uma vez por passo, depois do que já existe.
- Modify: `apps/api/src/config.ts`: `FROTA_VIGIA_ATIVO` (`'true' | 'false'`, padrão `'true'`, para desligar o vigia inteiro se der problema) e `APP_URL` já existe.
- Modify: `docs/progresso.md` (registro do que foi feito e pendências) ao fim da etapa.

## Interfaces (fixadas aqui, usadas em mais de uma tarefa)

```ts
// packages/shared/src/alertas-frota.ts
export interface AmostraDaFrota {
  agora: string;                       // ISO
  online: Record<string, number>;      // clienteId -> máquinas online; chave especial TODOS para o total
}
export type TipoDeQueda = 'geral' | 'cliente';
export interface AlertaDeQueda {
  chave: string;                       // 'geral' ou 'cliente:<clienteId>'; base da repetição de 1 h
  tipo: TipoDeQueda;
  clienteNome?: string;                // só no tipo 'cliente'
  estavamOnline: number;
  pararam: number;
  percentual: number;                  // 0-100, uma casa decimal
}
export function decidirQuedaEmMassa(
  antes: AmostraDaFrota,
  agora: AmostraDaFrota,
  nomes: Record<string, string>,       // clienteId -> razão social
): AlertaDeQueda[];
export function textoDoAlerta(a: AlertaDeQueda, appUrl: string): string;
```

## Tasks

### Task 1: Regra de queda (pura)

**Files:**
- Create: `packages/shared/src/alertas-frota.ts`
- Test: `packages/shared/src/alertas-frota.test.ts`

**Interfaces:**
- Consumes: nada (função pura).
- Produces: `decidirQuedaEmMassa`, `AmostraDaFrota`, `AlertaDeQueda` (ver acima).

- [ ] **Step 1: Escrever os testes que falham**

Casos obrigatórios, com os valores exatos da spec:
- `antes` com geral 10 online, `agora` com 7 online: **alerta geral** (pararam 3 de 10 = 30%, mas só 3 < 10: **sem alerta**). Teste de contraexemplo.
- `antes` 20 online, `agora` 15: pararam 5 = 25% ≥ 20% **e** 5 < 10 → **sem alerta**.
- `antes` 50 online, `agora` 39: pararam 11 = 22% → **alerta geral** com `pararam: 11`, `percentual: 22`.
- `antes` 50 online, `agora` 40: pararam 10 = 20% exato → **alerta geral** (limite inclusivo).
- Cliente com `antes` 5 e `agora` 0 (100%): **alerta cliente** com `clienteNome` vindo de `nomes`.
- Cliente com `antes` 5 e `agora` 1 (80%): **alerta cliente** (inclusivo). Com `agora` 2 (60%): nenhum.
- Cliente com 4 máquinas que param (100%): nenhum (exige ≥ 5).
- `antes` com total zero: nenhum alerta, sem erro (sem divisão por zero).

- [ ] **Step 2: Rodar e ver falhar**

Run: `pnpm --filter @glpi/shared test -- alertas-frota`
Expected: FAIL (módulo não existe).

- [ ] **Step 3: Implementar `decidirQuedaEmMassa`**

Uma função; limiares como constantes exportadas no topo (`LIMITE_GERAL_MAQUINAS = 10`, `LIMITE_GERAL_PERCENTUAL = 20`, `LIMITE_CLIENTE_MAQUINAS = 5`, `LIMITE_CLIENTE_PERCENTUAL = 80`). Pararam = `max(0, antes - agora)` por chave. Só considera chave presente em `antes`.

- [ ] **Step 4: Rodar e ver passar**

Run: `pnpm --filter @glpi/shared test -- alertas-frota`
Expected: PASS, todos os casos acima.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/alertas-frota.ts packages/shared/src/alertas-frota.test.ts packages/shared/src/index.ts
git commit -m "feat: pure rule for mass-drop fleet alerts"
```

### Task 2: Texto do alerta

**Files:**
- Modify: `packages/shared/src/alertas-frota.ts`
- Test: `packages/shared/src/alertas-frota.test.ts`

**Interfaces:**
- Consumes: `AlertaDeQueda` (Task 1).
- Produces: `textoDoAlerta(a, appUrl)`.

- [ ] **Step 1: Testes que falham**

- Geral: o texto contém `pararam` e `estavamOnline`, o percentual com vírgula decimal (`22,0%`), a palavra `Frota` e o link `appUrl + '/frota'`.
- Cliente: contém o `clienteNome` exatamente como recebido.
- Nenhum texto contém `descricao`, `titulo` ou `usuario` (teste de vazamento: o texto é montado só com os campos de `AlertaDeQueda`, então a asserção é que a saída bate com um formato fixo).

- [ ] **Step 2: Rodar e ver falhar**

Run: `pnpm --filter @glpi/shared test -- alertas-frota`
Expected: FAIL nos casos de texto.

- [ ] **Step 3: Implementar `textoDoAlerta`**

Duas linhas de texto fixo em português, sem HTML (o envio usa texto simples). Formato:
`Queda na frota: X de Y máquinas pararam de responder em 15 min (Z%).` e, para cliente, `Cliente <nome>: ...`. Link na última linha.

- [ ] **Step 4: Rodar e ver passar**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/alertas-frota.ts packages/shared/src/alertas-frota.test.ts
git commit -m "feat: text of the fleet drop alert, counts and client name only"
```

### Task 3: Tabelas de amostra e de alerta (migração)

**Files:**
- Create: migração `apps/api/src/db/migrations/<número>_alertas_da_frota.sql` (confirmar o próximo número)
- Modify: `apps/api/src/db/schema.ts`
- Test: os testes de migração e de RLS já existentes do projeto (rodar a suíte; não criar teste novo aqui).

**Interfaces:**
- Consumes: nada.
- Produces: `frotaAmostras` (`id`, `agora timestamptz`, `online jsonb` com `{ clienteId: n, TODOS: n }`) e `alertasDaFrota` (`id`, `chave text`, `tipo text`, `texto text`, `modo text` in `('simulado','enviado','falhou')`, `criadoEm timestamptz`, `motivoFalha text null` com código curto, nunca a mensagem da API).

- [ ] **Step 1: Confirmar convenções**

Ler uma migração recente (`0069_leitura_de_ajustes_completa.sql`) e como as tabelas de sistema sem cliente são tratadas. **Decisão em aberto (ver fim do plano):** `frota_amostras` e `alertas_da_frota` não são tabelas de cliente; o padrão do CLAUDE.md pede `cliente_id` em toda tabela de negócio. Propor RLS só para o papel de sistema e confirmar com o David antes de criar.

- [ ] **Step 2: Escrever a migração**

Criar as duas tabelas; `GRANT` só `SELECT, INSERT` para o papel da aplicação; `REVOKE UPDATE, DELETE`. Índice em `alertas_da_frota (chave, criado_em desc)`.

- [ ] **Step 3: Espelhar no `schema.ts`**

Drizzle com os mesmos nomes; tipos `timestamp` com timezone.

- [ ] **Step 4: Rodar a suíte completa de migração**

Run: `pnpm test:rapido` e, antes do commit, `pnpm test`
Expected: PASS, sem regressão.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/db
git commit -m "feat: insert-only tables for fleet samples and drop alerts"
```

### Task 4: Vigia de queda (integração)

**Files:**
- Create: `apps/api/src/frota/vigia-queda.ts`
- Create: `apps/api/src/frota/vigia-queda.test.ts`
- Modify: `apps/api/src/chamados/tarefas.ts` (`executarTarefas`, uma linha de chamada depois das tarefas atuais, com `try/catch` próprio para que uma falha do vigia não derrube as outras tarefas)
- Modify: `apps/api/src/config.ts` (`FROTA_VIGIA_ATIVO`)

**Interfaces:**
- Consumes: `decidirQuedaEmMassa`, `textoDoAlerta` (Tasks 1-2); tabelas (Task 3); `Telegram` de `apps/api/src/chamados/telegram.ts`.
- Produces: `vigiarQuedaEmMassa(d: { db: Db; telegram: Telegram; appUrl: string; agora: Date }): Promise<void>`.

- [ ] **Step 1: Teste de integração que falha**

Casos, com `TelegramFalso`:
- Duas amostras com queda geral de 22% (50 → 39), `agora` após 15 min: uma linha em `alertas_da_frota` com `modo: 'simulado'` (porque `TelegramFalso` devolve `'enviado'`, o teste usa `'enviado'`) e uma mensagem em `telegram.mensagens`.
- Mesmo alerta de novo em 30 min: **nenhuma** nova linha. Em 61 min: nova linha.
- Telegram falha uma vez (`falharProximas = 1`): linha `modo: 'falhou'` com `motivoFalha: 'http_502'`; no próximo minuto, linha `enviado` (sem duplicar o `enviado`).
- Amostra ausente de 15 min (só existe de 3 min atrás): nenhum alerta; nenhuma linha.
- `FROTA_VIGIA_ATIVO = 'false'`: nada é gravado nem enviado.
- Isolamento: queda no cliente A **não** entra no texto do alerta do cliente B, e um técnico/usuário de outro cliente não lê as tabelas (teste de RLS do projeto, como os outros de isolamento).

- [ ] **Step 2: Rodar e ver falhar**

Run: `pnpm --filter @glpi/api test -- vigia-queda`
Expected: FAIL.

- [ ] **Step 3: Implementar**

Fluxo: gravar amostra (todas as máquinas ativas e com agente, contando `estadoDoAgente(...) === 'online'`, por cliente e total); buscar a amostra mais antiga de no mínimo 14 e no máximo 16 min atrás (faixa, não igualdade); se não houver, parar; chamar `decidirQuedaEmMassa`; para cada alerta, ver a última linha da `chave` na última hora: se houver `enviado` ou `simulado`, pular; senão enviar pelo `telegram` e gravar `enviado`/`simulado` ou `falhou` com código curto (`err.codigo` se `ErroTelegram`, senão `'erro'`). Nunca gravar a mensagem de erro.

- [ ] **Step 4: Rodar e ver passar**

Run: `pnpm --filter @glpi/api test -- vigia-queda`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/frota apps/api/src/chamados/tarefas.ts apps/api/src/config.ts
git commit -m "feat: fleet mass-drop watcher with 1 h repeat guard and failure records"
```

### Task 5: Ensaio dos textos (sem envio real)

**Files:**
- Nenhum arquivo novo. Rodar a consulta abaixo e mostrar a saída ao David.

**Interfaces:**
- Consumes: tabela `alertas_da_frota` (Task 3) preenchida pelo vigia (Task 4).

- [ ] **Step 1: Gerar exemplos no banco de teste**

Rodar o teste de integração da Task 4 com `DEBUG_TEXTOS=1` (só se a implementação já expuser o log; senão, usar a própria fixture) e colar os textos gerados.

- [ ] **Step 2: Mostrar ao David**

Entregar os dois textos (geral e cliente). **Parar aqui.** Não ligar `TELEGRAM_ENVIO_ATIVO`. Esperar o aval por escrito.

- [ ] **Step 3: Sem commit** (nada mudou no repositório).

### Task 6: Verificação final e registro

**Files:**
- Modify: `docs/progresso.md`

- [ ] **Step 1: Suíte completa**

Run: `pnpm test` (inclui isolamento). Expected: tudo verde, sem `skip` novo.

- [ ] **Step 2: Revisão de segurança**

Rodar `/security-review` no diff (CLAUDE.md seção 1: a mudança toca a comunicação com o Telegram e a leitura de dados da frota). Corrigir o que aparecer.

- [ ] **Step 3: Registrar**

Em `docs/progresso.md`: o que foi feito, a decisão do modo simulado, a pendência de ligar `TELEGRAM_ENVIO_ATIVO` (David) e a parte B (vigia do servidor e UptimeRobot) como próximo plano.

- [ ] **Step 4: Commit**

```bash
git add docs/progresso.md
git commit -m "docs: record fleet drop alerts (simulated mode)"
```

---

## Decisões em aberto (David decide antes da Task 3)

1. **Tabelas sem `cliente_id`:** `frota_amostras` e `alertas_da_frota` guardam contagens e ids de cliente, não dados de atendimento. O CLAUDE.md pede `cliente_id` em toda tabela de negócio; proposta: tratar como tabela operacional de sistema, sem acesso pelo portal, só o papel de sistema escreve. Precisa do seu OK (seção 11: mudança de modelo e de isolamento).
2. **Retenção:** amostras por minuto crescem cerca de 1.440 linhas por dia. Proposta: manter 30 dias (valor provisório, configurável), igual ao padrão de inventário.
3. **Interruptor:** `FROTA_VIGIA_ATIVO` padrão `true` (grava e simula) ou `false` (desligado até o ensaio)? Recomendo `true`: em modo simulado o vigia só registra.

## Revisão final do plano

- Cobertura da spec (queda geral, queda por cliente, repetição de 1 h, registro de falha): Tasks 1, 4.
- Pausa automática da frente 1 e vigia do servidor (parte B): fora deste plano, de propósito.
- Tipos e nomes conferidos entre tarefas: `decidirQuedaEmMassa`, `textoDoAlerta`, `AmostraDaFrota`, `AlertaDeQueda`, `vigiarQuedaEmMassa` aparecem iguais em todas as tarefas.
- Proporção: plano curto, sem corpo de código; as assinaturas estão na seção Interfaces.

## Execução

Plano pronto e salvo em `docs/superpowers/plans/2026-12-03-alertas-da-frota.md`. Por favor revise e responda as três decisões em aberto acima. Depois escolha a forma de execução:

- **Subagent-driven:** um subagente por tarefa, com revisão de cada uma. Mais cuidadoso, mais caro.
- **Native:** eu implemento nesta sessão e uma revisão final no branch. Mais barato e rápido.

Recomendo **Native**: as tarefas dependem umas das outras pelas interfaces fixadas aqui, são poucas, e o risco de erro está nas três decisões acima, que você precisa aprovar de qualquer jeito.

