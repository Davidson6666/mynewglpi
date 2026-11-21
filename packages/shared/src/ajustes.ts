// The Windows tweaks (docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md). A FIXED catalog: the server only ever sends the id
// of one of these tweaks; what each one does is written in the agent (apps/agente/internal/ajustes/catalogo.go). The same ids, in the same
// order, are in the Go catalog and in the table ajustes_catalogo of the database (tests keep the three equal).

/** Phase 1: machine-wide tweaks (HKLM, services, hibernation). */
export const AJUSTES_FASE_1 = [
  'atividades_desligar',
  'hibernacao_desligar',
  'localizacao_desligar',
  'sugestoes_loja_reduzir',
  'entrega_p2p_desligar',
  'wpbt_desligar',
  'metadados_dispositivo_rede_bloquear',
  'indexacao_desligar',
] as const;

/** Phase 2 (2026-11-21): more machine-wide tweaks and the toggles of each user profile (people with a session open). */
export const AJUSTES_FASE_2 = [
  'telemetria_desligar',
  'widgets_remover',
  'bsod_detalhado',
  'logon_detalhado',
  'logon_desfoque',
  'tela_bloqueio_pular',
  'caminhos_longos',
  'apps_segundo_plano_desligar',
  'tema_escuro',
  'extensoes_mostrar',
  'ocultos_mostrar',
  'barra_alinhamento',
  'barra_busca',
  'barra_exibicao_tarefas',
  'bing_busca',
  'encerrar_tarefa_barra',
  'teclas_aderencia',
  'mouse_aceleracao',
  'barras_rolagem',
] as const;

/** Phase 3, part 1 (2026-11-21): tweaks that only write the registry (policies and per-profile switches). */
export const AJUSTES_FASE_3 = [
  'ia_do_windows_remover',
  'edge_limpar',
  'brave_limpar',
  'notificacoes_desligar',
  'storage_sense_desligar',
  'inicio_galeria_remover',
  'relogio_utc',
] as const;

/** The whole catalog, in the order of the Go catalog and of the table ajustes_catalogo. */
export const AJUSTES = [...AJUSTES_FASE_1, ...AJUSTES_FASE_2, ...AJUSTES_FASE_3] as const;
export type IdDeAjuste = (typeof AJUSTES)[number];

export const ehIdDeAjuste = (v: string): v is IdDeAjuste => (AJUSTES as readonly string[]).includes(v);

/** The tweaks that change each user profile that is signed in (the others change the whole machine). */
export const AJUSTES_POR_USUARIO: readonly IdDeAjuste[] = [
  'apps_segundo_plano_desligar',
  'tema_escuro',
  'extensoes_mostrar',
  'ocultos_mostrar',
  'barra_alinhamento',
  'barra_busca',
  'barra_exibicao_tarefas',
  'bing_busca',
  'encerrar_tarefa_barra',
  'teclas_aderencia',
  'mouse_aceleracao',
  'barras_rolagem',
  'notificacoes_desligar',
  'storage_sense_desligar',
  'inicio_galeria_remover',
];

/** "avancado" asks the technician to type FRASE_CONFIRMACAO_AJUSTE before applying. */
export type ClasseAjuste = 'essencial' | 'avancado';
export const FRASE_CONFIRMACAO_AJUSTE = 'sim quero aplicar';

export const CLASSE_AJUSTE: Record<IdDeAjuste, ClasseAjuste> = {
  atividades_desligar: 'essencial',
  hibernacao_desligar: 'essencial',
  localizacao_desligar: 'essencial',
  sugestoes_loja_reduzir: 'essencial',
  entrega_p2p_desligar: 'essencial',
  wpbt_desligar: 'essencial',
  metadados_dispositivo_rede_bloquear: 'essencial',
  indexacao_desligar: 'essencial',
  telemetria_desligar: 'essencial',
  widgets_remover: 'essencial',
  bsod_detalhado: 'essencial',
  logon_detalhado: 'essencial',
  logon_desfoque: 'essencial',
  tela_bloqueio_pular: 'essencial',
  caminhos_longos: 'essencial',
  apps_segundo_plano_desligar: 'avancado',
  tema_escuro: 'essencial',
  extensoes_mostrar: 'essencial',
  ocultos_mostrar: 'essencial',
  barra_alinhamento: 'essencial',
  barra_busca: 'essencial',
  barra_exibicao_tarefas: 'essencial',
  bing_busca: 'essencial',
  encerrar_tarefa_barra: 'essencial',
  teclas_aderencia: 'essencial',
  mouse_aceleracao: 'essencial',
  barras_rolagem: 'essencial',
  ia_do_windows_remover: 'avancado',
  edge_limpar: 'avancado',
  brave_limpar: 'avancado',
  notificacoes_desligar: 'avancado',
  storage_sense_desligar: 'avancado',
  inicio_galeria_remover: 'avancado',
  relogio_utc: 'avancado',
};

