# Relatório da máquina: análise de upgrade e veredito (design)

Data: 2026-11-14. Pedido do David: o relatório (a nota) deve ir além de pontuar. Deve dizer o que dá para melhorar em cada máquina, se vale a pena trocar peça ou trocar a máquina, e quanto custa, com a confiança de cada recomendação. Aprovou os campos novos e as sugestões, e pediu descrições detalhadas.

## Intenção

O técnico (e, numa versão simples, o cliente) entende em um relatório: o estado da máquina, o que é possível trocar, o que não é, o que recomendar, quanto custa aproximadamente e o que precisa ser conferido no local. Quando o dado não existe, o relatório diz que não existe. Nunca chuta.

## Decisões

- **Dados novos vêm do agente**, numa versão nova. Cada campo novo entra na lista de campos aprovados (teste `TestOEnvioTemSoOsCamposDaListaAprovada`).
- **Preço (aprovado pelo David em 2026-11-14, "aprovo tudo"):** preço médio de peças e de máquina nova, pesquisado na internet por uma rotina semanal (não sob demanda). A pesquisa leva só o nome da peça ou o modelo, nunca dado de cliente. Para cada item o sistema guarda mínimo, máximo, mediana, número de lojas e a data. Preço fora da curva é descartado antes da média. O relatório mostra "preço médio de N lojas em dd/mm/aaaa"; pesquisa velha ou com poucas lojas baixa a confiança.
- **Fontes:** API oficial primeiro (ex.: Mercado Livre). Raspagem de site de loja: o David confirmou todos os sites (2026-11-14). Antes de codar cada um, checo os termos de uso e o robots.txt daquele site e mostro o resultado; se o termo proibir a coleta, o site fica de fora e eu aviso. A tabela da loja continua como referência de peças que a loja vende.
- **Veredito por máquina** (um só): `upgrade_simples`, `upgrade_com_placa`, `trocar_maquina` ou `vale_a_pena_manter`. Cada um com os motivos em frase.
- **Confiança** por recomendação: alta (todos os dados necessários), média (faltou um campo), baixa (modelo fora da tabela).
- **Limites reconhecidos:** a fonte de alimentação (wattagem) não é lida por software. O relatório manda conferir no local.

## Dados novos (agente)

| Grupo | Campo | Fonte |
|---|---|---|
| Memória | slots totais, slots livres, memória soldada (sim/não), máxima suportada, canais (1 ou 2), velocidade máxima da placa | SMBIOS (tipo 16 e 17), `Win32_PhysicalMemoryArray` |
| Memória | tipo DDR (DDR3, DDR4, DDR5), com fonte indicada (leitura, dedução ou correção manual) | `Win32_PhysicalMemory.SMBIOSMemoryType` |
| Armazenamento | tipo (HDD, SSD SATA, NVMe), slots M.2 livres | `MSFT_PhysicalDisk.MediaType` e `BusType`; SMBIOS |
| Processador | socket (ou `BGA` quando soldado), vídeo integrado (sim, não ou não identificado) | `Win32_Processor.SocketDesignation`; tabela |
| Placa-mãe | chipset, slots PCIe e M.2 livres, data e versão da BIOS, suporte a UEFI | `Win32_BaseBoard`, `Win32_BIOS`, SMBIOS |
| Vídeo | modelo, VRAM, data do driver | `Win32_VideoController` |
| Monitor | fabricante, modelo, serial, resolução nativa, taxa de atualização, tipo de conexão | EDID (`WmiMonitorID`, `WmiMonitorBasicDisplayParams`) |
| Térmica | temperatura do processador e sinal de throttling | executor (WMI), como a leitura de saúde |
| Bateria | desgaste em % | já coletado (capacidade de projeto e atual) |
| Sistema | build, versão e data de fim de suporte (Windows 10 fora de suporte desde 14/10/2025) | já coletado em parte (`sistema.versao`, `instaladoEm`) |

O agente manda os campos novos como `hardware.*` (ou grupo novo, a definir na implementação). Campo que o Windows não souber vai vazio, nunca com valor inventado.

## Dados do sistema (sem coleta nova)

- **Chamados** da máquina nos últimos 6 e 12 meses, por tipo (lentidão, tela azul, disco). Mostra o problema recorrente.
- **Upgrades já feitos** pela loja (registro de eventos da máquina).
- **Garantia** (campo já existe).

## Tabelas de referência (curadas)

- **Processadores:** socket, geração, vídeo integrado, data de lançamento, chipsets compatíveis. Começa com as famílias mais comuns nos clientes atuais. Modelo fora da tabela recebe confiança baixa.
- **Placas-mãe:** chipset, socket, slots de memória e máxima suportada, PCIe, M.2. Mesma regra.
- **Preços:** tabela da loja (peças) e faixas por nível (entrada, intermediária, avançada) para máquina nova.

As tabelas são versionadas no repositório. Erro numa tabela é corrigido por nova versão, com registro de quem mudou e por quê.

## Regras de veredito (primeira versão)

1. **Trocar a máquina** quando: processador soldado (`BGA`) e desempenho insuficiente; ou placa sem socket compatível com processador melhor; ou Windows 10 sem atualização possível e máquina antiga; ou notebook com memória soldada no limite e processador sem troca.
2. **Upgrade com placa** quando: processador compatível com a placa só se trocar a placa (custo de placa + processador + memória, comparado ao preço de máquina nova).
3. **Upgrade simples** quando: falta memória com slot livre; HDD sem troca por SSD; BIOS desatualizada.
4. **Vale a pena manter** quando nenhum problema for encontrado.

Prioridade dos upgrades (ordem de efeito no desempenho): SSD, memória (com canal duplo), processador (se o socket bate), placa de vídeo (só se o uso precisa e o processador não tem vídeo integrado).

## Layout do relatório

**Versão técnica (equipe):**
1. Veredito e confiança, em uma frase.
2. Estado atual (cada grupo com o valor e a fonte do dado).
3. Recomendações em ordem de custo-benefício, cada uma com motivo, preço aproximado e checklist de conferência no local.
4. Dados que faltaram, com o motivo (agente antigo, BGA, modelo fora da tabela).
5. Alertas (Windows 10 sem suporte, BIOS antiga, disco com saúde ruim, bateria, temperatura).

**Versão para o cliente:** frases simples, sem jargão, com o veredito, o custo aproximado e o que o cliente precisa fazer (por exemplo: "use o cabo HDMI do monitor" ou "vale trocar o HD por um SSD").

## Riscos

- Tabelas de processador e placa são sensíveis a erro. Recomendação errada com confiança alta é o pior resultado. Por isso, sem tabela, a confiança cai para baixa.
- Preço desatualizado: o relatório mostra a data da tabela de preços.
- Versão nova do agente precisa chegar em todas as máquinas. Antes disso, as recomendações novas só valem para máquinas com o campo.
- Notebook com dado incompleto recebe veredito "conferir no local", não "trocar a máquina".

## Fora de escopo nesta fase

- Wattagem da fonte.
- Desenho gráfico de slots e conexões (a lista é o que se pediu antes).
- Recomendação de periféricos.

## Pendências para o David

- Confirmar a faixa de preço por nível (entrada, intermediária, avançada) e quem atualiza a tabela.
- Checar termos de uso e robots.txt de cada site antes da implementação (resultado vai ao David).
- Confirmar se a tabela de peças da loja tem as peças que podem ser recomendadas (memória, SSD, processador, placa).
- Decidir a versão do agente que leva esses campos (sugestão: 0.23.0, separada do backup).
