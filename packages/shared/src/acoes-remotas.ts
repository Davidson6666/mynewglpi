import { z } from 'zod';
import { ehIdDeAjuste } from './ajustes.js';

// Remote actions (stage 5, step 8; docs/etapa-5.md "Passo 8"). A FIXED catalog: the server only ever sends the code of one of
// these actions (and, for the restart, the warning time). It never sends a command, a path or any text for the agent to run.
// The same codes are in apps/agente/internal/acoes.

export const ACOES_REMOTAS = [
  'impressora_reiniciar',
  'impressora_limpar_fila',
  'rede_limpar_dns',
  'rede_renovar_ip',
  'limpar_temporarios',
  'reiniciar',
  // Added on 2026-10-30: the msinfo32 report (.nfo) of the machine. The one action that runs an external program (msinfo32.exe, fixed).
  'gerar_nfo',
  // Added on 2026-10-30: changes the Windows name of the computer. The ONE action that carries a text from the server (the new name),
  // which is checked by the same strict rule here, in the database and in the agent.
  'renomear_computador',
  // Added on 2026-11-05 (docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md): repairs, service control, uninstall, temperature.
  'correcao_rapida',
  'correcao_profunda',
  'rede_redefinir',
  'windows_update_buscar',
  'servico_parar',
  'servico_iniciar',
  'servico_reiniciar',
  'programa_desinstalar',
  'medir_temperatura',
  // Added on 2026-11-06 (docs/superpowers/specs/2026-11-06-papel-de-parede-design.md): the wallpaper of the logged-in user.
  'papel_de_parede_aplicar',
  'papel_de_parede_ler',
  // Added on 2026-11-19 (docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md): the Windows tweaks. Apply and undo carry the
  // id of a tweak of the fixed catalog (./ajustes.ts); the reading carries nothing.
  'ajuste_aplicar',
  'ajuste_desfazer',
  'ajuste_ler',
] as const;
export type AcaoRemota = (typeof ACOES_REMOTAS)[number];

export const ROTULO_ACAO_REMOTA: Record<AcaoRemota, string> = {
  impressora_reiniciar: 'Reiniciar o serviço de impressão',
  impressora_limpar_fila: 'Limpar a fila de impressão travada',
  rede_limpar_dns: 'Limpar o cache de DNS',
  rede_renovar_ip: 'Renovar o endereço IP',
  limpar_temporarios: 'Limpar arquivos temporários',
  reiniciar: 'Reiniciar o computador',
  gerar_nfo: 'Gerar arquivo msinfo32 (.nfo)',
  renomear_computador: 'Renomear o computador',
  correcao_rapida: 'Correção rápida (limpeza e DNS)',
  correcao_profunda: 'Correção profunda (reparar o Windows)',
  rede_redefinir: 'Redefinir a rede do Windows',
  windows_update_buscar: 'Buscar atualizações do Windows',
  servico_parar: 'Parar um serviço',
  servico_iniciar: 'Iniciar um serviço',
  servico_reiniciar: 'Reiniciar um serviço',
  programa_desinstalar: 'Desinstalar um programa',
  medir_temperatura: 'Medir a temperatura do processador',
  papel_de_parede_aplicar: 'Trocar o papel de parede',
  papel_de_parede_ler: 'Ver o papel de parede atual',
  ajuste_aplicar: 'Aplicar um ajuste do Windows',
  ajuste_desfazer: 'Desfazer um ajuste do Windows',
  ajuste_ler: 'Ler o estado dos ajustes do Windows',
};

