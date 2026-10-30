import { z } from 'zod';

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
};

/** Actions that interrupt the person at the machine: the screen asks the technician to confirm and the person is warned. */
export const ACOES_QUE_AVISAM: readonly AcaoRemota[] = ['reiniciar', 'renomear_computador'];

/**
 * A Windows computer name as this system accepts it: 1 to 15 letters, digits or hyphen (never at the start or the end), and not only
 * digits. Stricter than Windows on purpose: nothing but a plain name can reach the agent.
 */
export const NOME_COMPUTADOR_REGEX =
  /^(?=.{1,15}$)(?!\d+$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;

export const PRAZO_REINICIAR_PADRAO_SEGUNDOS = 300;
export const PRAZO_REINICIAR_MIN_SEGUNDOS = 60;
export const PRAZO_REINICIAR_MAX_SEGUNDOS = 1800;
/** The msinfo32 file (.nfo): limits of what the server accepts and how long it keeps it (the 90 days are PROVISIONAL until the accountant confirms). */
export const NFO_LIMITE_COMPACTADO_BYTES = 64 * 1024 * 1024;
export const NFO_LIMITE_DESCOMPACTADO_BYTES = 256 * 1024 * 1024;
export const NFO_RETENCAO_DIAS_PADRAO = 90;

/** An action not taken by the agent in this time expires (it is never kept to run days later). */
export const MINUTOS_VALIDADE_ACAO = 10;
/** After this long without an answer an action counts as lost, and the next one may be asked for. */
export const MINUTOS_ACAO_SEM_RESPOSTA = 15;
/** Most actions on the same machine in one hour (a loop in a script must not become a flood). */
export const ACOES_POR_HORA_NA_MAQUINA = 20;

export const RESULTADOS_ACAO = ['concluida', 'falhou', 'recusada'] as const;
export type ResultadoAcao = (typeof RESULTADOS_ACAO)[number];

export const pedirAcaoRemotaSchema = z
  .object({
    acao: z.enum(ACOES_REMOTAS, { message: 'Escolha uma ação da lista.' }),
    prazoSegundos: z
      .number()
      .int('Use um número inteiro de segundos.')
      .min(PRAZO_REINICIAR_MIN_SEGUNDOS, 'O aviso mínimo é de 1 minuto.')
      .max(PRAZO_REINICIAR_MAX_SEGUNDOS, 'O aviso máximo é de 30 minutos.')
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
  })
  .strict()
  .superRefine((v, ctx) => {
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

/** A batch asks for ONE action on many machines. Only the msinfo32 file goes in a batch (David, 2026-10-30): never a restart. */
export const pedirAcaoEmLoteSchema = z
  .object({
    acao: z.literal('gerar_nfo', { message: 'Só o arquivo msinfo32 pode ser pedido em lote.' }),
    maquinaIds: z
      .array(z.uuid())
      .min(1, 'Marque ao menos uma máquina.')
      .max(LOTE_MAXIMO_MAQUINAS, 'Marque no máximo 100 máquinas por vez.')
      .refine((ids) => new Set(ids).size === ids.length, 'Há máquinas repetidas na seleção.'),
  })
  .strict();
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
  }[];
}

/** What the agent reports. The `codigo` is a short word about what happened (never a path or a text of the system). */
export const resultadoDaAcaoSchema = z
  .object({
    resultado: z.enum(RESULTADOS_ACAO),
    codigo: z.string().regex(/^[a-z_]{1,30}$/),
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
  /** The agent's short, fixed result code. It is shown as a clear sentence by the team screen. */
  codigoResultado?: string | null;
  estado: EstadoAcaoRemota;
  concluidaEm: string | null;
  /** Counts of what was done (files removed, bytes...), when the action has them. */
  numeros: Record<string, number> | null;
}

/** Works out the state of an action from its columns (the same rule for the list and for the tests). */
export function estadoDaAcao(
  a: {
    expiraEm: Date | string;
    entregueEm: Date | string | null;
    concluidaEm: Date | string | null;
    resultado: string | null;
    pedidaEm: Date | string;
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
  return agora.getTime() - ms(a.pedidaEm) > MINUTOS_ACAO_SEM_RESPOSTA * 60_000
    ? 'sem_resposta'
    : 'em_execucao';
}
