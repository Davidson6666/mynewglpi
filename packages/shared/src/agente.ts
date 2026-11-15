import { z } from 'zod';
import { PLATAFORMAS_AGENTE } from './agente-atualizacao.js';

// Contract between the collection agent (stage 5) and the server. Everything the agent may send
// is listed here, and nothing else: every object is strict, so an unknown key is refused (the
// database repeats the check on the top-level keys). The list only grows after David approves it
// (docs/etapa-5.md, D4). Messages are for the agent's log, not for end users.

/** Seconds between two heartbeats, and between two full inventories (sent back on enrollment). */
export const INTERVALO_BATIMENTO_SEGUNDOS = 300;
export const INTERVALO_INVENTARIO_SEGUNDOS = 86_400;
/** A machine with no heartbeat for this long is shown as offline. */
export const MINUTOS_SEM_CONTATO_OFFLINE = 15;
/** Validity of an installation code, in hours (David, 2026-10-20). */
export const HORAS_VALIDADE_CODIGO = 24;
/** Largest accepted inventory body, in bytes (the database repeats this limit). */
export const LIMITE_INVENTARIO_BYTES = 512 * 1024;
/** Wrong installation codes tolerated per address in the window below. */
export const TENTATIVAS_REGISTRO_POR_IP = 5;
export const MINUTOS_JANELA_TENTATIVAS_REGISTRO = 15;

/** Alphabet of the installation code: no 0/O, 1/I/L. 16 characters = about 79 bits. */
export const ALFABETO_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const TAMANHO_CODIGO = 16;

/** Shows a code as XXXX-XXXX-XXXX-XXXX. */
export function formatarCodigo(codigo: string): string {
  return codigo.match(/.{1,4}/g)?.join('-') ?? codigo;
}

/** Accepts the code with dashes, spaces and lower case, as a person types or pastes it. */
export const codigoRegistroSchema = z
  .string()
  .max(40)
  .transform((v) => v.replace(/[\s-]/g, '').toUpperCase())
  .refine((v) => new RegExp(`^[${ALFABETO_CODIGO}]{${TAMANHO_CODIGO}}$`).test(v));

/** Hash of stable machine identifiers, made by the agent (never the raw identifier). */
export const impressaoSchema = z.string().regex(/^[0-9a-f]{64}$/);

const versaoSchema = z.string().min(1).max(40);

// ---------- Requests ----------

export const registrarAgenteSchema = z
  .object({
    codigo: codigoRegistroSchema,
    impressao: impressaoSchema,
    versao: versaoSchema,
    // Only the legacy agent sends it; absent means the regular agent of today.
    plataforma: z.enum(PLATAFORMAS_AGENTE).optional(),
  })
  .strict();
export type RegistrarAgente = z.infer<typeof registrarAgenteSchema>;

export const batimentoSchema = z.object({ versao: versaoSchema }).strict();

const texto = (max: number) => z.string().trim().min(1).max(max);
const textoOuNulo = (max: number) => z.string().trim().max(max).nullable();
const bytes = z
  .number()
  .int()
  .min(0)
  .max(2 ** 50);

/** Only digits, 8 to 12: anything else is "not found" (the agent sends null). */
export const anydeskColetadoSchema = z.string().regex(/^[0-9]{8,12}$/);

const ipv4 = z.string().regex(/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/);

const mac = z.string().regex(/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/);

/** Kind of equipment, from the chassis type the firmware reports (SMBIOS). Added in agent 0.15.0 (David, 2026-10-30). */
export const TIPOS_EQUIPAMENTO = ['desktop', 'notebook', 'outro'] as const;
export type TipoEquipamento = (typeof TIPOS_EQUIPAMENTO)[number];

/** How the main network interface connects: the kind of adapter only, never the name of a Wi-Fi network. Agent 0.15.0. */
export const TIPOS_CONEXAO = ['wifi', 'cabo', 'outro'] as const;
export type TipoConexao = (typeof TIPOS_CONEXAO)[number];

