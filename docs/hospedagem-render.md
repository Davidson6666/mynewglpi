# Hospedagem na Render (Virginia, EUA)

> Decisão do David em 2026-10-26: **Render, região Virginia, tudo lá** (banco, API e telas), por custo. O domínio (`suporte.cybertecinformatica.com.br`) fica no Cloudflare. O pacote da AWS (`docs/hospedagem.md`, `deploy/`) continua pronto como saída para uma região do Brasil.
>
> **Atenção, regra do projeto:** a Render não tem região no Brasil. Antes de cliente real, o contador ou advogado precisa dar o aval sobre **transferência internacional de dados** (LGPD). Está em `docs/go-live.md`, item 5. Para testes e para a loja, não há problema.

## 1. O que existe (arquivo `render.yaml`, na raiz do projeto)

| Peça       | Tipo na Render        | O que faz                                                                                                                                                                                                             |
| ---------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `glpi-db`  | Banco PostgreSQL 18   | Os dados. **Sem acesso pela internet** (lista de IPs vazia): só os serviços do mesmo workspace, pela rede privada.                                                                                                    |
| `glpi-api` | Serviço privado       | O sistema (API). **Sem endereço público.** Antes de cada versão entrar no ar, o comando de pré-deploy cria ou atualiza os três papéis do banco e aplica as migrações. Se algo falhar, a versão antiga continua no ar. |
| `glpi-web` | Serviço web (público) | As telas, com os cabeçalhos de segurança gerados pelo build, e a porta de entrada: repassa `/api/*` para a API. A Render cuida do HTTPS e do certificado.                                                             |

O que foi **provado** (contra um banco da Render de verdade, na Virginia, em 2026-10-26):

- A Render deixa criar os papéis `glpi_owner`, `glpi_app` e `glpi_sistema`, mas **não** deixa criar papel com `BYPASSRLS`. Por isso existe a migração 0029: o `glpi_sistema` lê por **políticas explícitas**, iguais às permissões que ele já tinha, e só para ele.
- Suíte completa local (937 testes + 3 novos de isolamento) passa com o `glpi_sistema` **sem** `BYPASSRLS`. Tirando a política de uma tabela, o acesso do papel a ela falha (prova de controle).
- O fluxo de pré-deploy (papéis + migrações) rodou duas vezes seguidas no banco da Render, sem erro: é repetível.
- API e telas subiram em contêineres no formato da Render, falando com o banco da Render; o `smoke.sh` passou todo ("Tudo certo.").

O que **não** foi provado ainda (só dá para provar na Render): o Blueprint em si (o `render.yaml` nunca rodou lá), o hostname privado entre telas e API, o endereço do cliente (item 4) e a lentidão real.

## 2. Antes do primeiro deploy

1. **Planos e preços.** No `render.yaml` há `plan:` em três lugares, marcados `CONFIRM`. Veja no painel o preço de cada um e me diga se quer outro. O banco precisa ser **pago** (o gratuito expira em 30 dias e não tem recuperação). O serviço gratuito "dorme" e quebraria os agentes: por isso `0.5c-512mb` (o menor pago).
2. **Repositório.** O código já está em `Davidson6666/mynewglpi` (privado). Na Render: **New + > Blueprint**, autorize a Render a ler **só esse repositório** (GitHub > Settings > Applications > Render > Repository access).
3. **Valores que você digita** (marcados `sync: false`): `APP_URL` (use primeiro o endereço `https://glpi-web.onrender.com` que a Render mostrar; troque pelo domínio no passo 5), `CONTATO_TELEFONE`, `CONTATO_WHATSAPP`. Os segredos (`MFA_ENCRYPTION_KEY`, `CHALLENGE_SECRET`, `ANEXOS_LINK_SECRET` e as três senhas do banco) a Render **gera sozinha**; você não precisa ver nenhum.
4. **E-mail e Telegram continuam desligados.** Só com a sua aprovação (`docs/go-live.md`, itens 6 e 7).

## 3. Subir

