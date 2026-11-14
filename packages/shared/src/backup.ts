import { z } from 'zod';

// Backup status of the machines (David, 2026-11-14; docs/superpowers/specs/2026-11-14-status-de-backup-design.md). Metadata only: the
// program, the state of its service, dates. Never a path, a file or content. The team chooses what each machine (or the whole customer)
// must have; the server works the state out from the latest inventory.

/**
 * The fixed list of backup programs of third parties. The names are the best guess of how each one shows in the list of programs and in
 * the list of services; they are CONFIRMED on a real machine before a program is trusted (docs/superpowers/specs, "Pendências"). A new
 * program enters by a change in the code, approved by David.
 */
export const PROGRAMAS_DE_BACKUP = [
  { id: 'veeam', nome: 'Veeam', programa: /veeam/i, servico: /^veeam/i },
  { id: 'acronis', nome: 'Acronis', programa: /acronis/i, servico: /^(acronis|afcdpsrv)/i },
  { id: 'macrium', nome: 'Macrium Reflect', programa: /macrium/i, servico: /^macrium/i },
  { id: 'iperius', nome: 'Iperius Backup', programa: /iperius/i, servico: /^iperius/i },
  { id: 'easeus', nome: 'EaseUS Todo Backup', programa: /easeus/i, servico: /^(easeus|tbs)/i },
  { id: 'backblaze', nome: 'Backblaze', programa: /backblaze/i, servico: /^(backblaze|bzserv)/i },
  { id: 'duplicati', nome: 'Duplicati', programa: /duplicati/i, servico: /^duplicati/i },
] as const;
export type ProgramaDeBackup = (typeof PROGRAMAS_DE_BACKUP)[number]['id'];

/** What a technician may choose: the Windows backup, a program of the list, or "no backup on this machine". */
export const OPCOES_DE_BACKUP = [
  'windows',
  ...PROGRAMAS_DE_BACKUP.map((p) => p.id),
  'nenhum',
] as const;
export type OpcaoDeBackup = (typeof OPCOES_DE_BACKUP)[number];

export const ROTULO_OPCAO_DE_BACKUP: Record<OpcaoDeBackup, string> = {
  windows: 'Backup do Windows',
  ...(Object.fromEntries(PROGRAMAS_DE_BACKUP.map((p) => [p.id, p.nome])) as Record<
    ProgramaDeBackup,
    string
  >),
  nenhum: 'Sem backup nesta máquina',
};

export const DIAS_PADRAO_DO_BACKUP = 3;
export const DIAS_MAXIMOS_DO_BACKUP = 30;
/** An inventory older than this says nothing about today. */
const INVENTARIO_VELHO_DIAS = 3;

export const ESTADOS_DO_BACKUP = [
  'em_dia',
  'atrasado',
  'parado',
  'nao_encontrado',
  'sem_informacao',
  'sem_backup',
  'nao_definido',
] as const;
export type EstadoDoBackup = (typeof ESTADOS_DO_BACKUP)[number];

export const ROTULO_ESTADO_BACKUP: Record<EstadoDoBackup, string> = {
  em_dia: 'Em dia',
  atrasado: 'Atrasado',
  parado: 'Parado',
  nao_encontrado: 'Não encontrado',
  sem_informacao: 'Sem informação',
  sem_backup: 'Sem backup (de propósito)',
  nao_definido: 'Não definido',
};

export const definirBackupSchema = z
  .object({
    /** null takes the choice back (the machine goes back to what the customer chose). */
    programa: z.enum(OPCOES_DE_BACKUP).nullable(),
    diasMaximos: z
      .number()
      .int()
      .min(1, 'O prazo vai de 1 a 30 dias.')
      .max(DIAS_MAXIMOS_DO_BACKUP, 'O prazo vai de 1 a 30 dias.')
      .default(DIAS_PADRAO_DO_BACKUP),
  })
  .strict();
export type DefinirBackup = z.input<typeof definirBackupSchema>;

export interface EsperadoDoBackup {
  programa: OpcaoDeBackup;
  diasMaximos: number;
}

/** The machine's own choice beats the customer's; with neither, nothing is expected. */
export function esperadoDaMaquina(
  daMaquina: EsperadoDoBackup | null,
  doCliente: EsperadoDoBackup | null,
): (EsperadoDoBackup & { origem: 'maquina' | 'cliente' }) | null {
  if (daMaquina) return { ...daMaquina, origem: 'maquina' };
  if (doCliente) return { ...doCliente, origem: 'cliente' };
  return null;
}

/** What the agent reads of the Windows backup (agent 0.22.0 and later; absent before). */
export interface BackupDoWindows {
  ultimoSucessoEm: string | null;
  ultimoFalhou: boolean | null;
}