/** The state of the antivirus as the Windows Security Center reports it (the agent translates the API's codes). */
export const ESTADOS_ANTIVIRUS = [
  'protegido',
  'atencao',
  'nao_monitorado',
  'desconhecido',
] as const;
export type EstadoAntivirus = (typeof ESTADOS_ANTIVIRUS)[number];
export const ROTULO_ESTADO_ANTIVIRUS: Record<EstadoAntivirus, string> = {
  protegido: 'Protegido',
  atencao: 'Precisa de atenção (desligado, pausado ou desatualizado)',
  nao_monitorado: 'Nenhum antivírus monitorado pelo Windows',
  desconhecido: 'Não foi possível saber',
};

const inteiroOuNulo = (min: number, max: number) => z.number().int().min(min).max(max).nullable();
const simNaoOuNulo = z.boolean().nullable();
const contagem = z.number().int().min(0).max(100_000);

/** BitLocker of the Windows disk, as Explorer shows it (shell property System.Volume.BitLockerProtection). */
export const ESTADOS_BITLOCKER = ['ligado', 'desligado', 'suspenso'] as const;

/** Health, read by the collector through Windows APIs only. Counts and flags, never text from logs. */
export const saudeSchema = z
  .object({
    discos: z
      .array(
        z
          .object({
            nome: texto(256),
            falhaPrevista: simNaoOuNulo,
            temperaturaC: inteiroOuNulo(-40, 150),
            horasLigado: inteiroOuNulo(0, 2_000_000),
            desgastePercent: inteiroOuNulo(0, 255),
          })
          .strict(),
      )
      .max(32)
      .optional(),
    bateria: z
      .object({
        capacidadeProjetoMWh: z.number().int().min(0).max(10_000_000),
        capacidadeAtualMWh: z.number().int().min(0).max(10_000_000),
        ciclos: inteiroOuNulo(0, 1_000_000),
      })
      .strict()
      .nullable()
      .optional(),
    falhas30d: z
      .object({
        telasAzuis: contagem,
        desligamentosInesperados: contagem,
        errosDisco: contagem,
        travamentos: contagem,
      })
      .strict()
      .optional(),
    windows: z
      .object({
        ultimaAtualizacao: z.iso.date().nullable(),
        reinicioPendente: simNaoOuNulo,
        ativado: simNaoOuNulo,
        firewallLigado: simNaoOuNulo,
        bitlocker: z.enum(ESTADOS_BITLOCKER).nullable().optional(),
      })
      .strict()
      .optional(),
    win11: z
      .object({ tpm2: simNaoOuNulo, secureBoot: simNaoOuNulo, uefi: simNaoOuNulo })
      .strict()
      .optional(),
    uso: z
      .object({
        diasLigado: inteiroOuNulo(0, 100_000),
        memoriaUsoPercent: inteiroOuNulo(0, 100),
        // Names of the HKLM Run entries only, never the command line (it can carry paths with user names).
        inicializacao: z.array(texto(256)).max(200),
      })
      .strict()
      .optional(),
    // The Windows backup log (agent 0.22.0; 2026-11-14): the moment of the last successful backup and whether the newest backup event is a
    // failure. Both empty = the log has no backup at all. Never an event text, a path or a file name.
    backup: z
      .object({
        ultimoSucessoEm: z.iso.datetime({ offset: true }).nullable(),
        ultimoFalhou: simNaoOuNulo,
      })
      .strict()
      .optional(),
  })
  .strict();

/**
 * The inventory. Groups and fields are those approved by David on 2026-10-20 (docs/etapa-5.md, D4).
 * Never collected: file contents, file or folder names, browser data, e-mail, other user accounts,
 * processes, environment variables, Wi-Fi networks, open connections, any password or token.
 */
