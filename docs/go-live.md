# Lista de go-live (antes do primeiro cliente real)

> Esta lista junta o que **nenhum teste automatizado cobre** e o que depende de decisão ou de infraestrutura que ainda não existe. Cada linha diz quem faz e o que prova que está feito. Nada aqui é promessa: um item aberto bloqueia o go-live. Atualizada em 2026-10-18 (fim da etapa 4). Os itens da etapa 5 (agente) entram quando existirem.

## Bloqueiam o primeiro cliente real

| # | Item | Quem | Prova de que está feito | Estado |
|---|---|---|---|---|
| 1 | **Teste no celular real, com internet ruim** (critérios 24 e 25 da etapa 4). Roteiro e quadro de registro em `docs/etapa-4.md`, "Pendências". | David ou alguém da loja | Quadro preenchido com data, aparelho, rede, resultado de cada passo e "duplicou? não". Sem o registro, a etapa 4 continua "concluída com ressalva". | **Aberto** |
| 2 | **Cabeçalhos de segurança no servidor real.** O teste atual prova a configuração gerada (`apps/web/seguranca/cabecalhos.ts`, `dist/_headers`, `dist/cabecalhos.conf`) e o navegador sob a mesma política num servidor de visualização; **não prova o servidor real**. | Quem montar a hospedagem de produção (modelo principal escreve a configuração do servidor escolhido) | Repetir `e2e/cabecalhos.spec.ts` contra o endereço real (todas as respostas com os cabeçalhos, zero violações da política, o service worker registrando) e anexar o resultado. Decidir `preload` do HSTS com o domínio real. | **Aberto** (configuração pronta; falta o servidor) |
| 3 | **Anexos: scanner real.** O envio de anexos fica **desligado** em todos os ambientes (`ANEXOS_ENVIO_ATIVO=false`). Ligar o envio **sem scanner é recusado pelo código** (a configuração falha ao iniciar) e o scanner falso é recusado em produção. Logo, o caminho para liberar anexos passa por esta decisão: escolher e instalar o scanner real (por exemplo ClamAV no servidor), configurar `ANEXOS_SCANNER`, rodar a suíte de anexos contra ele e só então ligar. | David decide; modelo principal integra | Suíte de anexos verde com o scanner real; EICAR bloqueado; aprovação escrita do David para ligar. | **Aberto** (estado final seguro: desligado) |
| 4 | **Números reais da loja** (`CONTATO_TELEFONE`, `CONTATO_WHATSAPP`) na página de emergência. | David | A página `/emergencia` em produção mostra os números; o link de WhatsApp é `https://wa.me/<número>` e nada mais. | **Aberto** |
| 5 | **Região e provedor de produção no Brasil** (AWS sa-east-1, GCP southamerica-east1 ou Azure Brazil South), sem recurso proprietário do Render no código (`CLAUDE.md` §3). Armazenamento S3-compatível em São Paulo. | David decide; modelo principal migra | Ambiente de produção no ar na região escolhida; banco com os papéis e a RLS aplicados pelas migrações; HTTPS. | **Aberto** |
| 6 | **Provedor de e-mail real.** Hoje: Mailpit em desenvolvimento e `AVISOS_EMAIL_ATIVO=false`. Nenhum e-mail real sai sem aprovação (`CLAUDE.md` §11). | David aprova | Provedor escolhido (onde os e-mails ficam armazenados), SPF/DKIM/DMARC do domínio, `AVISOS_EMAIL_ATIVO=true` só depois da aprovação. | **Aberto** |
| 7 | **Telegram real.** Hoje simulado (`TELEGRAM_ENVIO_ATIVO=false`). | David aprova a primeira mensagem real; informa `TELEGRAM_CHAT_ID` | Primeira mensagem de teste aprovada; o token só no `.env` do servidor. | **Aberto** |
| 8 | **Retenção e prazos jurídicos** (`docs/retencao.md`, prazo de resposta de 15 dias da LGPD): hoje todos provisórios. | David com contador ou advogado | Prazos confirmados e a tela deixa de dizer "provisório". | **Aberto** |
| 9 | **Feriados 12/10, 02/11, 15/11 e 20/11.** Sem resposta, a loja segue aberta nesses dias. | David (dono ou gestor da loja) | Cadastrados pela tela os dias em que a loja fecha, ou a resposta "abre" registrada em `docs/etapa-4.md`. | **Aberto** |

## Conferir na hora de ligar (operação)

- `NODE_ENV=production`; segredos só nas variáveis de ambiente do servidor (nenhum no repositório; o teste `dados-ficticios.test.ts` vigia isso); `.env.example` sem valores reais.
- `TRUST_PROXY` certo para o provedor, para o limite por IP e o registro de IP usarem o endereço do cliente e não o do proxy.
- Cookies de sessão com `Secure` e `SameSite=Strict` atrás de HTTPS; `APP_URL` com o endereço real (a verificação de origem depende dele).
- Primeiro admin criado com `pnpm db:seed`, MFA ativado; nenhum usuário nem dado de teste no banco de produção.
- Papéis do banco (`glpi_owner`, `glpi_app`, `glpi_sistema`) com senhas próprias; a aplicação conecta só como `glpi_app` (a RLS vale); a rotina como `glpi_sistema`.
- Backup do banco e do armazenamento de objetos, com teste de restauração.
- `pnpm audit` limpo no dia; suíte completa verde (clone novo, instalação nova).
- Quem recebe os avisos de pedido de LGPD (gestor da loja e admins) existe e está ativo.

## Do agente (etapa 5), quando existir

Itens que entram aqui assim que forem decididos em `docs/etapa-5.md`: certificado de assinatura do código, conta do serviço, chave pública de atualização, teste em máquina real de cada sistema operacional.