/** What the technician reads before confirming: what the action does and what it does not. */
export const EXPLICACAO_ACAO_REMOTA: Record<AcaoRemota, string> = {
  impressora_reiniciar:
    'Desliga e liga o serviço de impressão do Windows. Documentos que estão na fila continuam lá.',
  impressora_limpar_fila:
    'Desliga o serviço de impressão, apaga os documentos da fila (os que estavam travados ou esperando) e liga de novo. Quem imprimiu terá que imprimir outra vez.',
  rede_limpar_dns:
    'Esvazia a memória de endereços do Windows. Resolve sites ou sistemas que não abrem depois de uma troca de servidor.',
  rede_renovar_ip:
    'Pede ao roteador o endereço de rede de novo, sem soltar o atual. A conexão pode piscar por um instante.',
  limpar_temporarios:
    'Apaga arquivos temporários com mais de 24 horas, só da pasta Temp do Windows e da pasta Temp de cada usuário. Não mexe em documentos, downloads nem na área de trabalho.',
  reiniciar:
    'Mostra um aviso na tela de quem está usando e reinicia o computador quando o prazo acabar. Programas abertos são fechados no fim do prazo.',
  renomear_computador:
    'Troca o nome do computador no Windows. O novo nome só vale depois que o computador reiniciar (você pode pedir o reinício com aviso). Não funciona em computador de domínio. Pode quebrar o que usa o nome antigo, como impressora compartilhada, acesso pela rede e licença.',
  gerar_nfo:
    'Gera o relatório completo do msinfo32 desta máquina e envia ao sistema. Leva de 3 a 8 minutos e não incomoda quem está usando. O arquivo traz programas em execução, variáveis de ambiente e nomes de usuários: fica só com a equipe, com permissão própria e registro de quem baixa.',
  correcao_rapida:
    'Apaga arquivos temporários com mais de 24 horas (só as pastas Temp), limpa o cache de DNS, esvazia a lixeira de todos os usuários e limpa o cache de download do Windows Update. Não mexe em documentos, downloads nem na área de trabalho.',
  correcao_profunda:
    'Faz a correção rápida e depois verifica e repara os arquivos do Windows (DISM e SFC) e confere o HD/SSD (CHKDSK, só leitura). Pode levar até 1 hora e deixa a máquina mais lenta nesse tempo. Não reinicia o computador.',
  rede_redefinir:
    'Redefine a pilha de rede do Windows (Winsock e IP). Resolve rede travada que a renovação do IP não resolve. A conexão cai por um instante e o computador precisa reiniciar para valer.',
  windows_update_buscar:
    'Pergunta ao Windows Update o que está pendente para esta máquina e mostra o resultado: quantas atualizações, de que tipo, se pede reinício e o nome de cada uma. Não baixa nem instala nada e não reinicia o computador. Pode levar alguns minutos.',
  servico_parar:
    'Para um serviço do Windows que está na lista de serviços da máquina, como no gerenciador de tarefas. Os serviços essenciais do Windows, do agente e do acesso remoto não podem ser parados.',
  servico_iniciar: 'Inicia um serviço do Windows que está parado, na lista de serviços da máquina.',
  servico_reiniciar:
    'Para e inicia de novo um serviço do Windows da lista de serviços da máquina. O Windows Update pode ser reiniciado, mas não parado.',
  programa_desinstalar:
    'Desinstala um programa da lista de programas da máquina, sem janelas, usando o desinstalador que o próprio programa declara. Se o programa não tiver desinstalação sem tela, a ação é recusada. Antivírus de terceiros (Avast, Kaspersky, Norton...) podem ser desinstalados: o Windows Defender volta a proteger a máquina. Nunca desinstala o agente, o AnyDesk, a proteção do próprio Windows nem uma proteção corporativa. Não dá para desfazer.',
  medir_temperatura:
    'Lê a temperatura do processador, se o computador informar. Muitos desktops não informam: nesse caso o resultado é "sem informação".',
  papel_de_parede_aplicar:
    'Troca o papel de parede de quem está logado no computador agora, com a imagem que você escolher. Quem usa o computador pode trocar de volta quando quiser. Se ninguém estiver logado, a ação falha e você tenta de novo depois.',
  papel_de_parede_ler:
    'Mostra qual é o papel de parede de quem está logado: o tipo (imagem, cor sólida ou apresentação), o nome do arquivo e como ele ocupa a tela. Não mostra a imagem e não envia nenhum arquivo do usuário.',
  ajuste_aplicar:
    'Aplica um ajuste do Windows da lista. Antes, o computador guarda como estava, para o desfazer voltar exatamente ao que era. Não reinicia o computador.',
  ajuste_desfazer:
    'Volta o ajuste ao que o computador tinha antes de ser aplicado (ou ao padrão do Windows, se não houver o registro de antes). Não reinicia o computador.',
  ajuste_ler:
    'Lê, sem mudar nada, quais ajustes da lista estão aplicados neste computador.',
};