export const inventarioSchema = z
  .object({
    agente: z.object({ versao: versaoSchema, segundosAtivo: z.number().int().min(0) }).strict(),
    maquina: z
      .object({
        nome: texto(255),
        fabricante: textoOuNulo(120),
        modelo: textoOuNulo(120),
        numeroSerie: textoOuNulo(120),
        // Optional: agents older than 0.15.0 do not send it.
        tipoEquipamento: z.enum(TIPOS_EQUIPAMENTO).nullable().optional(),
      })
      .strict(),
    sistema: z
      .object({
        nome: texto(120),
        versao: textoOuNulo(60),
        build: textoOuNulo(60),
        arquitetura: textoOuNulo(30),
        // Technical data added on 2026-10-26 (approved by the David). Optional: agents older than 0.9.0 do not send them.
        instaladoEm: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
        antivirus: z
          .object({
            estado: z.enum(ESTADOS_ANTIVIRUS),
            produtos: z.array(texto(80)).max(8),
          })
          .strict()
          .optional(),
      })
      .strict(),
    hardware: z
      .object({
        processador: z
          .object({
            modelo: textoOuNulo(160),
            nucleos: z.number().int().min(1).max(1024).nullable(),
          })
          .strict(),
        memoriaTotalBytes: bytes.nullable(),
        // Added on 2026-10-26, as siblings of `processador` on purpose: the database puts the whole `processador` object in its
        // "hardware changed" summary, so a new key inside it would raise a false change on every machine.
        threads: z.number().int().min(1).max(4096).nullable().optional(),
        frequenciaMhz: z.number().int().min(1).max(20000).nullable().optional(),
        memoriaModulos: z
          .array(
            z
              .object({
                capacidadeBytes: bytes,
                tipo: textoOuNulo(20),
                velocidadeMhz: z.number().int().min(1).max(20000).nullable(),
                fabricante: textoOuNulo(60),
                partNumber: textoOuNulo(60),
              })
              .strict(),
          )
          .max(32)
          .optional(),
        gpus: z
          .array(
            z
              .object({
                modelo: texto(160),
                memoriaBytes: bytes.nullable(),
                driver: textoOuNulo(60),
                // Agent 0.24.0 (2026-11-15): the date of the driver.
                dataDoDriver: z.iso.date().nullable().optional(),
              })
              .strict(),
          )
          .max(8)
          .optional(),
        placaMae: z
          .object({ fabricante: textoOuNulo(120), modelo: textoOuNulo(120) })
          .strict()
          .optional(),
        // Agent 0.24.0 (2026-11-15): the memory slots (from the SMBIOS table) and the socket label of the processor. Siblings of `processador`.
        memoriaArranjo: z
          .object({
            slots: z.number().int().min(1).max(64),
            livres: z.number().int().min(0).max(64),
            soldada: z.boolean().nullable(),
            maximoBytes: bytes.nullable(),
          })
          .strict()
          .optional(),
        processadorSocket: textoOuNulo(30).optional(),
        bios: z
          .object({
            fabricante: textoOuNulo(120),
            versao: textoOuNulo(120),
            data: textoOuNulo(30),
          })
          .strict()
          .optional(),
        // Optional (agent 0.15.0). Active monitors only, the main one flagged. Sibling of `processador` on purpose, like the other new keys.
        monitores: z
          .array(
            z
              .object({
                fabricante: textoOuNulo(60),
                modelo: textoOuNulo(80),
                polegadas: z.number().min(0.1).max(200).nullable(),
                larguraPx: z.number().int().min(1).max(20000).nullable(),
                alturaPx: z.number().int().min(1).max(20000).nullable(),
                hz: z.number().int().min(1).max(1000).nullable(),
                principal: z.boolean(),
                // Agent 0.24.0 (2026-11-15): the product code of the EDID (a model identifier, never the serial) and the kind of input.
                codigoProduto: z
                  .string()
                  .regex(/^[0-9A-F]{4}$/)
                  .nullable()
                  .optional(),
                entrada: z.enum(['digital', 'analogica']).nullable().optional(),
              })
              .strict(),
          )
          .max(8)
          .optional(),
        discos: z
          .array(
            z
              .object({
                nome: texto(64),
                tipo: z.enum(['ssd', 'hdd', 'outro']),
                tamanhoBytes: bytes,
                livreBytes: bytes.nullable(),
                numeroSerie: textoOuNulo(120),
              })
              .strict(),
          )
          .max(64),
      })
      .strict(),
    rede: z
      .object({
        // MAC of the main interface only (David, 2026-10-20): helps to spot a duplicated machine.
        macPrincipal: mac.nullable(),
        // Internal IPv4 of the active adapters; the first one is the main interface's.
        ipv4: z.array(ipv4).max(8),
        // Optional (agent 0.15.0): how the main interface connects.
        conexao: z.enum(TIPOS_CONEXAO).nullable().optional(),
      })
      .strict(),
    software: z
      .array(
        z.object({ nome: texto(255), versao: textoOuNulo(100), editor: textoOuNulo(200) }).strict(),
      )
      .max(3000),
    // Name and state only: no path, no command line (they carry user names and secrets).
    servicos: z
      .array(z.object({ nome: texto(256), estado: z.enum(['rodando', 'parado']) }).strict())
      .max(1500),
    // No user: the agent does not read who is logged in (decision of 2026-10-24; the service account cannot query the sessions).
    // The ID only. The agent never reads a password of unattended access.
    anydesk: z.object({ id: anydeskColetadoSchema.nullable() }).strict(),
    // Machine health (2026-11-05, docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md). Optional, and every part of it
    // too: an older agent sends none, and a machine without a battery, an NVMe disk or some registry key sends what it has.
    saude: saudeSchema.optional(),
  })
  .strict();
