# Hospedagem de produção: um servidor só, na AWS em São Paulo

> **Atualização (2026-10-26, mais tarde):** o David escolheu a **Render** por custo; o guia atual é `docs/hospedagem-render.md`. Este manual da AWS fica como saída pronta para uma região do Brasil.
>
> Decisão anterior do David em 2026-10-26: **AWS São Paulo (sa-east-1), desenho A (uma máquina só)**, com o domínio dele. Tudo o que está em `deploy/` foi **testado no Docker** (monta, sobe, migra, responde, cria o primeiro admin, faz backup e restaura). **O que ainda não foi feito:** nada na AWS (conta, servidor, domínio apontado), porque isso é com o David. Este manual é o passo a passo.
>
> Regra do `CLAUDE.md` mantida: nenhuma peça é exclusiva de um provedor. A mesma pasta `deploy/` sobe em qualquer Linux com Docker (AWS, Google, Azure ou uma máquina física).

## 1. O que é cada peça

| Peça                                  | O que faz                                                                                                                                                                | Onde                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| **Caddy** (contêiner `web`)           | Única porta aberta (80 e 443). Pega e renova sozinho o certificado HTTPS (Let's Encrypt), entrega as telas com os cabeçalhos de segurança e repassa `/api/*` para a API. | `deploy/Caddyfile`                          |
| **API** (contêiner `api`)             | O sistema. **Sem porta publicada**: só o Caddy fala com ela. Roda sem privilégios, com o disco só de leitura.                                                            | `deploy/Dockerfile` (alvo `api`)            |
| **PostgreSQL** (contêiner `postgres`) | O banco, com os três papéis (`glpi_owner`, `glpi_app`, `glpi_sistema`) e a RLS. **Sem porta publicada.**                                                                 | `deploy/postgres-init.sh`                   |
| **Migrações** (contêiner `migrar`)    | Roda uma vez a cada subida, antes da API: aplica as migrações com o papel dono e termina.                                                                                | alvo `tools`                                |
| **Backups**                           | Cópia criptografada do banco todo dia para um bucket privado em São Paulo; restauração de teste todo mês.                                                                | `deploy/scripts/backup.sh` e `restaurar.sh` |

O endereço é **um só**: as telas, a API e os agentes falam em `https://seu-dominio`. Isso aposenta o HTTPS de teste da loja (`proxytls`) e a `ca.pem`: o certificado de verdade já é confiável nas máquinas dos clientes. E faz o atalho "Abrir chamado" abrir o portal de verdade.

## 2. O que você faz (uma vez só)

### 2.1 Conta AWS e segurança da conta

1. Crie a conta AWS **no nome da empresa** (precisa de cartão). Entre como "usuário raiz" só para o próximo passo.
2. Ative o **MFA** no usuário raiz (aplicativo autenticador). Crie um **usuário administrador** pessoal (IAM Identity Center ou IAM) e **pare de usar o raiz** no dia a dia.
3. Em **Billing → Budgets**, crie um alerta de gasto (por exemplo, avisar quando passar de US$ 80 no mês), para um erro não virar uma conta grande.
4. No canto superior direito, escolha a região **América do Sul (São Paulo) `sa-east-1`** e **não mude** (os dados dos clientes ficam no Brasil).

### 2.2 Dois buckets (armazenamento) em São Paulo

Em **S3 → Criar bucket**, com **"Bloquear todo o acesso público" ligado**, **versionamento ligado** e **criptografia padrão (SSE-S3)**:

- `cybertec-backups-<algo único>`: para as cópias do banco. Em **Gerenciamento → Regras de ciclo de vida**, apague versões com mais de **90 dias** (ajuste depois da decisão do contador sobre retenção).
- `cybertec-anexos-<algo único>`: para os anexos dos chamados (o envio continua **desligado** até existir um scanner de vírus; o sistema só pede que o bucket exista).

### 2.3 Permissões do servidor (sem chave guardada no servidor)

Em **IAM → Políticas**, crie `cybertec-backup-escrita` com só estas permissões no bucket de backups: `s3:PutObject` e `s3:ListBucket` (para `banco/*`). Em **IAM → Funções**, crie uma função para **EC2** com essa política. Essa função será ligada ao servidor, então **o servidor não precisa de chave de acesso** para fazer backup.
Para os anexos (quando for ligar), crie depois **um usuário só com acesso a esse bucket** e guarde a chave no `.env` do servidor.

### 2.4 O servidor

Em **EC2 → Executar instância**:

- Imagem: **Ubuntu Server 24.04 LTS**. Tipo: **t3.medium** (2 CPUs, 4 GB; sobra para o banco e a API). Armazenamento: **30 GB gp3 criptografado**.
- Rede: crie um **grupo de segurança** que aceita **só as portas 80 e 443** da internet. **Não abra a 22 (SSH) para o mundo**: use o **Session Manager** (Systems Manager) para entrar, ou libere a 22 só para o seu IP.
- Em **Detalhes avançados**, coloque a função do passo 2.3 como **perfil de instância**.
- Depois de criada, reserve um **IP elástico** (EC2 → Endereços IP elásticos) e ligue à instância: o endereço não muda se reiniciar.
- Em **EC2 → Gerenciador de ciclo de vida (Data Lifecycle Manager)**, crie uma política de **snapshot diário do disco**, guardando os últimos 7. É a segunda rede de segurança, além da cópia do banco.

### 2.5 O domínio

No lugar onde o domínio está registrado (Registro.br ou o provedor do DNS), crie um registro **A**: `chamados` (ou o nome que você quiser) apontando para o **IP elástico**. Espere propagar (minutos) e confira com `ping chamados.seudominio.com.br`. **O certificado só é emitido depois que o DNS aponta para o servidor.**

## 3. Preparar o servidor (eu te guio, comando a comando)

Entre no servidor (Session Manager) e rode, uma vez:

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git openssl unzip unattended-upgrades
# Docker (repositório oficial)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker
# AWS CLI (para o backup)
curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o /tmp/aws.zip && unzip -q /tmp/aws.zip -d /tmp && sudo /tmp/aws/install
# Atualizações de segurança do sistema operacional, sozinhas
sudo dpkg-reconfigure -plow unattended-upgrades
```

**Código no servidor.** Hoje o projeto só existe no seu computador. O caminho recomendado é um **repositório privado** (GitHub) com uma **chave só de leitura** ("deploy key") no servidor. Criar o repositório e enviar o código é uma decisão sua (ele não tem nenhum segredo: o teste `dados-ficticios` vigia isso). Alternativa sem GitHub: copiar a pasta com `rsync` do seu PC.

```bash
git clone <endereço do repositório privado> ~/cybertec && cd ~/cybertec/deploy
cp .env.production.example .env && chmod 600 .env && nano .env     # preencha tudo (veja 4)
sudo mkdir -p /etc/cybertec && openssl rand -base64 48 | sudo tee /etc/cybertec/backup.key >/dev/null && sudo chmod 600 /etc/cybertec/backup.key
sudo cat /etc/cybertec/backup.key        # GUARDE ESSA FRASE FORA DO SERVIDOR (cofre de senhas e papel): sem ela, nenhuma cópia abre
docker compose --env-file .env up -d --build
./scripts/smoke.sh                       # tem que terminar com "Tudo certo."
./scripts/primeiro-admin.sh admin@suaempresa.com.br "Seu Nome"   # imprime o link para criar a senha; depois ative o MFA
```

## 4. O `.env` (o que preencher)

O modelo `deploy/.env.production.example` tem um comentário em cada linha. Os pontos de atenção:

- **Segredos**: gere cada um com `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`. **Todos diferentes.** As quatro senhas do banco, `MFA_ENCRYPTION_KEY`, `CHALLENGE_SECRET` e `ANEXOS_LINK_SECRET`. **Nunca** cole o `.env` em conversa, e-mail ou repositório.
- `SITE_ADDRESS` e `APP_URL`: o domínio real (a verificação de origem do sistema depende do `APP_URL`).
- **E-mail e Telegram continuam desligados** (`AVISOS_EMAIL_ATIVO=false`, `TELEGRAM_ENVIO_ATIVO=false`) até você aprovar um provedor e a primeira mensagem real (`docs/go-live.md`, itens 6 e 7).
- `BACKUP_BUCKET`: o bucket do passo 2.2. Com ele preenchido a cópia vai para a AWS; vazio, fica só no disco do servidor.

## 5. Backup e restauração

**Agendar** (todo dia às 03:10, com a hora do servidor): `sudo crontab -e` e acrescentar

```
10 3 * * * cd /home/ubuntu/cybertec/deploy && ./scripts/backup.sh >> /var/log/cybertec-backup.log 2>&1
```

Confira no dia seguinte que o arquivo apareceu em `s3://<bucket>/banco/`.

**Teste de restauração, uma vez por mês** (obrigatório: cópia que nunca foi restaurada é uma esperança, não um backup):

```bash
aws s3 cp s3://<bucket>/banco/<arquivo mais recente> .
./scripts/restaurar.sh <arquivo>     # restaura num banco de TESTE e mostra quantos clientes, máquinas e migrações voltaram
```

O banco real **não é tocado** nesse teste. Para **recuperar de verdade** depois de um desastre: `./scripts/restaurar.sh <arquivo> --producao` (pede para digitar SIM).

O que foi provado aqui, no Docker: a cópia sai criptografada; restaura com as 29 migrações e o administrador; uma **chave errada é recusada** (não abre).

## 6. Atualizar o sistema

`git pull` e `./scripts/deploy.sh`. Ele faz **primeiro um backup**, depois monta as imagens, aplica as migrações (a API só sobe se elas deram certo) e roda o `smoke.sh`. **Migração em produção só com a sua autorização** (regra do projeto): avise antes de atualizar.

## 7. Apontar os agentes para o servidor de verdade

- Nas máquinas **novas**, o instalador do pendrive usa `https://seu-dominio` (sem `ca.pem`, sem a etapa da "autoridade de teste"). Eu preparo esse kit quando o domínio estiver no ar.
- Nas máquinas **já instaladas na loja** (como a VENDAS): `agente.exe instalar --atualizar --servidor https://seu-dominio` troca o endereço mantendo o cadastro **se o token for aceito pelo servidor novo**; como o banco de produção é outro, **elas precisam se registrar de novo** (código de implantação novo). É o esperado: o banco da loja de teste não vai para a produção.
- O atalho "Abrir chamado" passa a abrir o portal real, porque tela e API estão no mesmo endereço.

## 8. O que ainda bloqueia o primeiro cliente real (`docs/go-live.md`)

Montar o servidor **não** libera cliente real. Continuam abertos, entre outros: prazos de retenção confirmados pelo contador ou advogado (item 8), teste no celular real (1), cabeçalhos conferidos **no servidor real** (2: rode `e2e/cabecalhos.spec.ts` contra o endereço), scanner de vírus para ligar anexos (3), números reais da página de emergência (4), provedor de e-mail e Telegram aprovados (6 e 7), certificado de assinatura do agente (A2), revisão de segurança por outra pessoa (A18, A20), migrações no banco de produção e prova das ações remotas na VM.

## 9. Custo mensal estimado (confirmar na página de preços da AWS no dia)

Servidor t3.medium em São Paulo + disco de 30 GB + IP elástico + buckets + tráfego + snapshots: **da ordem de US$ 45 a 70 por mês** (a região de São Paulo é mais cara que as dos EUA). Os backups em bucket custam centavos. O alerta de gasto do passo 2.1 existe para você nunca ser surpreendido.

## 10. Limites conhecidos deste desenho (por escolha do David)

- **Uma máquina só**: se o servidor cair, o sistema para até ele voltar (a restauração de snapshot ou de backup leva uns 30 a 60 minutos). Para a loja e poucos clientes é aceitável; o plano de contingência é a página de emergência (`/emergencia`) com o telefone e o WhatsApp.
- **O banco fica no mesmo servidor.** Atualização e backup do banco são nossos (os scripts fazem). Se o volume crescer, o caminho natural é mover o banco para um serviço gerenciado: o desenho não muda, só as três linhas de `DATABASE_*_URL`.