/** Actions that interrupt the person at the machine: the screen asks the technician to confirm and the person is warned. */
export const ACOES_QUE_AVISAM: readonly AcaoRemota[] = [
  'reiniciar',
  'renomear_computador',
  'rede_redefinir',
  'servico_parar',
  'servico_reiniciar',
  'programa_desinstalar',
];

/** The actions that carry a target (alvo): the name of a service or of a program, taken from the last inventory of the machine. */
export const ACOES_COM_ALVO = [
  'servico_parar',
  'servico_iniciar',
  'servico_reiniciar',
  'programa_desinstalar',
  'ajuste_aplicar',
  'ajuste_desfazer',
] as const satisfies readonly AcaoRemota[];
export type AcaoComAlvo = (typeof ACOES_COM_ALVO)[number];
/** The two actions whose target is the id of a tweak of the catalog (not a name from the inventory). */
export const ehAcaoDeAjusteComAlvo = (a: string): a is 'ajuste_aplicar' | 'ajuste_desfazer' =>
  a === 'ajuste_aplicar' || a === 'ajuste_desfazer';
export const ehAcaoComAlvo = (a: string): a is AcaoComAlvo =>
  (ACOES_COM_ALVO as readonly string[]).includes(a);

/** A service name as this system accepts it: plain characters only, nothing a shell or a path could use. */
export const SERVICO_ALVO_REGEX = /^[A-Za-z0-9_.-]{1,80}$/;
/** The longest program name (as the program lists itself) that can be targeted. */
export const PROGRAMA_ALVO_MAX = 200;
/** A program name: printable text, no control characters. */
export const PROGRAMA_ALVO_REGEX = /^[^\u0000-\u001f\u007f-\u009f]+$/;

/**
 * Services that are never touched: the essentials of Windows, the agent's own and the remote access (the team's way in). The same list
 * is in apps/agente/internal/acoes (the agent checks again). Compared without case.
 */
export const SERVICOS_PROTEGIDOS: readonly string[] = [
  'RpcSs',
  'RpcEptMapper',
  'DcomLaunch',
  'LSM',
  'Winlogon',
  'EventLog',
  'Schedule',
  'Dhcp',
  'Dnscache',
  'WinDefend',
  'WdNisSvc',
  'WdFilter',
  'Sense',
  'SecurityHealthService',
  'wscsvc',
  'mpssvc',
  'BFE',
  'CryptSvc',
  'SamSs',
  'lsass',
  'ProfSvc',
  'PlugPlay',
  'Power',
  'gpsvc',
  'nsi',
  'TrustedInstaller',
  'AnyDesk',
];
/** Services whose NAME starts with this are the agent's own (CybertecAgente, CybertecAtualizador, CybertecExecutor). */
export const PREFIXO_SERVICO_DO_AGENTE = 'cybertec';
/** Of these, restarting is fine but stopping is not (David, 2026-11-05). */
export const SERVICOS_SO_REINICIAR: readonly string[] = ['wuauserv'];

/**
 * Patterns of programs that are never uninstalled: the agent, the remote access (the team's way in), the protection that is part of
 * Windows and the corporate endpoint protection that the customer's own security team manages. Consumer antivirus of third parties
 * (Avast, AVG, Kaspersky, ESET, Norton, McAfee...) are NOT here since 2026-11-06 (David: an Avast that does nothing only takes space):
 * when one is removed, the Windows Defender takes over by itself.
 */