1. Aplicar o Blueprint. A primeira subida demora (build das duas imagens + banco).
2. Quando `glpi-web` ficar "Live", rodar de qualquer terminal: `bash deploy/scripts/smoke.sh https://glpi-web.onrender.com` (tem que terminar com "Tudo certo.").
3. **Primeiro administrador** (uma vez): no painel, serviço `glpi-api` > **Shell**:
   ```
   node render/iniciar.mjs node dist/db/seed.js admin@suaempresa.com.br "Seu Nome"
   ```
   Imprime um link de uso único para criar a senha; depois ative o MFA no primeiro acesso.

## 4. Endereço do cliente (resolvido e provado em 2026-10-26)

O sistema usa o IP de quem entra para limitar tentativas de login e para a auditoria. Medido no servidor real:

- O endereço que o Caddy enxerga (`remote`) é um proxy interno da Render (`10.x`), diferente a cada requisição: **não serve**.
- O `X-Forwarded-For` aceita o que o cliente puser na frente: **não serve**.
- O `CF-Connecting-IP` é posto pela borda da Render (que usa Cloudflare) e **não pode ser forjado**: uma requisição que traz o dela é recusada com 403.

Por isso o Caddy (`deploy/render/Caddyfile`) passa à API **só** o `CF-Connecting-IP`, como único valor de `X-Forwarded-For`. Prova no servidor real: login errado com `X-Forwarded-For` inventado gravou o IP verdadeiro em `tentativas_login`.

**Refazer a prova** se o Cloudflare da Cybertec ficar na frente (nuvem laranja): aí o cabeçalho passa a ser posto por dois Cloudflares em cadeia e o comportamento muda. Para consultar: Shell do `glpi-api`, `select email, ip, ocorrida_em from tentativas_login order by ocorrida_em desc limit 3` com o papel `glpi_app` (`DATABASE_URL`).

## Armadilhas já encontradas (não repetir)

- O comando de pré-deploy da Render **não passa por um shell**: `a && b` roda só `a`. Por isso o pré-deploy é um script só (`deploy/render/preparar.mjs`).
- Serviço privado (`pserv`) **não aceita** `healthCheckPath` no `render.yaml`. O esquema oficial do arquivo não pega isso; só a Render.
- O Caddy oficial vem com uma permissão de arquivo que a Render recusa (`operation not permitted`); removida no `Dockerfile` (alvo `web-render`).
- O nome do serviço público ganha um sufixo (`glpi-web-oy72.onrender.com`).

## 5. Domínio no Cloudflare: `suporte.cybertecinformatica.com.br`

O endereço do sistema novo é o mesmo onde estava o GLPI antigo. **Trocar o DNS desliga o GLPI nesse endereço**: faça só na hora de passar a usar o novo. Até lá, teste pelo endereço `https://glpi-web.onrender.com` (use esse no `APP_URL` no começo).

1. Na Render, `glpi-web` > Settings > **Custom Domains** > adicionar `suporte.cybertecinformatica.com.br`. A Render mostra o destino do CNAME.
2. No Cloudflare (DNS do domínio): se o GLPI antigo era servido por **túnel** (cloudflared), a entrada `suporte` é um CNAME para `...cfargotunnel.com`: troque o destino para o que a Render mostrou (e depois pare o túnel, se não for usar). Se era um registro A para o IP do servidor antigo, apague-o e crie um **CNAME** `suporte` para o destino da Render.
3. **Deixe a nuvem cinza ("DNS only")** no começo. Com a nuvem laranja (proxy do Cloudflare) a Render pode ter dificuldade para emitir o certificado, e o Cloudflare passa a ser mais um intermediário entre o cliente e o sistema, o que muda o endereço de quem entra (item 4). A proteção extra do Cloudflare pode vir depois, com o SSL em "Full (strict)" e o ajuste do item 4.
4. Quando a Render mostrar o domínio como verificado e com certificado, trocar o `APP_URL` do `glpi-api` para `https://suporte.cybertecinformatica.com.br` (a verificação de origem do sistema depende dele).
5. Apontar os agentes para esse endereço (`docs/instalacao-agente.md`), sem `ca.pem` e sem o HTTPS de teste: o certificado é de verdade.

## 6. Backup

