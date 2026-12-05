import type { Permissao } from '@glpi/shared';

// The text of the Help page (docs/superpowers/specs/2026-12-04-pagina-de-ajuda-design.md). Written for a manager who does not follow
// the development, in plain Portuguese. Rule of the project (CLAUDE.md, section 10): every new function or visible change goes here in
// the same commit. Each "mudança" must exist, with the same date, in docs/progresso.md or in a spec: nothing is made up.

export const GRUPOS_DE_AJUDA = [
  'Atendimento',
  'Cadastros',
  'Máquinas e frota',
  'Comercial',
  'Conhecimento e conformidade',
  'Configurações',
] as const;
export type GrupoDeAjuda = (typeof GRUPOS_DE_AJUDA)[number];

export interface MudancaDeAjuda {
  /** AAAA-MM-DD. */
  data: string;
  texto: string;
}

export interface SecaoDeAjuda {
  /** Used in the address of the section (#id) and as the key. */
  id: string;
  rotulo: string;
  grupo: GrupoDeAjuda;
  /** Where the screen lives; null when it is not a menu (the screen of one machine). */
  caminho: string | null;
  /** Who gets the "Abrir a tela" button. Empty = the whole team. */
  permissoes: Permissao[];
  paraQueServe: string;
  naTela: string[];
  /** Newest first. */
  mudancas: MudancaDeAjuda[];
  quemPode: string;
}

