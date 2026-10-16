# Etapa 1: Autenticação, perfis e permissões

Leia o `CLAUDE.md` antes de começar. Esta etapa é a base de tudo: nenhuma outra funcionalidade deve ser construída antes de esta estar concluída e testada.

## Objetivo

Criar o sistema de autenticação, os perfis de usuário e o modelo de permissões, incluindo o isolamento de dados entre clientes no banco. Ao final desta etapa, é possível criar usuários da equipe e de clientes, fazer login, e cada usuário só acessa o que sua permissão permite.

## Escopo

### Incluído
- Estrutura inicial do projeto (monorepo com `apps/web`, `apps/api` e `packages/shared`).
- Configuração do PostgreSQL com migrações e Row Level Security.
- Tabelas de usuários, perfis, permissões, vínculos de perfil e permissão, carteira de técnico, vínculo de usuário de cliente com unidades, convites e sessões de login.
- Login com e-mail e senha, recuperação de senha e expiração de sessão.
- Convite por e-mail para novos usuários definirem a senha.
- Autenticação em dois fatores (TOTP) opcional, obrigatória para técnicos, gestores e admins.
- Limitação de tentativas de login.
- Registro de login em novo dispositivo, com aviso por e-mail.
- Tela de login, tela de convite, tela de recuperação de senha e casca do layout com navegação por perfil.
- Gestão básica de usuários para o admin: criar, convidar, desativar, redefinir acesso e ajustar permissões.
- Tela inicial que muda conforme as permissões do usuário.
- Log de auditoria para login, falha de login, criação, desativação e alteração de permissões.

### Fora de escopo
- Clientes, máquinas e chamados (etapas 2 e 3).
- Notificações no Telegram (etapa 3 ou posterior).
- Painel do gestor com indicadores (etapa 6).
- Qualquer integração com o agente ou com o AnyDesk.

## Requisitos detalhados

### Banco de dados
- Crie as tabelas: `usuarios`, `perfis`, `permissoes`, `perfil_permissoes`, `usuario_permissoes`, `usuario_carteira`, `usuario_cliente`, `convites`, `sessoes_login`, `auditoria`.
- Em `usuario_cliente`, o vínculo com unidades deve ser explícito. Como as unidades ainda não existem nesta etapa, crie a tabela com a chave estrangeira prevista e documente que ela será populada na etapa 2.
- `auditoria` e demais tabelas de histórico: somente inserção. Crie um papel de banco para a aplicação sem permissão de `UPDATE` ou `DELETE` nelas, e teste isso.
- Ative RLS nas tabelas que contêm dados de cliente. Mesmo que esta etapa não tenha clientes reais, deixe a estrutura pronta e documentada.
- Use `timestamptz` em todas as datas, em UTC.
- Use UUID como chave primária.

### Permissões
- Defina a lista fixa de permissões no código, como enum tipado, e carregue no banco a partir dessa lista. Permissões iniciais: `ver_chamados`, `atender_chamados`, `abrir_chamados`, `ver_clientes_carteira`, `ver_todos_clientes`, `ver_maquinas`, `conectar_remoto`, `ver_sessoes_remotas`, `ver_relatorios`, `gerenciar_usuarios`, `gerenciar_configuracoes`, `ver_auditoria`.
- Crie os cinco perfis iniciais (admin, gestor, técnico, técnico com acesso amplo e cliente) com as permissões definidas no `CLAUDE.md`, como seed versionado.
- Permissões de usuário se somam às do perfil. Crie um teste que verifique a combinação.
- Crie um middleware de autorização na API que recebe a permissão necessária e rejeita a requisição caso o usuário não a tenha. Use esse middleware em todas as rotas desta etapa.