export type Inventario = z.infer<typeof inventarioSchema>;
export type SaudeDaMaquina = z.infer<typeof saudeSchema>;

/** Top-level groups, in the same order the database CHECK uses. */
export const GRUPOS_INVENTARIO = Object.keys(inventarioSchema.shape);

export const enviarInventarioSchema = z
  .object({
    // One key per delivery attempt: a resend after a lost answer never duplicates a record.
    chaveEnvio: z.uuid(),
    coletadoEm: z.iso.datetime({ offset: true }),
    dados: inventarioSchema,
  })
  .strict();
export type EnviarInventario = z.infer<typeof enviarInventarioSchema>;

// ---------- Answers ----------

export interface RespostaRegistroAgente {
  /** Shown once. The server keeps only its hash. */
  token: string;
  intervaloBatimentoSegundos: number;
  intervaloInventarioSegundos: number;
}

export interface RespostaInventario {
  /** False when the content is the same as the latest one (nothing new to keep). */
  gravado: boolean;
}

// ---------- The team's side (machine record) ----------

export type EstadoAgente = 'sem_agente' | 'online' | 'offline';

export const ROTULO_ESTADO_AGENTE: Record<EstadoAgente, string> = {
  sem_agente: 'Sem agente',
  online: 'Online',
  offline: 'Offline',
};

/**
 * Online/offline is derived, never stored: a stored value would go stale the moment the agent
 * stops. `statusAgente` is 'sem_agente' or 'com_agente'.
 */
export function estadoDoAgente(
  statusAgente: string,
  ultimoContatoEm: Date | string | null,
  agora: Date = new Date(),
): EstadoAgente {
  if (statusAgente !== 'com_agente') return 'sem_agente';
  if (!ultimoContatoEm) return 'offline';
  const passou = agora.getTime() - new Date(ultimoContatoEm).getTime();
  return passou <= MINUTOS_SEM_CONTATO_OFFLINE * 60_000 ? 'online' : 'offline';
}

export interface AgenteDaMaquina {
  estado: EstadoAgente;
  versao: string | null;
  registradoEm: string | null;
  ultimoContatoEm: string | null;
  /** The open installation code, if any. The code itself is never returned again. */
  codigoAberto: { criadoEm: string; expiraEm: string } | null;
  /** Fields of the machine record whose current value came from the agent. */
  camposColetados: string[];
  /**
   * The typed serial and the one the agent collected differ, and nobody confirmed this pair yet.
   * The agent never replaces a typed serial: the team decides (docs/etapa-5.md, step 3).
   */
  serialDivergente: { digitado: string; coletado: string } | null;
  /** Who confirmed "the typed serial is the right one", when the last pair was confirmed. */
  serialConfirmado: { em: string; por: string | null } | null;
}

/** One machine with a divergent serial, for the card of the panel (team only). */
export interface MaquinaComSerialDivergente {
  id: string;
  nome: string;
  clienteId: string;
  clienteNome: string;
  digitado: string;
  coletado: string;
}