export const SECOES_DE_AJUDA: SecaoDeAjuda[] = [
  // ---------------------------------------------------------------- Atendimento
  {
    id: 'fila',
    rotulo: 'Fila de chamados',
    grupo: 'Atendimento',
    caminho: '/fila',
    permissoes: ['atender_chamados'],
    paraQueServe:
      'É a tela de quem atende. Mostra os chamados abertos pelos clientes, do mais urgente para o menos urgente, e é de onde o técnico assume um chamado e o conduz até o fim.',
    naTela: [
      'Filtros no topo: todos os abertos, meus, minha carteira, sem responsável e atrasados.',
      'Cada chamado mostra número, cliente, urgência, título e quanto falta para o prazo (SLA).',
      'O tempo parado em “aguardando cliente” ou “aguardando peça” não conta no prazo.',
      'Ao abrir um chamado: histórico, comentários (os internos o cliente nunca vê), troca de status e a máquina ligada.',
    ],
    mudancas: [],
    quemPode:
      'Técnicos, gestor e administrador. O técnico vê os chamados dos clientes da carteira dele; o técnico com acesso amplo, o gestor e o administrador veem todos.',
  },
  {
    id: 'painel',
    rotulo: 'Painel do gestor',
    grupo: 'Atendimento',
    caminho: '/painel',
    permissoes: ['ver_relatorios'],
    paraQueServe:
      'Resumo para quem gerencia: como está o atendimento e como está o parque de máquinas dos clientes, numa tela só.',
    naTela: [
      'Chamados: números do atendimento, incluindo os atrasados no prazo.',
      'Fila geral, do chamado de maior risco para o de menor.',
      'Carga por técnico: quantos chamados cada um tem e quantos estão atrasados.',
      'Resumo das máquinas: quantas têm o agente e quais estão sem contato.',
      'Avisos sobre o inventário: prazo de guarda dos dados e máquinas com número de série diferente do cadastrado.',
    ],
    mudancas: [],
    quemPode:
      'Gestor e administrador. Quem tem as duas funções (atender e gerenciar) alterna entre a Fila e o Painel por um botão no topo.',
  },
  {
    id: 'emergencia',
    rotulo: 'Contato de emergência',
    grupo: 'Atendimento',
    caminho: '/emergencia',
    permissoes: [],
    paraQueServe:
      'Página que abre sem entrar no sistema, para o cliente que está sem internet ou sem acesso e precisa falar com a loja agora.',
    naTela: [
      'Telefone e WhatsApp de emergência.',
      'Os feriados fechados dos próximos dias, para o cliente saber quando a loja não atende.',
    ],
    mudancas: [],
    quemPode:
      'Qualquer pessoa, até sem conta. O link “Sem internet? Contato de emergência” aparece no rodapé das telas.',
  },

  // ---------------------------------------------------------------- Cadastros
  {
    id: 'clientes',
    rotulo: 'Clientes',
    grupo: 'Cadastros',
    caminho: '/clientes',
    permissoes: ['ver_clientes_carteira', 'ver_todos_clientes'],
    paraQueServe:
      'Lista das empresas atendidas. Cada cliente tem a própria página, com tudo dele reunido: máquinas, ficha, rede, backup, orçamentos e pessoas.',
    naTela: [
      'Máquinas do cliente, separadas por unidade e setor.',
      'Ficha do cliente: dados gerais, contatos-chave, equipamentos de rede e campos extras livres, com as senhas guardadas em cofre.',
      'Rede: mapa dos equipamentos de rede por unidade e setor.',
      'Backup: como está o backup do cliente (o do Windows e o de programas de terceiros).',
      'Orçamentos de melhoria das máquinas, para imprimir em PDF.',
      'Unidades e setores, contratos e pessoas (quem usa cada computador).',
      'Implantação: códigos para instalar o agente, ações remotas em todas as máquinas do cliente e ações agendadas.',
    ],
    mudancas: [
      {
        data: '2026-12-05',
        texto:
          'Na lista de máquinas do cliente, dois filtros novos: Situação (online, offline ou sem agente) e Ordenar por (nome, últimas adicionadas, contato mais recente ou sem contato há mais tempo). Cada máquina mostra a data em que foi cadastrada.',
      },
      {
        data: '2026-11-14',
        texto:
          'Novas abas Rede (mapa de rede por unidade e setor) e Backup (situação do backup do cliente). Também ações agendadas e repetidas, por exemplo a limpeza todo mês às 22h.',
      },
      {
        data: '2026-11-07',
        texto:
          'Nova aba Ficha do cliente, com as senhas dos equipamentos guardadas criptografadas. Dá para exportar em planilha e PDF e importar a planilha para revisão. O Bling pode propor o cadastro pelo CNPJ.',
      },
      {
        data: '2026-11-05',
        texto:
          'Novo orçamento de melhoria das máquinas (itens e preços da loja), guardado no sistema e impresso em PDF para o cliente.',
      },
    ],
    quemPode:
      'Técnico vê só os clientes da carteira dele. Técnico com acesso amplo, gestor e administrador veem todos. Senhas da ficha: só gestor e administrador, e cada vez que alguém mostra uma senha isso fica registrado.',
  },
  {
    id: 'carteira',
    rotulo: 'Carteira dos técnicos',
    grupo: 'Cadastros',
    caminho: '/carteira',
    permissoes: ['gerenciar_carteira'],
    paraQueServe:
      'Define quais clientes cada técnico atende. É a carteira que decide o que o técnico enxerga no sistema.',
    naTela: [
      'Uma linha por técnico, com os clientes da carteira dele.',
      'Marcar ou desmarcar clientes para cada técnico.',
    ],
    mudancas: [],
    quemPode:
      'Gestor e administrador. O técnico nunca vê clientes que não estão na carteira dele, nem acessando o endereço direto.',
  },
  {
    id: 'importar',
    rotulo: 'Importar planilha',
    grupo: 'Cadastros',
    caminho: '/importar',
    permissoes: ['importar_cadastros'],
    paraQueServe:
      'Cadastra vários clientes, unidades ou máquinas de uma vez a partir de uma planilha, em vez de digitar um por um.',
    naTela: [
      'Modelos de planilha para baixar e preencher.',
      'Conferência antes de gravar: mostra as linhas válidas e as linhas com erro, cada uma com o motivo.',
    ],
    mudancas: [],
    quemPode: 'Gestor e administrador.',
  },
  {
    id: 'usuarios',
    rotulo: 'Usuários',
    grupo: 'Cadastros',
    caminho: '/usuarios',
    permissoes: ['gerenciar_usuarios'],
    paraQueServe:
      'Cadastro de quem usa o sistema: equipe da loja e usuários dos clientes. Aqui se convida gente nova e se ajusta o que cada pessoa pode fazer.',
    naTela: [
      'Lista de usuários ativos, com perfil e situação.',
      'Convites pendentes e o botão “Convidar usuário”.',
      'Na página de cada usuário: perfis e permissões individuais (dá para liberar ou tirar uma permissão só daquela pessoa).',
    ],
    mudancas: [],
    quemPode:
      'Só o administrador. O gestor pode apenas convidar pessoas, pelo menu da conta, na tela Convites.',
  },

  // ---------------------------------------------------------------- Máquinas e frota
  {
    id: 'maquina',
    rotulo: 'Tela de uma máquina',
    grupo: 'Máquinas e frota',
    caminho: null,
    permissoes: ['ver_maquinas'],
    paraQueServe:
      'Não tem menu próprio: abre ao clicar numa máquina. Reúne tudo de um computador, e foi aqui que mais coisa nova entrou. O “agente” é o programa pequeno instalado no computador, que mede, informa o sistema e cumpre os pedidos da equipe.',
    naTela: [
      'Visão geral: dados da máquina, nota, quem usa e as especificações (processador, memória, discos, monitores e saúde).',
      'Chamados daquela máquina.',
      'Agente: versão instalada e as últimas conversas com o sistema.',
      'Upgrade: relatório que diz se vale melhorar a máquina ou trocar, com preços de referência.',
      'Ajustes: lista de ajustes do Windows (privacidade, desempenho, aparência, remoção de programas) que se aplica e se desfaz, um a um.',
      'Ações: reparos, limpeza, rede, reiniciar, buscar atualizações, medir temperatura e papel de parede.',
      'Histórico de tudo que aconteceu na máquina.',
    ],
    mudancas: [
      {
        data: '2026-11-21',
        texto:
          'Ajustes do Windows ganharam as preferências de cada pessoa que está com a sessão aberta e a remoção de programas da Loja e do OneDrive (esta não tem como desfazer, e a tela avisa).',
      },
      {
        data: '2026-11-19',
        texto:
          'Nova aba Ajustes: dezenas de ajustes do Windows de uma lista fixa, cada um com “desfazer”. O computador guarda como estava antes.',
      },
      {
        data: '2026-11-15',
        texto:
          'Relatório de upgrade bem mais detalhado: slots de memória livres, memória soldada, tipo de memória, processador e veredito de melhorar ou trocar.',
      },
      {
        data: '2026-11-14',
        texto:
          'A máquina passou a informar quando foi o último backup do Windows e se o mais recente falhou.',
      },
      {
        data: '2026-11-06',
        texto:
          'Troca do papel de parede de quem está logado, em uma máquina ou em várias de uma vez.',
      },
      {
        data: '2026-11-05',
        texto:
          'Reparos pelo sistema (correção rápida e profunda, rede, buscar atualizações), medir temperatura, parar ou iniciar serviços e desinstalar programa.',
      },
    ],
    quemPode:
      'Quem vê a máquina (a carteira do técnico vale). Ações remotas, aplicar ajustes e remover programas: só gestor e administrador. O técnico vê o estado dos ajustes, mas não aplica nem desfaz.',
  },
  {
    id: 'frota',
    rotulo: 'Frota',
    grupo: 'Máquinas e frota',
    caminho: '/frota',
    permissoes: ['ver_relatorios'],
    paraQueServe:
      'Visão de todas as máquinas com o agente instalado: quantas estão ligadas, em que versão estão e quais sumiram. O sistema também avisa a equipe no Telegram quando muitas máquinas caem juntas.',
    naTela: [
      'Total de máquinas e quantas estão online agora.',
      'Quadro “Por versão do agente” e quadro “Por cliente”.',
      'Lista “Sem contato”, com as máquinas que não falam com o sistema há tempo.',
    ],
    mudancas: [
      {
        data: '2026-12-03',
        texto:
          'Alertas da frota: o sistema avisa no Telegram quando muitas máquinas ficam sem contato ao mesmo tempo. Um vigia no servidor da loja também avisa de serviço parado, disco cheio e backup atrasado.',
      },
      {
        data: '2026-11-28',
        texto: 'Criação do painel Frota.',
      },
    ],
    quemPode: 'Gestor e administrador. Respeita a carteira como o resto do sistema.',
  },
  {
    id: 'problemas',
    rotulo: 'Problemas',
    grupo: 'Máquinas e frota',
    caminho: '/problemas',
    permissoes: ['ver_maquinas'],
    paraQueServe:
      'Lista os problemas que as próprias máquinas relataram (por exemplo, o agente não subiu), cada um com a causa em português e o passo a passo para o técnico resolver, sem abrir arquivo de log na máquina do cliente.',
    naTela: [
      'Problemas recentes por cliente e por máquina, com o nível (informação, aviso ou erro).',
      'Para cada problema: o que aconteceu, por quê e como resolver.',
    ],
    mudancas: [
      {
        data: '2026-11-15',
        texto:
          'Nova página de diagnóstico: a máquina manda só um código do problema e a data, e o sistema mostra a explicação e o passo a passo. Os dados ficam 30 dias.',
      },
    ],
    quemPode:
      'Equipe que vê máquinas, dentro da carteira. Cada consulta aos problemas de um cliente fica registrada.',
  },
  {
    id: 'lotes',
    rotulo: 'Lotes de ajustes',
    grupo: 'Máquinas e frota',
    caminho: '/lotes',
    permissoes: ['ver_maquinas'],
    paraQueServe:
      'Aplica (ou desfaz) uma lista de ajustes do Windows em várias máquinas de um cliente de uma vez, sem clicar máquina por máquina. O servidor cuida da fila e dá para fechar a tela.',
    naTela: [
      'Lista de lotes, cada um com contadores: na fila, em andamento, concluídas, puladas, com falha e canceladas.',
      '“Ver máquinas” mostra o estado de cada máquina do lote e o motivo de cada pulo ou falha.',
      '“Novo lote”: escolhe o cliente, até 100 máquinas, o pacote (ou ajustes soltos) e se é para aplicar ou desfazer. Antes de lançar, mostra quantas máquinas entram e quais serão puladas e por quê.',
      'Pacotes: listas com nome para reusar (de um cliente ou gerais).',
      'Cancelar lote e “Refazer puladas e com falha”.',
    ],
    mudancas: [
      {
        data: '2026-12-04',
        texto:
          'Tela nova. Cada máquina só pode estar em um lote por vez. Ajuste avançado ou sem desfazer pede a frase “sim quero aplicar em N máquinas”.',
      },
    ],
    quemPode:
      'Todos que veem máquinas podem olhar. Criar pacote, lançar, cancelar e refazer: só gestor e administrador.',
  },
  {
    id: 'versoes-do-agente',
    rotulo: 'Versões do agente',
    grupo: 'Máquinas e frota',
    caminho: '/configuracoes/agente',
    permissoes: ['gerenciar_configuracoes'],
    paraQueServe:
      'Controla qual versão do agente cada máquina recebe. Quando sai uma versão nova, as máquinas se atualizam sozinhas, e aqui se vê como está indo.',
    naTela: [
      'Situação: quantas máquinas estão em cada versão.',
      'Versões publicadas e qual é a estável.',
      'Liberação em etapas: oferecer uma versão nova primeiro a poucas máquinas ou clientes (piloto), depois promover para todas ou encerrar.',
      'Resultados das últimas tentativas de atualização.',
    ],
    mudancas: [
      {
        data: '2026-12-03',
        texto:
          'Liberação em etapas: a versão nova vai antes para máquinas ou clientes escolhidos. Se as máquinas que atualizaram sumirem, o piloto pausa sozinho e a equipe é avisada no Telegram.',
      },
    ],
    quemPode:
      'Só o administrador, pelo menu da conta (nome no canto superior direito).',
  },

  // ---------------------------------------------------------------- Comercial
  {
    id: 'precos',
    rotulo: 'Preços de referência',
    grupo: 'Comercial',
    caminho: '/precos',
    permissoes: ['fazer_orcamentos'],
    paraQueServe:
      'Tabela de preços aproximados das peças (SSD, memória, computador novo) que alimenta o relatório de upgrade e os orçamentos.',
    naTela: [
      'Peças agrupadas por categoria.',
      'Para cada peça: preço mínimo, mediano e máximo, número de lojas consultadas e a data de preenchimento.',
      'Botões Salvar e Apagar em cada linha.',
    ],
    mudancas: [
      {
        data: '2026-11-05',
        texto:
          'Os preços da loja passaram a ser usados nos orçamentos de melhoria das máquinas, que podem ser impressos em PDF.',
      },
    ],
    quemPode: 'Administrador, gestor e técnico. O técnico faz orçamento só dos clientes da carteira dele.',
  },
  {
    id: 'bling',
    rotulo: 'Bling',
    grupo: 'Comercial',
    caminho: '/configuracoes/bling',
    permissoes: ['gerenciar_configuracoes'],
    paraQueServe:
      'Liga o sistema ao Bling só para ler: a ficha de um cliente pode buscar o cadastro dele (razão social, endereço, telefone) pelo CNPJ. O sistema nunca grava no Bling e nunca traz pedido, nota ou valor.',
    naTela: [
      'Situação da conexão com o Bling.',
      'Botão “Conectar” para autorizar a leitura.',
    ],
    mudancas: [
      {
        data: '2026-11-07',
        texto:
          'Conector criado. Vem desligado e ainda não foi provado contra o Bling de verdade: na primeira conexão é preciso conferir um cliente real.',
      },
    ],
    quemPode: 'Só o administrador, pelo menu da conta.',
  },

  // ---------------------------------------------------------------- Conhecimento e conformidade
  {
    id: 'artigos',
    rotulo: 'Artigos',
    grupo: 'Conhecimento e conformidade',
    caminho: '/artigos',
    permissoes: ['atender_chamados'],
    paraQueServe:
      'Base de conhecimento da loja: soluções e instruções escritas para a equipe consultar e, quando o artigo é público, para os clientes lerem no portal.',
    naTela: [
      'Filtros: todos, internos, públicos, para revisar e arquivados.',
      'Criar e editar artigos.',
    ],
    mudancas: [],
    quemPode: 'Quem atende chamados. Artigo interno é só da equipe; o público aparece no portal do cliente.',
  },
  {
    id: 'relatorios',
    rotulo: 'Relatórios',
    grupo: 'Conhecimento e conformidade',
    caminho: '/relatorios',
    permissoes: ['ver_relatorios', 'atender_chamados'],
    paraQueServe:
      'Números do atendimento por período, para acompanhar o trabalho e conversar com o cliente com dados.',
    naTela: [
      'Escolha do relatório, do período (de e até), do cliente, da unidade e da etiqueta.',
      'Campo de recomendações da equipe, que entra no relatório.',
      'Mensagem clara quando não há nada no período.',
    ],
    mudancas: [],
    quemPode: 'Quem atende chamados e quem vê relatórios. Gestor e administrador veem todos os clientes; o técnico, só a carteira.',
  },
  {
    id: 'lgpd',
    rotulo: 'Solicitações LGPD',
    grupo: 'Conhecimento e conformidade',
    caminho: '/lgpd',
    permissoes: ['atender_solicitacoes_lgpd'],
    paraQueServe:
      'Pedidos de clientes para receber uma cópia dos dados deles ou para apagá-los, como manda a lei de proteção de dados (LGPD).',
    naTela: [
      'Lista de pedidos com o tipo e a situação.',
      'Gerar a cópia dos dados, recusar o pedido ou executar a exclusão, sempre com confirmação.',
      'Observações internas de cada pedido.',
    ],
    mudancas: [],
    quemPode: 'Gestor e administrador. A exclusão respeita os prazos de guarda que a lei exige.',
  },

  // ---------------------------------------------------------------- Configurações
  {
    id: 'expediente',
    rotulo: 'Expediente, feriados e prazos',
    grupo: 'Configurações',
    caminho: '/configuracoes/expediente',
    permissoes: ['gerenciar_expediente'],
    paraQueServe:
      'Define quando a loja atende e quanto tempo cada chamado pode levar. É daqui que o sistema sabe se um chamado está atrasado.',
    naTela: [
      'Horário de atendimento.',
      'Feriados.',
      'Prazos padrão (SLA) por urgência.',
    ],
    mudancas: [],
    quemPode: 'Gestor e administrador, pelo menu da conta (nome no canto superior direito).',
  },
  {
    id: 'convites',
    rotulo: 'Convites',
    grupo: 'Configurações',
    caminho: '/convites',
    permissoes: ['convidar_usuarios'],
    paraQueServe:
      'Convida pessoas por e-mail para criarem a conta no sistema, sem o administrador precisar cadastrar uma por uma.',
    naTela: ['Convites pendentes.', 'Botão “Convidar usuário”.'],
    mudancas: [],
    quemPode:
      'Quem pode convidar, pelo menu da conta. O administrador convida pela tela Usuários.',
  },
];

const semAcento = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** The n most recent changes of all the sections, newest first; the order of the list breaks a tie on the date. */
export function novidades(
  secoes: readonly Pick<SecaoDeAjuda, 'id' | 'rotulo' | 'mudancas'>[],
  n: number,
): { secao: (typeof secoes)[number]; mudanca: MudancaDeAjuda }[] {
  return secoes
    .flatMap((secao, i) => secao.mudancas.map((mudanca, j) => ({ secao, mudanca, i, j })))
    .sort((a, b) => b.mudanca.data.localeCompare(a.mudanca.data) || a.i - b.i || a.j - b.j)
    .slice(0, n)
    .map(({ secao, mudanca }) => ({ secao, mudanca }));
}

/** The sections that talk about the term (ignores case and accents). An empty term gives them all. */
export function buscar(secoes: readonly SecaoDeAjuda[], termo: string): SecaoDeAjuda[] {
  const t = semAcento(termo).trim();
  if (t === '') return [...secoes];
  return secoes.filter((s) =>
    semAcento(
      [s.rotulo, s.grupo, s.paraQueServe, s.quemPode, ...s.naTela, ...s.mudancas.map((m) => m.texto)].join(' '),
    ).includes(t),
  );
}
