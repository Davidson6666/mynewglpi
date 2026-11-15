# Preços de referência: como preencher e como ligar a rotina

Os preços aparecem no relatório de upgrade de cada máquina (aba **Upgrade** da ficha da máquina) e no laudo em PDF. São valores **aproximados**: uma faixa (mínimo, mediano, máximo), o número de lojas e a data. Preço que não existe aparece como "preço ainda não cadastrado". O sistema nunca inventa preço.

## Agora: preencher à mão

1. No menu, abra **Preços** (aparece para quem faz orçamentos: admin, gestor e técnico).
2. Para cada peça, digite o mínimo, o mediano e o máximo em reais (por exemplo `199,90`), o número de lojas que você olhou, e clique em **Salvar**.
3. Comece pelas que mais aparecem: SSD de 480 GB, memória de 8 GB e de 16 GB (DDR3, DDR4 e DDR5), e as faixas de desktop e de notebook novos (entrada e intermediário).

Cada linha mostra quando foi preenchida e se foi à mão. Preencher de novo troca o valor; **Apagar** tira a linha.

## Depois: a rotina semanal (Mercado Livre)

**Ainda não foi construída.** Ficam prontos os lugares onde ela vai entrar:

- Os campos `PRECOS_AUTOMATICOS_ATIVO` (desligado), `MERCADOLIVRE_CLIENT_ID` e `MERCADOLIVRE_CLIENT_SECRET` na configuração da API (`render.yaml` e `.env.example`). Ligar a rotina sem os dois valores faz a API recusar subir, com o nome da variável que falta.
- A tabela de preços (`precos_de_referencia`) já tem a coluna `fonte`: a rotina grava ali o nome dela, e a página mostra "pela rotina".

O que falta para construir a rotina:

1. **Você cria o aplicativo** no Mercado Livre (DevCenter, "Minhas aplicações", com uma Redirect URI HTTPS de teste) e digita o **Client ID** e o **Client Secret** nas variáveis do Render. **Nunca** mande o Client Secret no chat nem o coloque no repositório.
2. **Eu confirmo o limite de consultas da API** (a página oficial de limites não abriu na pesquisa) e, para cada loja (Kabum, Pichau, Terabyte), os termos de uso e o `robots.txt`. Loja que proibir coleta fica de fora.
3. A rotina roda **uma vez por semana**, só com o nome da peça (nunca dado de cliente), descarta valores fora da curva e grava mínimo, mediano, máximo e número de lojas.

Enquanto isso, nada muda: o relatório usa o que estiver preenchido à mão.
