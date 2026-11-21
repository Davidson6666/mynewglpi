# Tela de ajustes no layout da ferramenta de referência (2026-11-21)

Estado: **aprovado pelo David em 2026-11-21** ("sim", com a proposta de confirmar a lista antes de aplicar e aplicar um por vez).

## Por quê

A tela atual tem um botão **Aplicar** e um **Desfazer** por linha. O David quer o layout da ferramenta de referência: colunas por categoria (Essential, Advanced, Customize Preferences), caixinhas para marcar, interruptores para as preferências, e os botões **Run Tweaks** (aplicar os marcados) e **Undo Selected Tweaks** (desfazer os marcados) no rodapé. Só muda a tela e a forma de escolher; o que cada ajuste faz e o que o agente executa não mudam.

## Decisão de segurança (a que o David aprovou)

Aplicar vários de uma vez é mais arriscado numa máquina de cliente. Por isso:

1. **Run Tweaks** abre uma confirmação que **lista todos os ajustes marcados**, com a explicação de cada um e o aviso de reinício quando houver. Nada é enviado antes do "Confirmar".
2. Os marcados vão para a máquina como **pedidos separados**, um por ajuste, na ordem da tela. A máquina aplica um, responde, e só então o próximo é pedido (o servidor já tem o limite de 20 ações por hora por máquina, que vale para isso).
3. Se um falhar, **para ali** e mostra qual falhou. Os que já foram aplicados ficam aplicados e podem ser desfeitos.
4. **Undo Selected Tweaks** segue o mesmo caminho: confirmação com a lista, depois um pedido por ajuste.
5. Ajuste avançado continua pedindo a frase **"sim quero aplicar"** (regra da classe avançada), mesmo marcado em lote.

## Layout

- Cabeçalho com as abas da máquina (como já existe); a aba **Ajustes** tem três colunas no desktop, e uma coluna por vez no celular (sem rolagem horizontal).
- **Essential Tweaks** e **Advanced Tweaks – CAUTION** (coluna da esquerda), **Customize Preferences** (coluna da direita, com interruptores), e **Performance Plans** e **DNS** no fim.
- Cada item: caixinha, nome em português, o estado da máquina (selo pequeno), e um "?" que abre a explicação (o texto que já existe em `EXPLICACAO_AJUSTE`).
- Itens que ainda não têm operação no agente aparecem **desabilitados**, com "em breve" no lugar da caixinha. Isso cobre a lista completa sem fingir que funciona.
- Rodapé fixo: **Run Tweaks** e **Undo Selected Tweaks**, com o contador "N marcados".

## Lista da tela

A lista completa do Christitus (Essential, Advanced, Customize Preferences, Performance Plans, DNS, O&O ShutUp10++, Updates, Config) é catalogada em `docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md`, com a classe e a fase de cada item. Itens excluídos (BitLocker, aviso de RDP, O&O, desativar atualizações, login automático, OpenSSH) **não aparecem** na tela.

## Como se prova

- Teste de tela (Playwright, celular e desktop): as três colunas, as caixinhas, o contador, a confirmação listando os marcados, e que nada é enviado antes do "Confirmar".
- Teste de API: um pedido por ajuste, na ordem, e a parada na primeira falha.
- Teste de regra: nenhum item excluído aparece na tela.
- Prova na máquina de vendas: marcar dois ajustes sem efeito visível, aplicar em lote, conferir o estado, desfazer em lote.

## Fora deste passo

Não muda nenhum ajuste nem o agente. Os itens das fases seguintes continuam desabilitados até as fases existirem.
