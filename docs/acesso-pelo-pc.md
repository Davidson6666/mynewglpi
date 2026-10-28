# Acesso pelo PC: abrir chamado sem conta e sem senha

Decisão do David em 2026-10-28. Em vez de cada pessoa do cliente ter e-mail e senha, **o computador é o "usuário"**. Quem está na frente dele clica no atalho "Abrir chamado Cybertec", escolhe o próprio nome numa lista, escreve o título e a descrição, e envia. Também vê os chamados feitos naquele computador e confirma quando o técnico resolve.

## Como funciona (sem nada para digitar e sem arquivo com chave)

1. O agente (já instalado e aprovado pela equipe) tem a identidade do computador. Ele a usa para pedir ao servidor um **link de uso único que vale 5 minutos** (`POST /api/agente/link-pc`).
2. O atalho abre esse link no navegador (`/pc#token=...`). O navegador troca o link por uma **sessão curta do computador** (`POST /api/pc/entrar`): 8 horas no máximo, 1 hora parada.
3. Essa sessão é de um **usuário técnico do cliente**, um por máquina (`usuarios.maquina_id`): sem senha, sem login possível, preso a **uma máquina** e à **unidade dela**.
4. Tudo o mais é a regra que já existe para um usuário de cliente: quem vê qual chamado, comentários internos que nunca aparecem, isolamento entre clientes. Mais duas travas no banco (migração `0038`).

Por que não uma chave num `.txt`: qualquer pessoa que lesse o arquivo (outro usuário do PC, foto da tela, AnyDesk, vírus) abriria chamado como se fosse aquele PC, de qualquer lugar, e veria o histórico dele. A identidade do agente já fica guardada de forma protegida, então o link nasce dela e nada de duradouro fica à vista.

## O que o computador pode e não pode

| Pode | Não pode |
| --- | --- |
| Abrir chamado **sobre ele mesmo** (o banco recusa qualquer outra máquina ou nenhuma) | Ver outra máquina, nem a da mesma unidade |
| Ver os chamados que ele mesmo abriu | Ver chamados de outro computador ou de uma pessoa do cliente |
| Confirmar ou reabrir esses chamados | Entrar por senha, receber "esqueci a senha" ou ser editado como pessoa |
| | Convidar colegas, ver listas de usuários, ver o cliente ou o painel |

O computador **não aparece** como colega em nenhuma lista (usuários, cliente, equipe do cliente, contas para ligar a um nome) e o gestor do cliente **não consegue desativá-lo**.

## Quando o acesso desliga sozinho

- Máquina desativada, ou agente revogado (cópia de disco, remoção): o usuário técnico é desligado e as sessões acabam na hora.
- Um agente válido que pedir novo link liga de novo.
- Mudou de unidade ou de nome: o acesso acompanha.
- No máximo **20 links por hora** por máquina.

## Auditoria

Cada abertura do portal do PC grava `acesso_pc_aberto` (máquina, cliente, endereço de rede). O link e a sessão nunca aparecem.

## Ainda por fazer (plano combinado com o David)

1. ~~Base de segurança~~ (feita: migração `0038`, rotas, testes de isolamento).
2. **Agente e atalho:** o atalho pede o link ao agente por um canal local seguro e abre o navegador.
3. **Telas do PC:** escolher o nome (lista do "quem usa" mais "outra pessoa" com telefone), título e descrição; "Meus chamados deste PC"; confirmação.
4. **Painel da equipe:** "revogar acesso deste PC", último uso, "pessoa informada" no chamado.
5. **Aviso do Windows** quando o técnico resolve ("Chamado resolvido, clique para confirmar"), por um componente pequeno na sessão da pessoa.

## Pontos em aberto

- **Quem é a pessoa:** o nome escolhido na lista é **informado, não comprovado**. O chamado deve mostrar "pessoa informada".
- **Chamados de outras origens naquele PC** (aberto por telefone ou por uma pessoa com conta): hoje o computador só vê os que ele mesmo abriu. Mostrar todos os chamados da máquina é decisão a tomar na etapa 3.
- **Avisos por e-mail:** o usuário técnico não tem caixa de e-mail; o aviso de status por e-mail a ele é cancelado. O aviso na tela do PC (etapa 5) cobre isso.
- **Quem não tem agente** (Mac, Linux, celular, impressora): precisa de outro caminho (telefone, página de emergência).
- **Histórico em PC compartilhado:** mostrar só título, situação e última resposta, nunca a descrição inteira, para não expor o problema de um colega.