- A Render faz **recuperação até um ponto no tempo** nos bancos pagos (confirmar o prazo do seu plano no painel).
- **Ainda falta** um backup nosso, criptografado e fora da Render, e o teste mensal de restauração (como em `deploy/scripts/backup.sh` da versão AWS). Fica como item aberto: não vou contar a cópia da Render como único backup.

## 7. Atualizar

O deploy automático está **desligado** (`autoDeployTrigger: off`): um `git push` **não** muda a produção. Para publicar uma versão: painel da Render, `glpi-api` e `glpi-web`, **Manual Deploy > Deploy latest commit** (primeiro o `glpi-api`, que aplica a migração no pré-deploy; depois o `glpi-web`). **Migração em produção só com a sua autorização** (regra do projeto): avise antes de dar o push de uma versão com migração nova.

### Publicar a etapa 6 (preparado em 2026-10-27, ainda não publicado)

- **O que muda na produção:** as migrações `0030` a `0058` (a `0043` cria a tabela dos arquivos msinfo32 e precisa de um armazenamento de objetos real configurado; a `0044` acrescenta os parâmetros estritos da ação `renomear_computador` à fila já existente; a `0045` troca a regra "mesma impressão digital = mesma máquina" por "mesma impressão digital **e mesmo nome do computador**", com a coluna `maquinas.nome_do_agente`; a `0046` cria a função que publica uma versão assinada do agente pela tela do administrador e pede a variável `AGENTE_CHAVES_PUBLICAS` no `glpi-api`, com as duas chaves públicas que estão no `render.yaml`; a `0047` cria as tabelas de orçamento, com isolamento por cliente; a `0048` deixa a função do inventário aceitar o grupo `saude` e cria o aviso `disco_falhando` do sino; a `0049` acrescenta a coluna `alvo` e os códigos de reparo, serviço e desinstalação às ações remotas, com a conferência do alvo contra o último inventário; a `0050` acrescenta `laudo_gerado` à auditoria; a `0051` deixa o reinício e o renomear com reinício aceitarem o prazo 0, "agora, sem aviso"; a `0052` acrescenta a coluna `detalhes` (lista de títulos) ao resultado da busca de atualizações, com a função que confere e a restrição da tabela; a `0053` cria a função que devolve, no batimento, só o número da versão estável para o agente perguntar pela atualização na hora; a `0054` cria a coluna `agentes.plataforma` e as plataformas `windows-legado-amd64` e `windows-legado-386` do agente legado, e troca a função do aviso de atualização por uma que usa a plataforma gravada do agente; a `0055` faz o pedido de ação remota recusar a máquina de agente legado; a `0056` cria a tabela das imagens do papel de parede (por cliente, com isolamento), as colunas da ação e as funções que entregam a imagem só à máquina da ação, e o envio da imagem tem interruptor próprio, `PAPEL_DE_PAREDE_ENVIO_ATIVO`, que não depende do armazenamento nem do interruptor dos anexos). Nenhuma apaga ou troca dado que já existe: criam tabelas e colunas e ampliam funções. **Duas coisas merecem o seu olho**, porque são regras de isolamento: a `0038` **recria** as regras `maquinas_ler` e `chamados_cliente_abrir`, acrescentando uma condição que só vale para o usuário técnico de um computador (para pessoas nada muda; o teste de isolamento cobre), e a função que o gestor do cliente usa para desativar colegas passa a recusar o usuário técnico. Os `DELETE` que aparecem nas migrações estão dentro de funções e só apagam links vencidos do próprio recurso ou a lista de nomes que o instalador mandou.
- **Já provado antes do deploy:** a imagem da API foi construída e gerou um PDF de dentro dela (as fontes do `pdfkit` vão junto), e o banco de desenvolvimento recebeu as migrações `0029` a `0041` sem erro. A API inteira (1138 testes, com isolamento), o agente (regras, vulnerabilidades e integração com a API real) e o navegador (celular e desktop) passaram.
- **Ordem:** 1) `glpi-api`: Manual Deploy > Deploy latest commit e esperar ficar "Live"; 2) `glpi-web`: o mesmo; 3) rodar `smoke.sh` ou abrir o painel do gestor, a ficha de uma máquina (gerar o QR) e Relatórios (baixar CSV e PDF, incluindo o Inventário de máquinas). Só depois instale o agente 0.17.0 numa máquina Windows fora de domínio, peça `renomear_computador` com um nome temporário e reinício, confirme a mudança e renomeie de volta. Depois, **o primeiro teste do atalho "Abrir chamado"**: instale o agente 0.14.0 do pendrive numa máquina, aprove-a, espere um ou dois minutos e clique no atalho da área de trabalho; a ficha da máquina, em "Portal do computador", passa a mostrar o último uso.
- **Se algo der errado:** o deploy anterior continua na lista da Render (Rollback). As migrações são só de acréscimo, então voltar o código não quebra o banco.
- **Quem dispara:** só o David, com aviso antes (regra do projeto: migração em produção só com autorização).

