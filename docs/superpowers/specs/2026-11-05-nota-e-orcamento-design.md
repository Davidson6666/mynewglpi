# Nota da máquina e orçamento de melhoria (2026-11-05)

## Por quê

O David viu duas ferramentas (o laudo do Naven Diagnóstico, com nota de 0 a 100, e o Fixyfier) e quer o equivalente no sistema. Esta parte cobre a **nota** e o **orçamento**. A equipe usa a nota para achar as máquinas fracas de cada cliente e priorizar; o orçamento transforma as sugestões da nota em uma proposta de melhoria, guardada no sistema e, quando a equipe quiser, impressa em PDF para mandar ao cliente.

Fora desta parte, em desenhos próprios depois: a coleta nova no agente (saúde do disco, histórico de falhas, Windows Update, TPM e Secure Boot), que entra na mesma regra quando chegar, e os reparos do tipo SFC e DISM, que pedem uma exceção nova na regra do agente.

## Decisões do David

- A nota é **para a equipe** (triagem), não um laudo para o cliente.
- **Regra da nota aprovada** (abaixo).
- **Orçamento interno, guardado no sistema**, com **PDF** para mandar ao cliente. Preço digitado à mão; uma tabela de preços que preenche sozinha fica para depois.
- **Ampliação de escopo:** o CLAUDE.md diz "sem dado financeiro de cliente". Orçamento com preço é dado comercial da loja sobre o cliente; o David decidiu incluir. O CLAUDE.md ganha uma linha registrando isso.
- Abordagens escolhidas: **nota calculada na hora no servidor** e **orçamento guardado no sistema**.

## Abordagens consideradas

- **Nota.** (A, escolhida) calcular no servidor a cada leitura, a partir do último inventário, numa função pura do pacote compartilhado: sempre atual, sem migração, a regra muda e todas as notas mudam juntas. (B) calcular e guardar quando chega inventário: dá histórico e filtro no banco, mas exige recálculo e arrisca nota velha. (C) no navegador: descartada, a regra ficaria duplicada.
- **Orçamento.** (A, escolhida) tabelas próprias, ligadas ao cliente, com RLS e teste de isolamento. (B) montar e copiar sem guardar: descartada, perde o histórico de quem orçou o quê.

## A nota

Função pura `notaDaMaquina(inventario)` em `packages/shared`, com testes de cada regra. Começa em 100, perde pontos, nunca abaixo de 0. Cada ponto perdido vira um **motivo** com uma **sugestão** em português.

| Critério | Condição | Perde | Sugestão |
|---|---|---|---|
| Disco do Windows | tipo `hdd` no disco `C:` | 25 | Trocar o HD por SSD |
| Espaço livre no disco do Windows | abaixo de 10% | 15 | Liberar espaço ou trocar por um disco maior |
| | de 10% a 20% | 5 | |
| Memória | menos de 4 GB | 30 | Aumentar para 8 GB ou 16 GB |
| | exatamente 4 GB | 20 | |
| | mais de 4 GB e até 8 GB | 5 | |
| Windows | 7, 8 ou 8.1 | 30 | Atualizar para Windows 11 ou trocar a máquina |
| | 10 (suporte encerrado em outubro de 2025) | 15 | |
| Antivírus | `nao_monitorado` | 20 | Instalar ou ativar o antivírus |
| | `atencao` | 10 | Atualizar o antivírus |
| Idade | data da BIOS com mais de 8 anos | 5 | Avaliar a troca do equipamento |

Faixas: **80 a 100 Bom**, **50 a 79 Atenção**, **0 a 49 Precisa de cuidado**, com as cores de status do sistema. Dado ausente (sem inventário, antivírus `desconhecido`, data da BIOS ilegível) **não perde ponto**: aparece como "sem informação". Máquina sem agente não tem nota.

**Onde aparece:** coluna "Nota" na lista de máquinas do cliente (ordenável, piores primeiro); na ficha, a nota, a faixa e a lista de motivos com sugestões; e uma visão "Máquinas que mais precisam de atenção" por cliente.

## O orçamento

- **Modelo (proposta):** `orcamentos` (cliente_id, número sequencial por cliente, status, validade, observações, total, criado_por, datas) e `orcamento_itens` (orcamento_id, cliente_id, maquina_id opcional, descrição, quantidade, valor unitário). Toda tabela com `cliente_id` e RLS como as demais. Não é tabela de histórico: o orçamento é editável enquanto for rascunho.
- **Status:** rascunho, enviado ao cliente, aprovado, recusado. Mudança de status entra na auditoria.
- **Criar:** botão "Fazer orçamento" na ficha da máquina e na barra das máquinas marcadas na lista do cliente. Os itens nascem das sugestões da nota de cada máquina; a equipe edita descrição, quantidade e valor, apaga e acrescenta itens.
- **PDF:** cabeçalho "Cybertec", cliente, número e data do orçamento, validade (padrão 15 dias, editável), itens com valores, total e observações. Por máquina, o nome e o motivo da sugestão (por exemplo "HD mecânico: trocar por SSD"). **Nunca** sai no PDF dado interno: IP, usuário atual, ID do AnyDesk, serial. Mesma técnica do PDF de relatórios (`apps/api/src/relatorios/pdf.ts`, fonte embutida, sem link e sem script). Gerar o PDF entra na auditoria.

## Permissões (aprovado pelo David em 2026-11-05)

Proposta: permissão nova `fazer_orcamentos`, padrão para admin, gestor e técnico. O técnico só orça clientes da carteira (a RLS já garante). O cliente do portal nunca vê orçamento.

## Restrições

- Isolamento entre clientes com RLS e testes de isolamento obrigatórios para as tabelas novas.
- Mensagens em português, sem rolagem horizontal no celular, botões com linguagem de tarefa.
- Nada muda no agente nesta parte.

## O que fica para quem constrói

O texto exato de cada sugestão, a leitura do formato da data da BIOS, o layout do PDF e o número máximo de máquinas por orçamento.