### Autenticação
- Senhas: Argon2id, com parâmetros documentados.
- Sessões: token opaco em cookie `httpOnly`, `secure` e `sameSite=strict`. Armazene apenas o hash do token.
- Expiração por inatividade e expiração absoluta, com valores configuráveis.
- Revogação imediata: quando um usuário é desativado, todas as sessões dele são revogadas no mesmo instante, mesmo que o token ainda seja válido.
- Limite de tentativas: após N falhas em uma janela de tempo, bloqueie temporariamente o acesso àquele e-mail e àquele IP. Valores configuráveis.
- Mensagens de erro de login não revelam se o e-mail existe.
- Recuperação de senha: link de uso único, com expiração curta. A resposta da solicitação é sempre a mesma, existindo ou não a conta.

### Convites
- Somente admin e gestor podem convidar usuários.
- Convite expira em prazo configurável e é de uso único.
- Usuários de cliente só podem ser convidados por quem tem permissão sobre aquele cliente.

### Interface
- Tela de login com campos claros e mensagens em português.
- Tela inicial após login: técnico cai na fila (placeholder nesta etapa), gestor cai no painel (placeholder), admin cai na gestão de usuários, cliente cai na tela de "Meus chamados" (placeholder).
- Quem tem mais de um perfil de visão vê um botão no topo para alternar.
- Layout responsivo: nenhuma tela pode gerar rolagem horizontal no celular.
- Modo escuro e claro, com tokens de cor definidos em `docs/design.md`.
- Estados de carregamento, erro e vazio em todas as telas.

## Critérios de aceite

Todos precisam passar por teste automatizado.

1. Um usuário sem permissão `gerenciar_usuarios` recebe 403 ao tentar criar um usuário, mesmo chamando a API diretamente.
2. Um usuário de cliente não consegue listar ou acessar dados de outro cliente, mesmo com ID válido. Esse teste roda no banco e na API.
3. Um usuário desativado perde o acesso imediatamente, com sessão ainda válida.
4. Um convite expirado ou já usado não permite criar conta.
5. Após o limite de tentativas, o login é bloqueado temporariamente e a mensagem não revela se o e-mail existe.
6. A tabela `auditoria` não aceita `UPDATE` nem `DELETE` quando executado com o papel da aplicação.
7. Senhas não aparecem em texto puro no banco nem em log.
8. Cookie de sessão tem os atributos `httpOnly`, `secure` e `sameSite=strict`.
9. Recuperação de senha responde da mesma forma para e-mail existente e inexistente.
10. Login em dispositivo novo gera registro em `sessoes_login` e aviso por e-mail.
11. Todas as telas desta etapa funcionam em largura de celular sem rolagem horizontal.
12. A tela inicial exibida corresponde ao conjunto de permissões do usuário, testada para cada um dos cinco perfis.

## Entregáveis

- Código das migrações, seeds e modelos.
- Middleware de autorização documentado.
- Suíte de testes, com os testes de isolamento marcados para execução obrigatória.
- `docs/etapa-1.md` com decisões tomadas, parâmetros de segurança escolhidos e pendências.
- README atualizado com como rodar o projeto localmente e como executar os testes.

## Ordem sugerida

1. Estrutura do monorepo, configuração de TypeScript, lint e testes.
2. Banco de dados, migrações e papel de aplicação com permissões restritas.
3. Seeds de permissões e perfis, com teste de combinação.
4. Autenticação: login, sessão, logout e revogação.
5. Limite de tentativas e recuperação de senha.
6. Convites e criação de usuários.
7. Middleware de autorização e aplicação nas rotas.
8. Interface de login, convite, recuperação e casca do layout.
9. Tela inicial por perfil e alternância de visão.
10. Auditoria e aviso de novo dispositivo.
11. Suíte completa, incluindo isolamento, e documentação.

## Quando parar

Pare e pergunte ao David se encontrar:
- Ambiguidade em alguma permissão ou em algum perfil.
- Necessidade de alterar tabelas de histórico já criadas.
- Dúvida sobre parâmetros de segurança com impacto para o usuário, como tempo de sessão.
