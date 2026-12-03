# Vigias e alertas da frota

O sistema avisa a equipe no Telegram (mesmo grupo dos chamados) em três situações, cada uma vista de um lugar que enxerga o problema. Os avisos levam só contagem, nome do cliente e um link: nunca a descrição de um chamado.

| Vigia | Onde roda | Avisa quando |
| --- | --- | --- |
| Queda em massa | Dentro da API, a cada minuto (`FROTA_VIGIA_ATIVO`) | 10 ou mais máquinas e 20% ou mais das que estavam online param de responder em 15 minutos; ou, num cliente, 5 ou mais máquinas e 80% ou mais dele. Repete só depois de 1 hora. |
| Servidor | No servidor, por cron, a cada 5 minutos (`deploy/scripts/vigia.sh`) | Um serviço do compose parou, a API não responde por dentro, o disco chegou a 85%, ou o último backup tem mais de 26 horas (ou não existe). Avisa uma vez e avisa quando voltar ao normal. |
| De fora | UptimeRobot, na internet | O endereço `/api/saude` não responde. É o único que avisa se o servidor inteiro morrer. |

## 1. Vigia do servidor (cron)

O script lê o `.env` do servidor (`TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`, os mesmos da API) e nunca imprime o token.

**Primeiro em modo simulado.** Por padrão (`VIGIA_ENVIO_ATIVO` ausente ou diferente de `true`) ele só **imprime** os textos, com `[simulado]` na frente, e não manda nada.

1. No servidor, atualize o código e teste uma vez à mão:

   ```
   cd /home/cyber/glpi && git pull --ff-only
   cd deploy && bash ./scripts/vigia.sh
   ```

   Se estiver tudo bem, não aparece nada. Se algo estiver errado, aparece uma linha `[simulado] Servidor da loja: ...`.

2. Agende no cron do usuário `cyber`. Digite `crontab -e` e acrescente a linha:

   ```
   */5 * * * * cd /home/cyber/glpi/deploy && bash ./scripts/vigia.sh >> /home/cyber/vigia.log 2>&1
   ```

   O arquivo `/home/cyber/vigia.log` só cresce quando há um aviso ou um erro, então fica pequeno.

3. Os textos que ele manda:

   - `Servidor da loja: o serviço api parou.`
   - `Servidor da loja: a API não responde.`
   - `Servidor da loja: disco em 87% (limite 85%).`
   - `Servidor da loja: o último backup tem mais de 26 horas (ou não existe).`
   - `Servidor da loja: voltou ao normal: o disco.`

4. **Quando aprovar os textos**, ligue o envio de verdade: no `.env` do servidor acrescente `VIGIA_ENVIO_ATIVO=true` (sem aspas, uma linha só). Não precisa reiniciar nada: o cron lê o arquivo a cada execução.

O estado fica em `deploy/.vigia-estado` (um arquivo vazio por problema já avisado). Apagar essa pasta faz o script avisar de novo os problemas que ainda existirem. No modo simulado o estado fica em outra pasta, para a primeira execução de verdade avisar tudo o que já estiver errado.

Se o envio ao Telegram falhar, o script escreve `falha ao enviar o aviso (codigo ...)` no log e tenta de novo na próxima execução.

## 2. UptimeRobot (monitor de fora)

O servidor não consegue avisar que morreu. Por isso este monitor é de fora, e a conta é sua.

1. Crie uma conta grátis em uptimerobot.com.
2. **Add New Monitor** e escolha o tipo **HTTP(s)**.
3. **URL:** `https://chamados.cybertecinformatica.com.br/api/saude`. Intervalo: 5 minutos (o mínimo do plano grátis).
4. Em **Alert Contacts**, adicione o **Telegram**: o UptimeRobot tem integração própria, que pede para você iniciar uma conversa com o bot dele. Isso cria um aviso para você; para o grupo da equipe, adicione o bot do UptimeRobot ao grupo e escolha o grupo.
5. Salve e confira o primeiro teste: o monitor deve ficar verde (**Up**).

O endereço `/api/saude` responde `{"ok":true}` sem login e não mostra dado nenhum, por isso pode ser monitorado de fora.

## O que fazer quando chegar um aviso

- **Serviço parou ou API não responde:** no servidor, `cd /home/cyber/glpi/deploy && docker compose ps` e `docker compose logs --tail 50 api`. Para subir de novo: `docker compose --env-file .env up -d`.
- **Disco em 85% ou mais:** `df -h /` e `docker system df`. Cuidado antes de apagar qualquer coisa: o banco e os backups ficam neste disco.
- **Backup com mais de 26 horas:** `ls -lt /home/cyber/glpi/deploy/backups | head` e `tail /var/log/cybertec-backup.log` (ou o log do cron do backup). O backup roda todo dia às 03:00.
- **Queda em massa de máquinas:** abra a página **Frota** do sistema e veja o cliente. Verifique primeiro se a internet do cliente ou o servidor caíram, antes de olhar as máquinas uma a uma.
