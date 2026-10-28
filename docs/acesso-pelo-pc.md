# Acesso pelo PC: abrir chamado sem conta e sem senha

Decisão do David em 2026-10-28. Em vez de cada pessoa do cliente ter e-mail e senha, **o computador é o "usuário"**. Quem está na frente dele clica no atalho "Abrir chamado Cybertec", escolhe o próprio nome numa lista, escreve o título e a descrição, e envia. Também vê os chamados feitos naquele computador e confirma quando o técnico resolve.

## Como funciona (sem nada para digitar e sem arquivo com chave)

1. O agente (já instalado e aprovado pela equipe) tem a identidade do computador. **A cada poucos minutos o serviço do agente pede ao servidor um link** para o portal daquele computador (`POST /api/agente/link-pc`) e **grava esse link dentro do próprio arquivo do atalho** na área de trabalho. O link vale **12 minutos** e é renovado a cada 4.
2. A pessoa clica no atalho: o navegador abre `https://.../pc#token=...`. A página troca o link por uma **sessão curta do computador** (`POST /api/pc/entrar`): 8 horas no máximo, 1 hora parada. Nada é digitado.
3. O **primeiro navegador** que usa o link fica dono dele pelos minutos que ele ainda vale: um segundo clique no mesmo navegador abre de novo, mas **outro navegador** (uma cópia do arquivo levada para fora) recebe "este link venceu ou já foi usado".
4. Essa sessão é de um **usuário técnico do cliente**, um por máquina (`usuarios.maquina_id`): sem senha, sem login possível, preso a **uma máquina** e à **unidade dela**.
5. Tudo o mais é a regra que já existe para um usuário de cliente (quem vê qual chamado, comentários internos que nunca aparecem, isolamento entre clientes), mais duas travas no banco (migração `0038`).

### Por que assim (e não uma chave num `.txt`, nem uma porta local)

- **Chave num arquivo:** qualquer pessoa que lesse o arquivo (outro usuário do PC, foto, AnyDesk, vírus) abriria chamado como se fosse aquele PC, de qualquer lugar, para sempre. Aqui o que está no arquivo **vale minutos** e só serve a um navegador.
- **Porta local no agente (descartada em 2026-10-28):** o atalho chamaria o serviço por `127.0.0.1`. As regras automáticas do projeto proíbem isso: **o agente não abre porta nenhuma, não chama programa externo e só um pacote fala com a rede**, e a LEIA-ME do kit promete ao cliente "o agente não abre portas". Um servidor local rodando como SYSTEM também ampliaria o que um invasor poderia atacar no PC do cliente. Por isso o serviço apenas **escreve um arquivo**, o que o agente já faz.
- O atalho é um arquivo comum da área de trabalho pública: qualquer pessoa que já usa o PC consegue clicar nele. Quem o copiasse de longe teria um link de minutos, que a pessoa legítima provavelmente já usou primeiro.

## O que o computador pode e não pode

| Pode | Não pode |
| --- | --- |
| Abrir chamado **sobre ele mesmo** (o banco recusa qualquer outra máquina ou nenhuma) | Ver outra máquina, nem a da mesma unidade |
| Ver **todos os chamados da máquina**, de qualquer origem, como uma linha (número, título, situação, data) | Ver a descrição, os comentários ou o autor de um chamado que ele não abriu |
| Abrir em detalhe, comentar, confirmar ou reabrir os chamados que ele mesmo abriu | Entrar por senha, receber "esqueci a senha" ou ser editado como pessoa |
| Ver os **nomes** (sem e-mail) listados para o computador, para escolher quem está abrindo | Convidar colegas, ver listas de usuários, ver o cliente ou o painel |

O chamado guarda o nome escolhido em "Quem pediu", marcado como **"informado no PC-XXX"**: o nome é dito pela pessoa, **não comprovado**.

O computador **não aparece** como colega em nenhuma lista (usuários, cliente, equipe do cliente, contas para ligar a um nome) e o gestor do cliente **não consegue desativá-lo** (defeito achado pelo teste de isolamento e corrigido na `0038`).

## Quando o acesso desliga sozinho

- Máquina desativada, ou agente revogado (cópia de disco, remoção): o usuário técnico é desligado e as sessões acabam na hora.
- Um agente válido que pedir novo link liga de novo.
- Mudou de unidade ou de nome: o acesso acompanha.
- No máximo **30 links por hora** por máquina (a renovação usa 15). Os links vencidos são apagados a cada novo.

## O que o serviço faz com o atalho