export const PROGRAMAS_PROTEGIDOS: readonly RegExp[] = [
  /cybertec/i,
  /anydesk/i,
  /\bdefender\b/i,
  /windows security/i,
  /seguran[cç]a do windows/i,
  /crowdstrike/i,
  /sentinelone/i,
  /cortex xdr/i,
];

/**
 * The sentence the technician types to confirm an uninstall (David, 2026-11-06: easier than typing the name of the program, and it
 * still makes the click a deliberate act).
 */
export const FRASE_DE_CONFIRMACAO_DESINSTALAR = 'sim quero desinstalar';

/** Whether what was typed is the confirmation sentence: capitals and extra spaces do not matter, nothing else does. */
export function confirmouADesinstalacao(digitado: string): boolean {
  return digitado.trim().replace(/\s+/g, ' ').toLowerCase() === FRASE_DE_CONFIRMACAO_DESINSTALAR;
}

/** Why this target must not be touched, or null if it may. */
export function motivoDeAlvoProtegido(acao: string, alvo: string): string | null {
  const a = alvo.trim();
  if (acao === 'programa_desinstalar') {
    return PROGRAMAS_PROTEGIDOS.some((r) => r.test(a))
      ? 'Este programa é o agente, o acesso remoto, a proteção do próprio Windows ou uma proteção corporativa da empresa e não pode ser desinstalado.'
      : null;
  }
  const baixo = a.toLowerCase();
  if (
    SERVICOS_PROTEGIDOS.some((s) => s.toLowerCase() === baixo) ||
    baixo.startsWith(PREFIXO_SERVICO_DO_AGENTE) ||
    baixo.startsWith('anydesk')
  ) {
    return 'Este serviço é essencial para o Windows, para o agente ou para o acesso remoto e não pode ser mexido.';
  }
  if (acao === 'servico_parar' && SERVICOS_SO_REINICIAR.some((s) => s.toLowerCase() === baixo)) {
    return 'Este serviço pode ser reiniciado, mas não parado.';
  }
  return null;
}

/**
 * A Windows computer name as this system accepts it: 1 to 15 letters, digits or hyphen (never at the start or the end), and not only
 * digits. Stricter than Windows on purpose: nothing but a plain name can reach the agent.
 */
