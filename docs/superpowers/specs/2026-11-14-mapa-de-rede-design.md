# Mapa de rede por unidade (design curto)

Data: 2026-11-14. Pedido do David: "mapa de rede por unidade: quais equipamentos estão em qual setor, com a ficha de rede que já existe", como **lista organizada** (não desenho). Aprovado por ele: aba nova "Rede" e dois campos opcionais no equipamento da ficha.

## Intenção

A equipe quer ver, por cliente, onde está cada coisa da rede: em cada unidade e setor, quais máquinas (com IP, cabo ou Wi-Fi, online) e quais equipamentos de rede (roteador, switch, access point, servidor/NAS). E quer ser avisada do que está errado, usando só o que o agente já manda.

## Decisões (David ou minhas, marcadas)

- **Aba "Rede"** no cliente, só da equipe (David). Sem permissão nova: vale quem já enxerga o cliente (técnico, só a carteira, por RLS).
- **Equipamento ganha unidade e setor opcionais** (David): colunas `unidade_id` e `setor_id` em `ficha_ativos`, com chave composta para o MESMO cliente; setor exige unidade. Sem local = bloco "Sem local definido". Na planilha da ficha o local não entra (minha decisão): importar nunca apaga o local, porque um campo ausente no documento significa "manter".
- **Só o IP principal da máquina** (`ip_interno`) entra nas comparações (minha): máquinas têm adaptadores virtuais (VirtualBox, VPN) com IPs iguais entre PCs; usar todos geraria falso alarme.
- **Avisos** (minhas definições), só de máquinas ativas e aprovadas:
  - `ip_repetido`: o mesmo IP principal em duas ou mais máquinas **da mesma unidade** (duas unidades podem usar a mesma faixa).
  - `ip_igual_a_equipamento`: o IP de uma máquina é o mesmo de um equipamento da ficha **da mesma unidade** (o primeiro IPv4 escrito em "IP / acesso local"; equipamento sem unidade não entra).
  - `sem_ip`: máquina com agente e sem IP principal.
  - `fora_da_faixa`: dentro de uma unidade com pelo menos 3 máquinas com IP, a faixa mais comum (os 3 primeiros números) cobre 60% ou mais, e a máquina está em outra faixa. IP `169.254.x.x` conta como fora da faixa.
- **Máquinas sem setor** aparecem em "Sem setor" da unidade (já é assim na lista de máquinas).
- Sem coleta nova no agente, sem permissão nova.

## Não objetivos

- Desenho com caixinhas e linhas (a lista é o que se pediu).
- Descobrir sub-rede, gateway ou DHCP (o inventário não traz máscara nem gateway).
- Mexer em IP, em equipamento ou em máquina a partir da aba Rede: ela só mostra e leva para a ficha.

## Desenho

- Banco (migração 0060): `ficha_ativos.unidade_id` e `setor_id` com chaves compostas `(unidade_id, cliente_id)` e `(setor_id, unidade_id, cliente_id)`, `CHECK` de setor com unidade e privilégios de coluna.
- Compartilhado: `unidadeId` e `setorId` no equipamento da ficha (ausente mantém, `null` limpa); função pura `avisosDeRede(...)`.
- API: o documento da ficha leva e grava o local do equipamento (unidade ou setor de outro cliente: 400). `GET /api/clientes/:id/rede` devolve unidades, setores, máquinas, equipamentos, "sem local" e avisos.
- Tela: aba "Rede" (avisos no topo, depois unidade, setor, máquinas e equipamentos); na ficha, duas listas "Unidade" e "Setor" em cada equipamento.
