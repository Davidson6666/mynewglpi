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
export type IdDeAjuste = (typeof AJUSTES_FASE_1)[number];

export const ehIdDeAjuste = (v: string): v is IdDeAjuste =>
  (AJUSTES_FASE_1 as readonly string[]).includes(v);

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
};

/** Tweaks that only take effect after the next restart (nothing restarts the computer by itself). */
export const AJUSTES_QUE_REINICIAM: readonly IdDeAjuste[] = ['wpbt_desligar'];

export const ROTULO_AJUSTE: Record<IdDeAjuste, string> = {
  atividades_desligar: 'Desligar o histórico de atividades',
  hibernacao_desligar: 'Desligar a hibernação',
  localizacao_desligar: 'Desligar a localização',
  sugestoes_loja_reduzir: 'Desligar sugestões e propagandas da Loja',
  entrega_p2p_desligar: 'Não compartilhar atualizações com outros computadores',
  wpbt_desligar: 'Bloquear programas do fabricante no início',
  metadados_dispositivo_rede_bloquear: 'Não instalar apps ao conectar aparelhos',
  indexacao_desligar: 'Desligar a indexação da pesquisa',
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