export const NOME_COMPUTADOR_REGEX =
  /^(?=.{1,15}$)(?!\d+$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;

export const PRAZO_REINICIAR_PADRAO_SEGUNDOS = 300;
export const PRAZO_REINICIAR_MIN_SEGUNDOS = 60;
export const PRAZO_REINICIAR_MAX_SEGUNDOS = 1800;
/** "Agora, sem aviso" (David, 2026-11-06): the restart happens at once, with no countdown. Only for the restart and for the rename with restart. */
export const PRAZO_REINICIAR_AGORA_SEGUNDOS = 0;
/** The msinfo32 file (.nfo): limits of what the server accepts and how long it keeps it (the 90 days are PROVISIONAL until the accountant confirms). */
export const NFO_LIMITE_COMPACTADO_BYTES = 64 * 1024 * 1024;
export const NFO_LIMITE_DESCOMPACTADO_BYTES = 256 * 1024 * 1024;
export const NFO_RETENCAO_DIAS_PADRAO = 90;

/** An action not taken by the agent in this time expires (it is never kept to run days later). */
export const MINUTOS_VALIDADE_ACAO = 10;
/** After this long without an answer an action counts as lost, and the next one may be asked for. */
export const MINUTOS_ACAO_SEM_RESPOSTA = 15;
/**
 * The deep repair (DISM, SFC and CHKDSK) takes up to an hour: it has its own wait, so the server does not call it lost, or allow a
 * second action on the machine, while it is still working. The agent waits 70 minutes, the executor stops it at 65.
 */
export const MINUTOS_SEM_RESPOSTA_POR_ACAO: Partial<Record<AcaoRemota, number>> = {
  correcao_profunda: 75,
  // The Windows tweaks (2026-11-21): a feature may download from Windows Update and a removal can take minutes. The same 35 as the
  // database function that asks for the action (migration 0068); the agent waits 30 and the executor stops at 28.
  ajuste_aplicar: 35,
  ajuste_desfazer: 35,
};
export const minutosSemResposta = (acao: string | null | undefined): number =>
  (acao ? MINUTOS_SEM_RESPOSTA_POR_ACAO[acao as AcaoRemota] : undefined) ??
  MINUTOS_ACAO_SEM_RESPOSTA;
/** Most actions on the same machine in one hour (a loop in a script must not become a flood). */
export const ACOES_POR_HORA_NA_MAQUINA = 20;

/** The list of texts an update search may report: how many and how long (the same limits as the database). */
export const DETALHES_MAX = 30;
export const DETALHE_TEXTO_MAX = 200;
/**
 * Only the reading of the Windows tweaks (ajuste_ler) brings more than DETALHES_MAX lines: one "id:estado" per tweak of the catalog (60 on
 * 2026-11-21; found on the first real test, when only the first 30 got a state). The database function enforces 30 for every other action.
 */
export const DETALHES_MAX_LEITURA_DE_AJUSTES = 200;

export const RESULTADOS_ACAO = ['concluida', 'falhou', 'recusada'] as const;
export type ResultadoAcao = (typeof RESULTADOS_ACAO)[number];

/**
 * The wallpaper actions (David, 2026-11-06). How the image fills the screen: the five Windows settings, the same table in the agent
 * (internal/acoes). `estilo` is the registry value WallpaperStyle and `lado` is TileWallpaper, both as the text Windows keeps.
 */
export const ESTILOS_PAPEL = [
  'preencher',
  'ajustar',
  'esticar',
  'lado_a_lado',
  'centralizar',
] as const;
export type EstiloPapel = (typeof ESTILOS_PAPEL)[number];
export const ROTULO_ESTILO_PAPEL: Record<EstiloPapel, string> = {
  preencher: 'Preencher a tela',
  ajustar: 'Ajustar à tela',
  esticar: 'Esticar',
  lado_a_lado: 'Lado a lado',
  centralizar: 'Centralizar',
};
export const VALORES_DO_ESTILO_PAPEL: Record<EstiloPapel, { estilo: string; lado: string }> = {
  preencher: { estilo: '10', lado: '0' },
  ajustar: { estilo: '6', lado: '0' },
  esticar: { estilo: '2', lado: '0' },
  lado_a_lado: { estilo: '0', lado: '1' },
  centralizar: { estilo: '0', lado: '0' },
};
/** The picture: only JPG or PNG; up to 10 MB sent, 5 MB kept (it is recoded and shrunk), at most 3840x2160. */
export const PAPEL_LIMITE_ENVIO_BYTES = 10 * 1024 * 1024;
export const PAPEL_LIMITE_GUARDADO_BYTES = 5 * 1024 * 1024;
export const PAPEL_MAX_LARGURA = 3840;
export const PAPEL_MAX_ALTURA = 2160;
export const TIPOS_DE_IMAGEM_DO_PAPEL = ['image/jpeg', 'image/png'] as const;
export type TipoDeImagemDoPapel = (typeof TIPOS_DE_IMAGEM_DO_PAPEL)[number];

/** What the agent says about a wallpaper action (closed list: it is a word, never a text of the system). */
export const CODIGOS_PAPEL = [
  'trocado',
  'ninguem_logado',
  'imagem_invalida',
  'falhou_na_sessao',
  'lido',
] as const;
export type CodigoPapel = (typeof CODIGOS_PAPEL)[number];
export const ROTULO_CODIGO_PAPEL: Record<CodigoPapel, string> = {
  trocado: 'O papel de parede foi trocado.',
  ninguem_logado:
    'Ninguém está logado no computador agora. Tente de novo quando houver alguém usando.',
  imagem_invalida: 'A imagem chegou diferente do que foi enviada e não foi usada. Tente de novo.',
  falhou_na_sessao: 'Não foi possível trocar o papel na sessão de quem está logado.',
  lido: 'Papel de parede lido.',
};

/** An image kept for a customer, ready to be used as a wallpaper (the content itself never goes in a list). */
export interface PapelDeParede {
  id: string;
  clienteId: string;
  sha256: string;
  tipo: TipoDeImagemDoPapel;
  tamanho: number;
  criadoEm: string;
}

/** The two fields that only the wallpaper action takes, and that the others refuse. */
function conferirPapel(
  v: { acao: string; imagemId?: string | undefined; estilo?: string | undefined },
  ctx: z.RefinementCtx,
): void {
  if (v.acao === 'papel_de_parede_aplicar') {
    if (v.imagemId === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['imagemId'],
        message: 'Escolha a imagem do papel de parede.',
      });
    }
    if (v.estilo === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['estilo'],
        message: 'Escolha como a imagem ocupa a tela.',
      });
    }
    return;
  }
  for (const campo of ['imagemId', 'estilo'] as const) {
    if (v[campo] !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: [campo],
        message: 'Esse campo só vale para trocar o papel de parede.',
      });
    }
  }
}