## 8. Limites conhecidos

- Banco e API ficam nos EUA: cada tela leva ~120 a 150 ms a mais por consulta ao banco que passe pela internet. Na Render, API e banco ficam na **mesma região**, na rede privada, então a latência entre eles é baixa; a que sobra é entre a loja e a Virginia.
- Os testes automáticos **contra o banco remoto** ficam inviáveis (a suíte dura horas e estoura o tempo de cada teste). Os testes continuam rodando no banco local, com os mesmos papéis.
- O banco de teste que criamos (`glpi-teste`, plano gratuito) **deve ser apagado** quando acabarmos: a senha dele passou por uma conversa.

## E-mail (Amazon SES, região São Paulo)

**Para que serve:** convite de usuário (equipe e portal), **recuperação de senha**, aviso de novo dispositivo, conta desativada e (depois, com `AVISOS_EMAIL_ATIVO`) aviso de mudança de chamado para o cliente. Hoje, sem isto, nenhum desses e-mails sai da produção.

**O código já está pronto** (`SMTP_HOST`, `SMTP_PORT`, `SMTP_EXIGE_TLS`, `SMTP_USUARIO`, `SMTP_SENHA`, `SMTP_FROM`). Com login, a conexão **tem** de ser criptografada; a API não sobe se estiver errado. O `render.yaml` já aponta para `email-smtp.sa-east-1.amazonaws.com:587`.

**O que o David faz (console da AWS, região "América do Sul (São Paulo)", `sa-east-1`):**

1. Entrar na conta AWS (ou criar; pede cartão). O custo do SES é de centavos por mil e-mails.
2. **SES > Identidades verificadas > Criar identidade > Domínio** `cybertecinformatica.com.br`, com **Easy DKIM**. A AWS mostra 3 registros **CNAME**: criar os 3 no DNS onde o domínio é gerenciado (se for a Cloudflare, com a nuvem **cinza**, "somente DNS"). Não mexer nos registros MX nem no SPF que já existem para o e-mail da empresa; só somar os CNAME. (Sem domínio, dá para verificar só o endereço `chamados@...`, mas o e-mail cai mais no spam.)
3. **Conta do SES > Solicitar acesso à produção.** Até a AWS aprovar (em geral um dia), o SES só envia para endereços verificados, o que já serve para testar com o seu e-mail. Texto sugerido: "E-mails transacionais de um sistema de chamados de TI: convite de usuário, recuperação de senha e avisos de acesso. Poucas dezenas por dia, só para pessoas que pediram."
4. **SES > Configurações SMTP > Criar credenciais SMTP.** A AWS cria um usuário e mostra **usuário e senha uma única vez**. Guardar num lugar seguro.
5. No painel da Render, `glpi-api` > Environment: digitar **só ali** `SMTP_USUARIO`, `SMTP_SENHA` e `SMTP_FROM` (no formato `Cybertec Chamados <nao-responda@DOMINIO-VERIFICADO>`, com o domínio da loja verificado no passo 2; o endereço completo fica só no painel, não aqui). **Nunca** no chat, no Cowork nem no repositório.
6. Deploy do `glpi-api` (o `render.yaml` traz o servidor, a porta e o TLS).

