// A fake collection agent for the tests (the same idea as the fake Telegram): it talks to the API
// exactly like the Go agent will, with the token and the fingerprint header, and nothing else.
import type { Inventario } from '@glpi/shared';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { type Cookies, ORIGEM } from './app.js';

export const IMPRESSAO_A = 'a'.repeat(64);
export const IMPRESSAO_B = 'b'.repeat(64);

export function inventarioExemplo(mudancas: Partial<Inventario> = {}): Inventario {
  return {
    agente: { versao: '0.1.0', segundosAtivo: 120 },
    maquina: {
      nome: 'PC-FINANCEIRO',
      fabricante: 'Dell Inc.',
      modelo: 'OptiPlex 7090',
      numeroSerie: 'SN-EXEMPLO-001',
    },
    sistema: {
      nome: 'Windows 11 Pro',
      versao: '23H2',
      build: '22631.4317',
      arquitetura: 'x64',
    },
    hardware: {
      processador: { modelo: 'Intel Core i5-11500', nucleos: 6 },
      memoriaTotalBytes: 17_179_869_184,
      discos: [
        {
          nome: 'C:',
          tipo: 'ssd',
          tamanhoBytes: 512_110_190_592,
          livreBytes: 200_000_000_000,
          numeroSerie: 'DISCO-SN-001',
        },
      ],
    },
    rede: { macPrincipal: 'AA:BB:CC:DD:EE:01', ipv4: ['192.168.1.25'] },
    software: [
      { nome: 'Google Chrome', versao: '130.0.0.0', editor: 'Google LLC' },
      { nome: 'AnyDesk', versao: '9.0.1', editor: 'philandro Software GmbH' },
    ],
    servicos: [
      { nome: 'Spooler', estado: 'rodando' },
      { nome: 'wuauserv', estado: 'parado' },
    ],
    anydesk: { id: '123456789' },
    ...mudancas,
  };
}

export class AgenteFalso {
  token: string | null = null;

  constructor(
    readonly app: FastifyInstance,
    readonly impressao: string = IMPRESSAO_A,
    readonly versao: string = '0.1.0',
    /** The platform the agent says it has; undefined = the field is not sent (the regular agent of today). */
    readonly plataforma?: string,
  ) {}

