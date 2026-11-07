# Ligar o Bling

O conector do Bling vem **desligado**. Com ele ligado, a ficha de um cliente pode **buscar o cadastro dele no Bling pelo CNPJ** (razão social, nome fantasia, inscrição estadual, endereço, telefone e e-mail). O sistema só **lê**: nunca grava no Bling e nunca traz pedido, nota fiscal ou valor. O que vem do Bling é uma **proposta**: a equipe vê ao lado do que já está no sistema e decide o que usar.

> **Ainda não foi provado contra o Bling de verdade.** Foi construído e testado contra um Bling de mentira que segue a documentação da API v3. Na primeira conexão, confira a consulta de um cliente cujo CNPJ está no Bling; se algum campo vier vazio, é o nome do campo na resposta real que precisa de ajuste (um arquivo só: `apps/api/src/bling/cliente.ts`).

## O que você precisa fazer (uma vez)

1. **Criar o aplicativo no Bling** (Central de Extensões / área de desenvolvedores do Bling, "Criar aplicativo"). Escolha o tipo de uso próprio quando houver a opção.
2. No aplicativo, em **Link de redirecionamento**, ponha exatamente o endereço do sistema seguido de `/api/bling/retorno`, por exemplo `https://suporte.cybertecinformatica.com.br/api/bling/retorno`.
3. Em **escopos**, marque só a leitura de **Contatos**. Nada de pedidos, produtos, financeiro.
4. Anote o **Client ID** e o **Client Secret** do aplicativo (o segredo é como uma senha: não mande por e-mail ou mensagem).
5. No servidor (Render, em Environment), configure:

   | Variável | Valor |
   | --- | --- |
   | `BLING_ATIVO` | `true` |
   | `BLING_CLIENT_ID` | o Client ID |
   | `BLING_CLIENT_SECRET` | o Client Secret |
   | `BLING_REDIRECT_URI` | o mesmo link de redirecionamento do passo 2 |
   | `SEGREDOS_CHAVE` | já gerada pelo `render.yaml`; **não apague nem troque** (ela também protege as senhas das fichas) |

6. Reinicie a API. Entre como administrador, abra o menu da sua conta, **Bling**, e use **Conectar ao Bling**. Você vai ao Bling, autoriza e volta para a página.
7. Abra a ficha de um cliente que tenha CNPJ cadastrado e use **Buscar no Bling**.

## Como funciona

- A autorização é a do Bling (OAuth 2.0, código de autorização). O sistema guarda os dois tokens **criptografados** (AES-256-GCM com a `SEGREDOS_CHAVE`) numa tabela que a aplicação não lê direto.
- O token de acesso dura cerca de 6 horas e se renova sozinho; o de renovação dura 30 dias e **gira a cada uso**. Se a conexão ficar parada tempo demais ou for revogada no Bling, a página avisa para conectar de novo.
- O Bling aceita 3 pedidos por segundo: o sistema espera a vez.
- Quem conecta: só quem tem a permissão de configurações (o administrador). Quem busca: quem cadastra clientes (administrador e gestor). Cada conexão e cada busca ficam na auditoria (sem dados do cliente).
- Para cortar o acesso: revogue o aplicativo no Bling (os tokens guardados deixam de valer) ou tire `BLING_ATIVO` do servidor.
