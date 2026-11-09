// The Bling API v3 client (David, 2026-11-07), READ ONLY: authorization with OAuth 2.0 (authorization code), a renewal that rotates the
// refresh token, and a look-up of a contact by CNPJ. Nothing here ever writes to the Bling account. The client id and secret go in the
// Basic header (never in the body or the address), every call waits its turn (the account allows 3 requests per second) and has a timeout.
// Names of the answer fields follow the v3 documentation; every one is optional on our side, so a missing field is just left empty.

const URL_AUTORIZAR = 'https://www.bling.com.br/Api/v3/oauth/authorize';
const URL_BASE = 'https://api.bling.com.br/Api/v3';
const PRAZO_MS = 15_000;

export class ErroDoBling extends Error {
  constructor(
    /** nao_autorizado: the access token was refused. recusado: the code or the refresh token was refused. fora_do_ar: anything else. */
    readonly tipo: 'nao_autorizado' | 'recusado' | 'fora_do_ar',
  ) {
    super(tipo);
  }
}

/**
 * One request at a time, each released at least `intervaloMs` after the PREVIOUS ONE WAS ACTUALLY RELEASED (3 per second is 334 ms; 350
 * leaves room). They line up in a queue, and a timer that fires early (about 15 ms on Windows) or a wake-up that comes late never makes
 * two requests closer than the interval.
 */
export class LimitadorDoBling {
  private fila: Promise<void> = Promise.resolve();
  private ultima = 0;
  constructor(private readonly intervaloMs = 350) {}
  esperar(): Promise<void> {
    const vez = this.fila.then(async () => {
      let falta = this.ultima + this.intervaloMs - Date.now();
      while (falta > 0) {
        await new Promise((resolve) => setTimeout(resolve, falta));
        falta = this.ultima + this.intervaloMs - Date.now();
      }
      this.ultima = Date.now();
    });
    this.fila = vez;
    return vez;
  }
}

export interface TokensDoBling {
  access: string;
  refresh: string;
  expiraEm: Date;
}

/** What the sheet may take from a Bling contact: registration data only, never an order, an invoice or a value. */
export interface ContatoDoBling {
  razaoSocial: string | null;
  nomeFantasia: string | null;
  cnpj: string | null;
  inscricaoEstadual: string | null;
  telefone: string | null;
  email: string | null;
  endereco: string | null;
}

const texto = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : typeof v === 'number' ? String(v) : null;
const registro = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};

/** "Avenida X, 100 - Sala 2, Centro, Cidade/UF, CEP 00000-000", leaving out what is empty. */
function enderecoDoBling(e: Record<string, unknown>): string | null {
  const rua = [texto(e['endereco']), texto(e['numero'])].filter(Boolean).join(', ');
  const complemento = texto(e['complemento']);
  const cidade = [texto(e['municipio']), texto(e['uf'])].filter(Boolean).join('/');
  const cep = texto(e['cep']);
  const partes = [
    complemento && rua ? `${rua} - ${complemento}` : rua,
    texto(e['bairro']),
    cidade,
    cep ? `CEP ${cep}` : null,
  ].filter(Boolean);
  return partes.length > 0 ? partes.join(', ') : null;
}

export function contatoDoBling(detalhe: unknown): ContatoDoBling {
  const c = registro(detalhe);
  return {
    razaoSocial: texto(c['nome']),
    nomeFantasia: texto(c['fantasia']),
    cnpj: texto(c['numeroDocumento']),
    inscricaoEstadual: texto(c['ie']),
    telefone: texto(c['telefone']) ?? texto(c['celular']),
    email: texto(c['email']),
    endereco: enderecoDoBling(registro(registro(c['endereco'])['geral'])),
  };
}

export interface ConfigDoBling {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export class ClienteBling {
  constructor(
    private readonly cfg: ConfigDoBling,
    private readonly http: typeof fetch,
    private readonly limitador: LimitadorDoBling,
  ) {}

  urlDeAutorizacao(state: string): string {
    const u = new URL(URL_AUTORIZAR);
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('client_id', this.cfg.clientId);
    u.searchParams.set('state', state);
    return u.toString();
  }

  private async pedir(caminho: string, init: RequestInit): Promise<Response> {
    await this.limitador.esperar();
    try {
      return await this.http(`${URL_BASE}${caminho}`, {
        ...init,
        signal: AbortSignal.timeout(PRAZO_MS),
      });
    } catch {
      // The reason (a network error text) is not kept: it could carry an address or a header.
      throw new ErroDoBling('fora_do_ar');
    }
  }

  private async pedirToken(corpo: Record<string, string>): Promise<TokensDoBling> {
    const basic = Buffer.from(`${this.cfg.clientId}:${this.cfg.clientSecret}`).toString('base64');
    const r = await this.pedir('/oauth/token', {
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'enable-jwt': '1',
      },
      body: new URLSearchParams(corpo).toString(),
    });
    if (r.status === 400 || r.status === 401) throw new ErroDoBling('recusado');
    if (!r.ok) throw new ErroDoBling('fora_do_ar');
    const d = registro(await r.json().catch(() => null));
    const access = texto(d['access_token']);
    const refresh = texto(d['refresh_token']);
    const segundos = typeof d['expires_in'] === 'number' ? d['expires_in'] : Number.NaN;
    if (!access || !refresh || !Number.isFinite(segundos) || segundos <= 0) {
      throw new ErroDoBling('fora_do_ar');
    }
    return { access, refresh, expiraEm: new Date(Date.now() + segundos * 1000) };
  }

  /** The code of the authorization (valid for 30 seconds) for the tokens. */
  trocarCodigo(code: string): Promise<TokensDoBling> {
    return this.pedirToken({ grant_type: 'authorization_code', code });
  }

  /** Bling rotates the refresh token: the answer carries the NEW one, and the old one stops working. */
  renovar(refresh: string): Promise<TokensDoBling> {
    return this.pedirToken({ grant_type: 'refresh_token', refresh_token: refresh });
  }

  private async lerJson(caminho: string, acesso: string): Promise<unknown> {
    const r = await this.pedir(caminho, {
      method: 'GET',
      headers: { authorization: `Bearer ${acesso}`, accept: 'application/json', 'enable-jwt': '1' },
    });
    if (r.status === 401 || r.status === 403) throw new ErroDoBling('nao_autorizado');
    if (!r.ok) throw new ErroDoBling('fora_do_ar');
    return r.json().catch(() => {
      throw new ErroDoBling('fora_do_ar');
    });
  }

  /** The Bling contact with this CNPJ (digits only), or null when there is none. Two GETs: the search and the detail. */
  async contatoPorCnpj(cnpj: string, acesso: string): Promise<ContatoDoBling | null> {
    const busca = registro(
      await this.lerJson(`/contatos?numeroDocumento=${encodeURIComponent(cnpj)}`, acesso),
    );
    const lista = Array.isArray(busca['data']) ? busca['data'] : [];
    const id = texto(registro(lista[0])['id']);
    if (!id) return null;
    const detalhe = registro(await this.lerJson(`/contatos/${encodeURIComponent(id)}`, acesso));
    return contatoDoBling(detalhe['data']);
  }
}