export const pedirAcaoRemotaSchema = z
  .object({
    acao: z.enum(ACOES_REMOTAS, { message: 'Escolha uma ação da lista.' }),
    prazoSegundos: z
      .number()
      .int('Use um número inteiro de segundos.')
      .max(PRAZO_REINICIAR_MAX_SEGUNDOS, 'O aviso máximo é de 30 minutos.')
      .refine(
        (v) => v === PRAZO_REINICIAR_AGORA_SEGUNDOS || v >= PRAZO_REINICIAR_MIN_SEGUNDOS,
        'Escolha reiniciar agora ou um aviso de 1 a 30 minutos.',
      )
      .optional(),
    /** Only for renomear_computador. */
    nomeNovo: z
      .string()
      .regex(
        NOME_COMPUTADOR_REGEX,
        'Use de 1 a 15 letras, números ou hífen, sem espaço, sem começar nem terminar com hífen e sem ser só número.',
      )
      .optional(),
    /** Only for renomear_computador: restart the computer afterwards, with the warning time, so that the name takes effect. */
    reiniciarDepois: z.boolean().optional(),
    /** Only for renomear_computador: also change the name of the machine in this system once Windows confirms. */
    atualizarNomeSistema: z.boolean().optional(),
    /** Only for the service and uninstall actions: the name of the service or of the program, as in the last inventory. */
    alvo: z.string().optional(),
    /** Only for papel_de_parede_aplicar: the image (kept for the customer of the machine) and how it fills the screen. */
    imagemId: z.uuid('Escolha a imagem do papel de parede.').optional(),
    estilo: z.enum(ESTILOS_PAPEL, { message: 'Escolha como a imagem ocupa a tela.' }).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    conferirPapel(v, ctx);
    if (ehAcaoDeAjusteComAlvo(v.acao)) {
      if (!v.alvo || !ehIdDeAjuste(v.alvo)) {
        ctx.addIssue({ code: 'custom', path: ['alvo'], message: 'Esse ajuste não existe na lista.' });
      }
      for (const campo of ['nomeNovo', 'reiniciarDepois', 'atualizarNomeSistema'] as const) {
        if (v[campo] !== undefined) {
          ctx.addIssue({ code: 'custom', path: [campo], message: 'Esse campo só vale para renomear o computador.' });
        }
      }
      return;
    }
    if (ehAcaoComAlvo(v.acao)) {
      const alvo = v.alvo?.trim();
      const regra = v.acao === 'programa_desinstalar' ? PROGRAMA_ALVO_REGEX : SERVICO_ALVO_REGEX;
      if (!alvo) {
        ctx.addIssue({
          code: 'custom',
          path: ['alvo'],
          message: v.acao === 'programa_desinstalar' ? 'Escolha o programa.' : 'Escolha o serviço.',
        });
      } else if (
        !regra.test(alvo) ||
        (v.acao === 'programa_desinstalar' && alvo.length > PROGRAMA_ALVO_MAX)
      ) {
        ctx.addIssue({ code: 'custom', path: ['alvo'], message: 'Esse nome não é válido.' });
      } else {
        const motivo = motivoDeAlvoProtegido(v.acao, alvo);
        if (motivo) ctx.addIssue({ code: 'custom', path: ['alvo'], message: motivo });
      }
      for (const campo of ['nomeNovo', 'reiniciarDepois', 'atualizarNomeSistema'] as const) {
        if (v[campo] !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [campo],
            message: 'Esse campo só vale para renomear o computador.',
          });
        }
      }
      return;
    }
    if (v.alvo !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['alvo'],
        message: 'Esse campo só vale para as ações de serviço e de desinstalação.',
      });
    }
    if (v.acao === 'renomear_computador') {
      if (v.nomeNovo === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['nomeNovo'],
          message: 'Informe o novo nome do computador.',
        });
      }
      return;
    }
    for (const campo of ['nomeNovo', 'reiniciarDepois', 'atualizarNomeSistema'] as const) {
      if (v[campo] !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [campo],
          message: 'Esse campo só vale para renomear o computador.',
        });
      }
    }
  });