/** Tweaks that only take effect after the next restart (nothing restarts the computer by itself). */
export const AJUSTES_QUE_REINICIAM: readonly IdDeAjuste[] = ['wpbt_desligar', 'relogio_utc'];

export const ROTULO_AJUSTE: Record<IdDeAjuste, string> = {
  atividades_desligar: 'Desligar o histórico de atividades',
  hibernacao_desligar: 'Desligar a hibernação',
  localizacao_desligar: 'Desligar a localização',
  sugestoes_loja_reduzir: 'Desligar sugestões e propagandas da Loja',
  entrega_p2p_desligar: 'Não compartilhar atualizações com outros computadores',
  wpbt_desligar: 'Bloquear programas do fabricante no início',
  metadados_dispositivo_rede_bloquear: 'Não instalar apps ao conectar aparelhos',
  indexacao_desligar: 'Desligar a indexação da pesquisa',
  telemetria_desligar: 'Desligar a telemetria e os relatórios de erro',
  widgets_remover: 'Tirar os widgets da barra de tarefas',
  bsod_detalhado: 'Mostrar detalhes na tela azul',
  logon_detalhado: 'Mostrar mensagens detalhadas ao ligar e entrar',
  logon_desfoque: 'Tirar o desfoque da tela de entrada',
  tela_bloqueio_pular: 'Pular a tela de bloqueio',
  caminhos_longos: 'Permitir caminhos de arquivo longos',
  apps_segundo_plano_desligar: 'Impedir apps de rodar em segundo plano',
  tema_escuro: 'Usar o tema escuro',
  extensoes_mostrar: 'Mostrar a extensão dos arquivos',
  ocultos_mostrar: 'Mostrar arquivos e pastas ocultos',
  barra_alinhamento: 'Alinhar a barra de tarefas à esquerda',
  barra_busca: 'Esconder a caixa de pesquisa da barra',
  barra_exibicao_tarefas: 'Esconder o botão de visão de tarefas',
  bing_busca: 'Tirar resultados da internet da pesquisa do Iniciar',
  encerrar_tarefa_barra: 'Botão "Encerrar tarefa" na barra de tarefas',
  teclas_aderencia: 'Desligar o aviso das teclas de aderência',
  mouse_aceleracao: 'Desligar a aceleração do mouse',
  barras_rolagem: 'Deixar as barras de rolagem sempre visíveis',
  ia_do_windows_remover: 'Desligar o Copilot e o Recall',
  edge_limpar: 'Limpar o Microsoft Edge (propaganda e coleta de dados)',
  brave_limpar: 'Limpar o Brave (Rewards, carteira, VPN e IA)',
  notificacoes_desligar: 'Desligar todas as notificações',
  storage_sense_desligar: 'Desligar a limpeza automática do Windows (Storage Sense)',
  inicio_galeria_remover: 'Tirar "Início" e "Galeria" do Explorador de Arquivos',
  relogio_utc: 'Relógio do computador em UTC (só para quem usa Linux junto)',
};