export interface EntradaDoEstadoDoBackup {
  esperado: EsperadoDoBackup | null;
  /** The programs and services of the latest inventory of the valid agent (null = there is none). */
  inventario: {
    software: { nome: string }[];
    servicos: { nome: string; estado: 'rodando' | 'parado' }[];
  } | null;
  coletadoEm: string | null;
  agora: Date;
  windows?: BackupDoWindows | null;
}

export interface EstadoDaMaquina {
  estado: EstadoDoBackup;
  /** One plain sentence for the screen. */
  motivo: string;
  /** The name of the program that is expected (null when none). */
  programa: string | null;
}

const DIA_MS = 86_400_000;

/** Works out the backup state of one machine. Never "em dia" without a recent reading. */
export function estadoDoBackup(e: EntradaDoEstadoDoBackup): EstadoDaMaquina {
  if (!e.esperado) {
    return {
      estado: 'nao_definido',
      motivo: 'Ninguém escolheu qual backup esta máquina deve ter.',
      programa: null,
    };
  }
  const nome = ROTULO_OPCAO_DE_BACKUP[e.esperado.programa];
  if (e.esperado.programa === 'nenhum') {
    return { estado: 'sem_backup', motivo: 'Marcada como máquina sem backup.', programa: null };
  }
  const velho =
    !e.inventario ||
    !e.coletadoEm ||
    e.agora.getTime() - new Date(e.coletadoEm).getTime() > INVENTARIO_VELHO_DIAS * DIA_MS;
  if (velho || !e.inventario) {
    return {
      estado: 'sem_informacao',
      motivo: 'A máquina não manda dados há mais de 3 dias (ou nunca mandou).',
      programa: nome,
    };
  }

  if (e.esperado.programa === 'windows') {
    const w = e.windows;
    if (!w) {
      return {
        estado: 'sem_informacao',
        motivo: 'O agente desta máquina ainda não lê o Backup do Windows (vem na versão 0.22.0).',
        programa: nome,
      };
    }
    if (!w.ultimoSucessoEm) {
      return {
        estado: 'nao_encontrado',
        motivo: 'Nunca houve backup do Windows nesta máquina.',
        programa: nome,
      };
    }
    const dias = Math.floor((e.agora.getTime() - new Date(w.ultimoSucessoEm).getTime()) / DIA_MS);
    if (w.ultimoFalhou) {
      return { estado: 'atrasado', motivo: 'O último backup do Windows falhou.', programa: nome };
    }
    if (dias > e.esperado.diasMaximos) {
      return {
        estado: 'atrasado',
        motivo: `Faz ${dias} dias do último backup (o limite é ${e.esperado.diasMaximos}).`,
        programa: nome,
      };
    }
    return {
      estado: 'em_dia',
      motivo: 'O último backup do Windows está dentro do prazo.',
      programa: nome,
    };
  }

  const p = PROGRAMAS_DE_BACKUP.find((x) => x.id === e.esperado?.programa);
  if (!p)
    return { estado: 'sem_informacao', motivo: 'Programa de backup desconhecido.', programa: nome };
  if (!e.inventario.software.some((s) => p.programa.test(s.nome))) {
    return {
      estado: 'nao_encontrado',
      motivo: `${p.nome} não está instalado nesta máquina.`,
      programa: p.nome,
    };
  }
  const servicos = e.inventario.servicos.filter((s) => p.servico.test(s.nome));
  if (servicos.length === 0) {
    return {
      estado: 'sem_informacao',
      motivo: `${p.nome} está instalado, mas o serviço dele não apareceu na lista da máquina.`,
      programa: p.nome,
    };
  }
  if (servicos.some((s) => s.estado === 'rodando')) {
    return {
      estado: 'em_dia',
      motivo: `${p.nome} está instalado e com o serviço rodando (a data do último backup ainda não é lida).`,
      programa: p.nome,
    };
  }
  return { estado: 'parado', motivo: `O serviço do ${p.nome} está parado.`, programa: p.nome };
}

// ---------- The screens ----------

export interface MaquinaNoBackup {
  id: string;
  nome: string;
  unidade: string;
  /** What this machine must have (its own choice or the customer's); null = not defined. */
  esperado: (EsperadoDoBackup & { origem: 'maquina' | 'cliente' }) | null;
  /** Only the machine's own choice, to edit it. */
  proprio: EsperadoDoBackup | null;
  estado: EstadoDoBackup;
  motivo: string;
  programa: string | null;
  /** When the latest inventory of the valid agent arrived. */
  coletadoEm: string | null;
  /** The moment of the last successful Windows backup (agent 0.22.0 and later); null when it is not read or never happened. */
  ultimoBackupEm: string | null;
}

export interface BackupDoCliente {
  padrao: EsperadoDoBackup | null;
  resumo: Record<EstadoDoBackup, number>;
  maquinas: MaquinaNoBackup[];
}