export type PedirAcaoRemota = z.infer<typeof pedirAcaoRemotaSchema>;

/** The most machines one batch may carry (45 machines of a hospital fit with room to spare). */
export const LOTE_MAXIMO_MAQUINAS = 100;

/**
 * What may go in a batch: the msinfo32 file (David, 2026-10-30) and, since 2026-11-05, the repairs that only clean and check, the
 * update scan and the temperature reading. Never a restart, a rename, a network reset, a service or an uninstall.
 */
export const ACOES_EM_LOTE = [
  'gerar_nfo',
  'correcao_rapida',
  'correcao_profunda',
  'windows_update_buscar',
  'medir_temperatura',
  'papel_de_parede_aplicar',
] as const satisfies readonly AcaoRemota[];

/** A batch asks for ONE action on many machines. */
export const pedirAcaoEmLoteSchema = z
  .object({
    acao: z.enum(ACOES_EM_LOTE, {
      message:
        'Só o arquivo msinfo32, as correções, a busca de atualizações, a temperatura e a troca do papel de parede podem ser pedidos em lote.',
    }),
    maquinaIds: z
      .array(z.uuid())
      .min(1, 'Marque ao menos uma máquina.')
      .max(LOTE_MAXIMO_MAQUINAS, 'Marque no máximo 100 máquinas por vez.')
      .refine((ids) => new Set(ids).size === ids.length, 'Há máquinas repetidas na seleção.'),
    /** Only for papel_de_parede_aplicar (the same two fields as the request of one machine). */
    imagemId: z.uuid('Escolha a imagem do papel de parede.').optional(),
    estilo: z.enum(ESTILOS_PAPEL, { message: 'Escolha como a imagem ocupa a tela.' }).optional(),
  })
  .strict()
  .superRefine((v, ctx) => conferirPapel(v, ctx));
export type PedirAcaoEmLote = z.infer<typeof pedirAcaoEmLoteSchema>;

/** What happened to each machine of a batch. A refusal on one never stops the others. */
export interface ItemDoLote {
  maquinaId: string;
  ok: boolean;
  acaoId?: string;
  /** The code of the refusal (acao_em_andamento, maquina_offline...). */
  motivo?: string;
  /** The same refusal in a sentence for the technician. */
  texto?: string;
}
export interface ResultadoDoLote {
  itens: ItemDoLote[];
}

export const definirAcoesDoClienteSchema = z.object({ ativas: z.boolean() }).strict();

// ---------- The agent's side ----------