**Primeira mensagem real (feita em 2026-10-28, funcionou: aviso de novo dispositivo e recuperação de senha chegaram, com o remetente do domínio da loja):** só com o OK explícito do David (regra do projeto). Teste sugerido: na tela de login, "Esqueci minha senha" com o e-mail dele. Se o SES ainda estiver no modo de teste (sandbox), o destino também precisa estar verificado.

**Cuidados:** manter a taxa de e-mails devolvidos baixa (o SES suspende contas com muitas devoluções); `AVISOS_EMAIL_ATIVO` está `true` desde 2026-10-28 (aprovado pelo David: o aviso ao cliente tem só o número do chamado, uma frase fixa e o link do portal, nunca a descrição; cada pessoa desliga os avisos em "Minha empresa" > "Avisos"; um computador e uma pessoa desativada nunca recebem); `SMTP_SENHA` não aparece em log (a API só nomeia variáveis ao recusar uma configuração).

## Convite sem e-mail (plano B, desligado desde 2026-10-28)

**Estado atual:** o SES está em produção e os convites vão por e-mail (`CONVITE_LINK_NA_TELA='false'` no `render.yaml`). O que segue é o plano B para se o e-mail falhar: basta voltar a variável para `'true'` no painel da `glpi-api` (ou no `render.yaml`) e fazer o deploy.

Com `CONVITE_LINK_NA_TELA='true'`, **Usuários > Convidar usuário** (admin) e **Convites** (gestor) não mandam e-mail: depois de **Criar convite**, o sistema mostra o **link uma única vez**, com o botão Copiar. Você manda o link para a pessoa pelo WhatsApp dela ou pessoalmente; ela abre, escolhe a senha (e, na equipe, cadastra o autenticador).

- **Uso único e com prazo** (72 horas). Só o hash do código fica no banco; o link não vai para o log nem para a auditoria.
- **Perdeu o link?** Convide de novo: o convite novo cancela o anterior.
- **Quem tem o link cria a conta**, então não o poste em grupo. Quem convida poderia, em teoria, usar o link e entrar no lugar da pessoa; por isso só admin e gestor veem o link, e o convite fica na auditoria (`convite_criado`, com quem convidou).
- **O gestor do cliente** (que convida colegas dentro do portal) **não** recebe link: o convite dele continua por e-mail, então enquanto o SES não estiver ativo ele não consegue convidar. Quem cadastra os usuários do cliente, por enquanto, é a sua equipe.
- **Recuperação de senha e aviso de novo dispositivo** continuam por e-mail: só voltam a funcionar com o SES.
- **Quando o SES estiver funcionando:** troque para `'false'` no `render.yaml` (ou peça que eu troque) e faça o deploy.

## Telegram (aviso de chamado novo para a equipe)

O código já está pronto (`apps/api/src/chamados/telegram.ts`): a mensagem leva só **número, cliente, urgência, título e link**, nunca a descrição. Para ligar na Render:

1. O David cria um bot novo no @BotFather e um grupo da equipe com o bot; descobre o ID do grupo (`node scripts/telegram-chat-id.mjs` no PC dele, com o token no `.env` local).
2. No painel, `glpi-api` > Environment: `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` (segredos digitados só ali; nunca no chat, no Cowork nem no repositório).
3. Com `TELEGRAM_ENVIO_ATIVO='false'` no `render.yaml` o envio continua simulado. Depois do OK do David para a primeira mensagem real, troca-se para `'true'` no `render.yaml` (commit), e um chamado fictício confirma o conteúdo.

**Ficha do cliente e Bling (2026-11-07):** as migrações `0057` (tabelas da ficha, com as colunas de senha cifradas que a aplicação não lê, e as funções que as leem) e `0058` (a conexão do Bling, também só por funções) criam tabelas e funções e não apagam nada. A chave `SEGREDOS_CHAVE` (gerada uma vez pelo `render.yaml`; **não apague nem troque**: sem ela as senhas guardadas não abrem) cifra as senhas da ficha e os tokens do Bling. O Bling vem desligado (`BLING_ATIVO=false`); para ligar, siga `docs/ligar-o-bling.md`.