/** What the technician reads before applying: what it does, what it does not, and how to undo. */
export const EXPLICACAO_AJUSTE: Record<IdDeAjuste, string> = {
  atividades_desligar:
    'O Windows para de registrar e enviar à Microsoft o histórico de atividades (programas e arquivos abertos). O histórico da área de transferência continua. Dá para desfazer.',
  hibernacao_desligar:
    'Desliga a hibernação e apaga o arquivo de hibernação, liberando espaço no disco (do tamanho da memória). Suspender continua funcionando. Dá para desfazer.',
  localizacao_desligar:
    'Desliga o serviço de localização do Windows: aplicativos e sites deixam de saber onde o computador está. O mapa deixa de se atualizar sozinho. Dá para desfazer.',
  sugestoes_loja_reduzir:
    'Para de instalar e sugerir aplicativos e propagandas da Loja da Microsoft no Menu Iniciar. Vale nas edições Pro e Enterprise; no Windows Home o Windows ignora. Dá para desfazer.',
  entrega_p2p_desligar:
    'O computador baixa as atualizações só da Microsoft, sem enviar pedaços delas para outros computadores da rede ou da internet. Dá para desfazer.',
  wpbt_desligar:
    'Impede que o Windows rode programas que o fabricante grava na placa-mãe (às vezes instalam utilitários sozinhos). Vale depois de reiniciar. Dá para desfazer.',
  metadados_dispositivo_rede_bloquear:
    'O Windows para de baixar ícones e aplicativos do fabricante quando um aparelho é conectado (impressora, mouse, celular). O aparelho continua funcionando. Dá para desfazer.',
  indexacao_desligar:
    'Desliga o serviço que indexa os arquivos para a pesquisa. O computador fica mais leve, mas a pesquisa de arquivos fica mais lenta. Dá para desfazer (o serviço volta a ligar sozinho).',
  telemetria_desligar:
    'Reduz o envio de dados de uso à Microsoft ao mínimo que a edição permite, desliga os pedidos de opinião, os relatórios de erro e o serviço de experiências conectadas. Não mexe no envio de amostras do antivírus. Dá para desfazer.',
  widgets_remover: 'Tira o botão e o painel de widgets (notícias e clima) da barra de tarefas. Dá para desfazer.',
  bsod_detalhado:
    'Quando o Windows trava numa tela azul, ela mostra também os códigos técnicos do erro, que ajudam a achar a causa. Dá para desfazer.',
  logon_detalhado:
    'Ao ligar, entrar e desligar, o Windows mostra o que está fazendo em cada passo, em vez de só "Aguarde". Ajuda a achar o que demora. Dá para desfazer.',
  logon_desfoque:
    'A tela de entrada (onde se digita a senha) fica nítida, sem o fundo desfocado. Dá para desfazer.',
  tela_bloqueio_pular:
    'Ao ligar ou bloquear, o Windows vai direto para a senha, sem a tela com foto e relógio. Dá para desfazer.',
  caminhos_longos:
    'Libera arquivos e pastas com caminho maior que 260 caracteres, para os programas que sabem usar. Dá para desfazer.',
  apps_segundo_plano_desligar:
    'Os aplicativos da Loja deixam de rodar escondidos (para receber avisos e atualizar), o que poupa bateria e memória. Alguns apps deixam de avisar quando estão fechados. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  tema_escuro:
    'Janelas e aplicativos do Windows ficam no tema escuro. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  extensoes_mostrar:
    'Os nomes dos arquivos passam a mostrar o final (.pdf, .docx, .exe), o que ajuda a perceber arquivos disfarçados. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  ocultos_mostrar:
    'O Explorador de Arquivos mostra os arquivos e pastas ocultos. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  barra_alinhamento:
    'No Windows 11, os ícones da barra de tarefas ficam à esquerda, como no Windows 10. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  barra_busca:
    'Esconde a caixa de pesquisa da barra de tarefas (a pesquisa continua na tecla Windows). Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  barra_exibicao_tarefas:
    'Esconde o botão de visão de tarefas da barra de tarefas. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  bing_busca:
    'A pesquisa do Menu Iniciar mostra só o que há no computador, sem resultados da internet. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  encerrar_tarefa_barra:
    'Acrescenta "Encerrar tarefa" ao clicar com o botão direito num programa da barra de tarefas (Windows 11). Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  teclas_aderencia:
    'Apertar Shift cinco vezes deixa de abrir o aviso das teclas de aderência. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  mouse_aceleracao:
    'O ponteiro anda sempre a mesma distância para o mesmo movimento da mão (sem "aceleração"), útil em jogos e desenho. Só vale depois de a pessoa sair e entrar de novo, e para quem está com a sessão aberta agora. Dá para desfazer.',
  barras_rolagem:
    'As barras de rolagem não somem mais sozinhas. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  ia_do_windows_remover:
    'Liga as regras do Windows que desligam o Copilot e o Recall (o histórico de telas que a IA guarda). Nada é desinstalado: ao desfazer, os recursos voltam como estavam. Dá para desfazer.',
  edge_limpar:
    'Regras do Edge: sem início antecipado nem execução em segundo plano, sem anúncios personalizados, recomendações, assistente de compras, prêmios, coleções e dados de diagnóstico, e sem a tela de boas-vindas. Não mexe no SmartScreen nem na extensão do antivírus. Vale na próxima vez que o Edge abrir. Dá para desfazer.',
  brave_limpar:
    'Regras do Brave: desliga Rewards, carteira, VPN e chat de IA. Só tem efeito onde o Brave está instalado. Dá para desfazer.',
  notificacoes_desligar:
    'Desliga os avisos que aparecem no canto da tela (de todos os programas). Quem usa o computador deixa de ver lembretes e alertas. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  storage_sense_desligar:
    'O Windows deixa de apagar sozinho arquivos temporários e da lixeira. Vale para quem está com a sessão aberta agora. Dá para desfazer.',
  inicio_galeria_remover:
    'No Windows 11, o Explorador de Arquivos deixa de mostrar "Início" e "Galeria" na lista da esquerda. Vale para quem está com a sessão aberta agora e depois de reabrir o Explorador. Dá para desfazer.',
  relogio_utc:
    'O Windows passa a ler o relógio da placa-mãe como horário universal (UTC), como o Linux faz. Em um computador só com Windows a hora pode aparecer errada até a próxima sincronização. Use só em computador que também roda Linux. Vale depois de reiniciar. Dá para desfazer.',
};

export const ESTADOS_AJUSTE = ['aplicado', 'nao_aplicado', 'parcial', 'desconhecido'] as const;
export type EstadoAjuste = (typeof ESTADOS_AJUSTE)[number];

export const ROTULO_ESTADO_AJUSTE: Record<EstadoAjuste, string> = {
  aplicado: 'Aplicado',
  nao_aplicado: 'Não aplicado',
  parcial: 'Parcial',
  desconhecido: 'Sem leitura',
};

/** One tweak of a machine, as the API returns it. */
export interface AjusteDaMaquina {
  id: IdDeAjuste;
  estado: EstadoAjuste;
  atualizadoEm: string | null;
}