- Só mexe no arquivo **`Abrir chamado Cybertec.url` da área de trabalho pública** e só se ele for **o atalho do computador** (endereço `https://host/pc`). O atalho antigo "com conta" (`agente atalho criar --conta`) e qualquer outro arquivo ficam como estão.
- **Não cria** o atalho: quem cria é o instalador (`agente atalho criar`), que grava só a página de entrada, sem segredo. Em até um minuto o serviço coloca o primeiro link.
- **Permissão (achada no primeiro teste real, 2026-10-28, corrigida no agente 0.14.1):** o serviço roda como a conta restrita `NT SERVICE\CybertecAgente`, que a área de trabalho pública não cita. Na 0.14.0 ele não conseguia nem ler o arquivo e saía calado, e o atalho ficava sem link. Agora o instalador (administrador), ao criar o atalho, aplica ao **arquivo do atalho, e só a ele**, uma permissão protegida (`SDDLAtalho`): SYSTEM e administradores controle total, **o serviço leitura e gravação**, e os usuários só leitura e execução (qualquer pessoa abre; ninguém além deles altera). **Nada muda na pasta da área de trabalho.** O serviço regrava o arquivo **no próprio lugar** (não cria arquivo temporário na pasta). Quem reinstalar o agente recebe a permissão de novo.
- Se o servidor recusar (máquina ainda não aprovada, sem internet), o atalho fica como está e o diário registra **uma linha por tipo de problema**, nunca o link nem o token: `atalho_pc_recusado` (servidor recusou: máquina pendente de aprovação ou acesso desligado), `atalho_pc_falhou:rede|servidor|resposta`, `atalho_pc_sem_acesso` (o serviço não consegue ler o arquivo), `atalho_pc_nao_gravou`, `atalho_pc_link_invalido`, `atalho_pc_sem_identidade`, `atalho_pc_sem_pasta`; ao voltar a funcionar, `atalho_pc_voltou`. Depois de uma falha o serviço espera 3 minutos antes de pedir de novo, para não gastar o limite de 30 links por hora.
- **Máquina nova pendente:** quem desinstala e reinstala o agente registra a máquina de novo e ela fica **pendente até a equipe aprovar**; sem aprovação o servidor responde 409 e o atalho não ganha link.
- O ícone é o "C" vermelho da marca, embutido no `agente.exe`.

## Auditoria

Cada abertura do portal do PC grava `acesso_pc_aberto` (máquina, cliente, endereço de rede). O link e a sessão nunca aparecem.

## Estado do plano combinado com o David

1. ~~Base de segurança~~ (feita: migrações `0038` a `0040`, rotas, testes de isolamento).
2. ~~Agente e atalho~~ (feito, agente 0.14.0): o serviço mantém o link do atalho; verificado com as regras do agente e com a API real.
3. ~~Telas do PC~~ (feitas): escolher o nome (lista do "quem usa" mais "outra pessoa"), título, descrição, urgência (começa em "Média"), telefone opcional; "Chamados deste computador"; confirmação "Sim, está funcionando" / "O problema continua".
4. ~~Painel da equipe~~ (feito, migração `0041`): na ficha da máquina, **"Portal do computador"** mostra a situação, o **último uso** e quantos chamados ele abriu, e permite **desligar** e **religar** o acesso (pede confirmação; desligar tira a pessoa do portal na hora, o agente passa a receber 409 e os links ainda não usados morrem). Só quem pode editar máquinas do cliente; fica na auditoria como mudança da máquina. As colunas são somente-leitura para a aplicação. Na ficha do chamado, "Quem pediu" ganha a nota **"Nome informado pela pessoa no computador. Não foi comprovado."**
5. **Aviso do Windows** quando o técnico resolve ("Chamado resolvido, clique para confirmar"). *(adiado por decisão do David em 2026-10-28: por enquanto vale o aviso no topo da página, opção (b); ver abaixo)*

### O aviso do Windows e as regras do agente

Mostrar um aviso na tela exige um programa rodando na sessão da pessoa. O agente **não pode** iniciar programas (regra do projeto). Caminhos possíveis, a decidir com o David: (a) um componente separado, instalado pelo instalador como tarefa agendada no logon, fora do agente; (b) o próprio atalho abrir a página de confirmação (a pessoa só vê quando clica); (c) e-mail à pessoa escolhida, quando o SES estiver pronto. **Decisão do David (2026-10-28): fica a (b) por enquanto**: a confirmação aparece no topo da página "Chamados deste computador", que o atalho abre. A (c) vem com o SES.

## Pontos em aberto

- **Quem é a pessoa:** o nome escolhido na lista é **informado, não comprovado**.
- **Avisos por e-mail:** o usuário técnico não tem caixa de e-mail; o aviso de status por e-mail a ele é cancelado.
- **Quem não tem agente** (Mac, Linux, celular, impressora): precisa de outro caminho (telefone, página de emergência).
- **Histórico em PC compartilhado:** os chamados de outras origens aparecem só como linha (título, situação e data), nunca a descrição.
- **Agente 0.14.0 só depois do deploy:** um servidor anterior não tem `link-pc` nem o campo de e-mail da pessoa.

**Provado em máquina real (2026-10-28):** agente 0.14.1 atualizado por cima, máquina aprovada, o atalho recebeu o link e o David abriu um chamado por ele.