/** What the agent receives when it asks for work. `ativas` false = the customer has the feature off: ask again later. */
export interface RespostaAcoesDoAgente {
  ativas: boolean;
  acoes: {
    id: string;
    acao: AcaoRemota;
    prazoSegundos: number | null;
    /** Only renomear_computador. */
    nomeNovo?: string | null;
    reiniciarDepois?: boolean;
    /** Only the service and uninstall actions. */
    alvo?: string | null;
    /** The restart (or the rename with restart) happens at once, with no warning. Absent otherwise. */
    agora?: boolean;
    /** Only papel_de_parede_aplicar: how the image fills the screen, and the SHA-256 and size of the image the agent downloads. */
    estilo?: EstiloPapel;
    imagemSha256?: string;
    imagemTamanho?: number;
  }[];
}

/** What the agent reports. The `codigo` is a short word about what happened (never a path or a text of the system). */
export const resultadoDaAcaoSchema = z
  .object({
    resultado: z.enum(RESULTADOS_ACAO),
    codigo: z.string().regex(/^[a-z_]{1,30}$/),
    /**
     * Only the update search: the TITLES Windows Update gave (2026-11-06). At most 30 texts of 1 to 200 characters, no control
     * characters. The same limits are in the database function and in a table constraint.
     */
    detalhes: z
      .array(
        z
          .string()
          .min(1)
          .max(DETALHE_TEXTO_MAX)
          .regex(/^[^\u0000-\u001f\u007f-\u009f]+$/),
      )
      .max(DETALHES_MAX_LEITURA_DE_AJUSTES) // 30 for every action but ajuste_ler: the database function checks it per action
      .optional(),
    numeros: z
      .record(
        z.string().regex(/^[a-zA-Z]{1,30}$/),
        z
          .number()
          .int()
          .min(0)
          .max(2 ** 50),
      )
      .optional(),
  })
  .strict();
export type ResultadoDaAcao = z.infer<typeof resultadoDaAcaoSchema>;

// ---------- The team's side ----------

export type EstadoAcaoRemota =
  'aguardando' | 'em_execucao' | 'concluida' | 'falhou' | 'recusada' | 'expirada' | 'sem_resposta';

export const ROTULO_ESTADO_ACAO: Record<EstadoAcaoRemota, string> = {
  aguardando: 'Aguardando o agente',
  em_execucao: 'Em execução',
  concluida: 'Concluída',
  falhou: 'Não deu certo',
  recusada: 'Recusada pelo agente',
  expirada: 'Venceu sem o agente pegar',
  sem_resposta: 'Sem resposta do agente',
};

export interface AcaoRemotaDaMaquina {
  id: string;
  acao: AcaoRemota;
  prazoSegundos: number | null;
  pedidaPor: string | null;
  pedidaEm: string;
  /** Only renomear_computador: the name that was asked for. */
  nomeNovo?: string | null;
  /** Only the service and uninstall actions: the service or the program. */
  alvo?: string | null;
  /** The agent's short, fixed result code. It is shown as a clear sentence by the team screen. */
  codigoResultado?: string | null;
  estado: EstadoAcaoRemota;
  concluidaEm: string | null;
  /** Counts of what was done (files removed, bytes...), when the action has them. */
  numeros: Record<string, number> | null;
  /** Only the update search: the titles of the updates found (absent when there are none). */
  detalhes?: string[] | null;
}

/** Works out the state of an action from its columns (the same rule for the list and for the tests). */
export function estadoDaAcao(
  a: {
    expiraEm: Date | string;
    entregueEm: Date | string | null;
    concluidaEm: Date | string | null;
    resultado: string | null;
    pedidaEm: Date | string;
    acao?: string | null;
  },
  agora: Date = new Date(),
): EstadoAcaoRemota {
  if (a.concluidaEm && a.resultado) {
    return a.resultado === 'concluida' || a.resultado === 'falhou' || a.resultado === 'recusada'
      ? a.resultado
      : 'falhou';
  }
  const ms = (d: Date | string) => new Date(d).getTime();
  if (!a.entregueEm) return ms(a.expiraEm) > agora.getTime() ? 'aguardando' : 'expirada';
  return agora.getTime() - ms(a.pedidaEm) > minutosSemResposta(a.acao) * 60_000
    ? 'sem_resposta'
    : 'em_execucao';
}