// ---------- Retention of the inventory (stage 5, step 3; docs/retencao.md) ----------
/** Provisional default (a year): to be confirmed with the accountant or the lawyer. */
export const RETENCAO_INVENTARIO_PADRAO_DIAS = 365;
/**
 * The agent may deliver an inventory up to this many days late (the offline queue lives 7 days), with the SAME
 * send key. Removing a snapshot sooner than that window could let a late delivery store it again.
 */
export const JANELA_ENTREGA_ATRASADA_DIAS = 8;
/**
 * The smallest retention period accepted outside a test environment, in the database and in the configuration.
 * It exists BECAUSE of the delivery window above (with a margin): a smaller period could delete a snapshot that a
 * delayed agent still delivers again.
 */
export const RETENCAO_INVENTARIO_MINIMO_DIAS = 30;

export interface ExecucaoRetencao {
  quando: string;
  totalRemovido: number;
  prazoDias: number;
  origem: 'agendada' | 'manual';
}

/** What the team sees about the retention of the inventory (the administrator may also run it). */
export interface RetencaoInventario {
  prazoDias: number;
  /** The period is provisional until the accountant or the lawyer confirms it. */
  provisorio: boolean;
  minimoDias: number;
  /** The latest runs, newest first. Totals only, never any inventory value. */
  execucoes: ExecucaoRetencao[];
}

export interface CodigoInstalacaoGerado {
  /** Shown once, as XXXX-XXXX-XXXX-XXXX. */
  codigo: string;
  expiraEm: string;
}

/**
 * What the "Dados técnicos" tab shows: the technical data of the machine taken from the latest inventory of its valid agent. No
 * software, no services and no AnyDesk ID (those stay behind "Ver inventário" and "Mostrar ID", which are audited).
 */
export interface EspecificacoesDaMaquina {
  coletadoEm: string;
  /** `tipoEquipamento` is null for an agent older than 0.15.0. */
  maquina: {
    fabricante: string | null;
    modelo: string | null;
    tipoEquipamento: Inventario['maquina']['tipoEquipamento'] | null;
  };
  sistema: Inventario['sistema'];
  hardware: Inventario['hardware'];
  /** `conexao` is null for an agent older than 0.15.0. */
  rede: { macPrincipal: string | null; conexao: Inventario['rede']['conexao'] | null };
  /** The browsers installed, recognised by the name of the program (the list of programs itself never leaves the server). */
  navegadores: string[];
  /** Machine health (agent 0.19.0 and newer); absent for an older agent. */
  saude?: SaudeDaMaquina;
}

const NAVEGADORES: Array<[string, RegExp]> = [
  ['Brave', /^Brave/i],
  ['Google Chrome', /^Google Chrome/i],
  ['Microsoft Edge', /^Microsoft Edge(?! WebView)/i],
  ['Mozilla Firefox', /^Mozilla Firefox/i],
  ['Opera', /^Opera/i],
  ['Vivaldi', /^Vivaldi/i],
];

/**
 * The browsers installed, recognised by the name of the program, in alphabetical order. The agent cannot tell which one is the default
 * (that is a choice of each user), so callers must say "installed", never "main".
 */
export function navegadoresInstalados(software: Inventario['software'] | undefined): string[] {
  return NAVEGADORES.filter(([, padrao]) => (software ?? []).some((s) => padrao.test(s.nome))).map(
    ([nome]) => nome,
  );
}

/** The numbers at the top of the panel: the machines the user may see, by agent state. */
export interface ResumoDasMaquinas {
  /** Active machines that are not waiting for approval. */
  total: number;
  online: number;
  offline: number;
  semAgente: number;
  aguardandoAprovacao: number;
  /** The machines with an agent that has been silent the longest (never more than 8). */
  semContatoHaMaisTempo: {
    id: string;
    nome: string;
    clienteId: string;
    clienteNome: string;
    ultimoContatoEm: string;
  }[];
}

export interface InventarioDaMaquina {
  coletadoEm: string;
  recebidoEm: string;
  dados: Inventario;
}