  /** Deployment by customer code (step 7): the installer sends the code, the name of the computer and the fingerprint. */
  implantar(codigo: string, nome = 'PC-DA-LOJA', ip?: string): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'POST',
      url: '/api/agente/implantar',
      payload: {
        codigo,
        nome,
        impressao: this.impressao,
        versao: this.versao,
        ...(this.plataforma ? { plataforma: this.plataforma } : {}),
      },
      ...(ip ? { remoteAddress: ip } : {}),
    });
  }

  /** Deploys and keeps the token. Throws if it fails. */
  async implantarOuFalhar(codigo: string, nome?: string): Promise<{ pendente: boolean }> {
    const r = await this.implantar(codigo, nome);
    if (r.statusCode !== 201) throw new Error(`deployment failed: ${r.statusCode} ${r.body}`);
    const corpo = r.json<{ token: string; pendente: boolean }>();
    this.token = corpo.token;
    return { pendente: corpo.pendente };
  }

  /** A copy that talks as the same agent (same token) but from a machine with another fingerprint. */
  comoOutraMaquina(impressao: string): AgenteFalso {
    const c = new AgenteFalso(this.app, impressao, this.versao, this.plataforma);
    c.token = this.token;
    return c;
  }

  registrar(codigo: string, ip?: string): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'POST',
      url: '/api/agente/registrar',
      payload: {
        codigo,
        impressao: this.impressao,
        versao: this.versao,
        ...(this.plataforma ? { plataforma: this.plataforma } : {}),
      },
      ...(ip ? { remoteAddress: ip } : {}),
    });
  }

  /** Enrolls and keeps the token. Throws if it fails. */
  async registrarOuFalhar(codigo: string): Promise<string> {
    const r = await this.registrar(codigo);
    if (r.statusCode !== 201) throw new Error(`enrollment failed: ${r.statusCode} ${r.body}`);
    this.token = r.json<{ token: string }>().token;
    return this.token;
  }

  private cabecalhos(extra: Record<string, string> = {}) {
    return {
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      'x-agente-impressao': this.impressao,
      ...extra,
    };
  }

  /** Step 9: "Quem usa este computador?" typed in the installer (only while the machine waits for approval). */
  informarPessoas(
    pessoas: unknown[],
    cabecalhos: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'POST',
      url: '/api/agente/pessoas',
      payload: { pessoas },
      headers: this.cabecalhos(cabecalhos),
    });
  }

  /** The portal of this computer (docs/acesso-pelo-pc.md): asks for the link that opens it. */
  linkPc(cabecalhos: Record<string, string> = {}): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'POST',
      url: '/api/agente/link-pc',
      payload: {},
      headers: this.cabecalhos(cabecalhos),
    });
  }

  batimento(
    corpo: object = { versao: this.versao },
    cabecalhos: Record<string, string> = {},
  ): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'POST',
      url: '/api/agente/batimento',
      payload: corpo,
      headers: this.cabecalhos(cabecalhos),
    });
  }

  /** Self-update (step 6): is there a version for this agent? */
  atualizacao(plataforma = 'windows-amd64'): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'GET',
      url: `/api/agente/atualizacao?plataforma=${plataforma}`,
      headers: this.cabecalhos(),
    });
  }

  arquivoDaAtualizacao(
    versao: string,
    plataforma = 'windows-amd64',
  ): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'GET',
      url: `/api/agente/atualizacao/arquivo?plataforma=${plataforma}&versao=${versao}`,
      headers: this.cabecalhos(),
    });
  }

  resultadoDaAtualizacao(corpo: object): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'POST',
      url: '/api/agente/atualizacao/resultado',
      payload: corpo,
      headers: this.cabecalhos(),
    });
  }

  /** Who am I (stage 5, step 9): the id of the agent's own machine. */
  eu(): Promise<LightMyRequestResponse> {
    return this.app.inject({ method: 'GET', url: '/api/agente/eu', headers: this.cabecalhos() });
  }

  /** Waiting for work (stage 5, step 8). `espera` is how many seconds the server may hold the answer. */
  acoes(espera = 0): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'GET',
      url: `/api/agente/acoes?espera=${espera}`,
      headers: this.cabecalhos(),
    });
  }

  /** Sends the gzip of the msinfo32 file of an action (raw body, content type gzip). */
  enviarNfo(acaoId: string, corpo: Buffer | string): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'POST',
      url: `/api/agente/acoes/${acaoId}/nfo`,
      headers: { ...this.cabecalhos(), 'content-type': 'application/gzip' },
      payload: corpo,
    });
  }

  /** The wallpaper picture of an action handed to this agent (2026-11-06). */
  imagemDaAcao(id: string): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'GET',
      url: `/api/agente/acoes/${id}/imagem`,
      headers: this.cabecalhos(),
    });
  }

  /** Reports how an action ended. */
  resultadoDaAcao(id: string, corpo: unknown): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'POST',
      url: `/api/agente/acoes/${id}/resultado`,
      payload: corpo as object,
      headers: this.cabecalhos(),
    });
  }

  /** The events of the agent (diagnosis, 2026-11-15): fixed codes and a date. */
  eventos(corpo: unknown): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'POST',
      url: '/api/agente/eventos',
      payload: corpo as object,
      headers: this.cabecalhos(),
    });
  }

  inventario(
    dados: unknown = inventarioExemplo(),
    opcoes: { chave?: string; coletadoEm?: string } = {},
  ): Promise<LightMyRequestResponse> {
    return this.app.inject({
      method: 'POST',
      url: '/api/agente/inventario',
      payload: {
        chaveEnvio: opcoes.chave ?? randomUUID(),
        coletadoEm: opcoes.coletadoEm ?? new Date().toISOString(),
        dados,
      },
      headers: this.cabecalhos(),
    });
  }
}

/** The team generates the installation code on the machine record. */
export async function gerarCodigo(
  app: FastifyInstance,
  cookies: Cookies,
  maquinaId: string,
): Promise<string> {
  const r = await app.inject({
    method: 'POST',
    url: `/api/maquinas/${maquinaId}/agente/codigo`,
    payload: {},
    cookies,
    headers: { origin: ORIGEM },
  });
  if (r.statusCode !== 201) throw new Error(`code failed: ${r.statusCode} ${r.body}`);
  return r.json<{ codigo: string }>().codigo;
}

/** The team generates a deployment code for a customer (shown once, as IMPL-XXXX-XXXX-XXXX-XXXX). */
export async function gerarCodigoImplantacao(
  app: FastifyInstance,
  cookies: Cookies,
  clienteId: string,
  corpo: { unidadeId?: string | null; dias?: number; limite?: number } = {},
): Promise<string> {
  const r = await app.inject({
    method: 'POST',
    url: `/api/clientes/${clienteId}/implantacao`,
    payload: corpo,
    cookies,
    headers: { origin: ORIGEM },
  });
  if (r.statusCode !== 201) throw new Error(`deployment code failed: ${r.statusCode} ${r.body}`);
  return r.json<{ codigo: string }>().codigo;
}
