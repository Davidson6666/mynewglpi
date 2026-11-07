// A fake Bling (David, 2026-11-07), only for the tests: it answers like the v3 API as documented (OAuth with the client in the Basic
// header, a refresh token that rotates, contacts by CNPJ) and records every call, so a test can prove what was sent and that nothing was
// ever written to the account.
export interface ChamadaBling {
  url: string;
  metodo: string;
  cabecalhos: Record<string, string>;
  corpo: string;
}

export const BLING_ID = 'cliente-de-teste';
export const BLING_SEGREDO = 'segredo-de-teste';
export const BLING_CODIGO_BOM = 'codigo-bom';
export const CNPJ_NO_BLING = '41732750000135';

export interface OpcoesBlingFalso {
  /** The renewal is refused (the refresh token expired or was revoked). */
  recusarRenovacao?: boolean;
  /** The contact has this IE and e-mail (as Bling returns them). */
  contato?: Record<string, unknown>;
}

export function criarBlingFalso(opcoes: OpcoesBlingFalso = {}) {
  const chamadas: ChamadaBling[] = [];
  let n = 0;
  let acessoAtual = '';
  let renovacaoAtual = '';
  const basicEsperado = `Basic ${Buffer.from(`${BLING_ID}:${BLING_SEGREDO}`).toString('base64')}`;

  const json = (status: number, corpo: unknown) =>
    new Response(JSON.stringify(corpo), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const emitir = () => {
    n += 1;
    acessoAtual = `acesso-${n}`;
    renovacaoAtual = `renovacao-${n}`;
    return json(200, {
      access_token: acessoAtual,
      refresh_token: renovacaoAtual,
      expires_in: 21_600,
      token_type: 'Bearer',
      scope: 'contatos',
    });
  };

  const contato = {
    id: 123,
    nome: 'AMOR SAÚDE DE CAMPO MOURÃO LTDA',
    fantasia: 'AMOR SAÚDE',
    numeroDocumento: CNPJ_NO_BLING,
    ie: 'ISENTO',
    email: 'financeiro@exemplo.test',
    telefone: '(44) 3023-0236',
    celular: '',
    endereco: {
      geral: {
        endereco: 'Avenida Goioerê',
        numero: '100',
        complemento: 'Sala 2',
        bairro: 'Centro',
        cep: '87301-000',
        municipio: 'Campo Mourão',
        uf: 'PR',
      },
    },
    ...opcoes.contato,
  };

  const fetchFalso = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof entrada === 'string' || entrada instanceof URL ? entrada : entrada.url,
    );
    const cabecalhos: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      cabecalhos[k.toLowerCase()] = v;
    });
    const corpo = typeof init?.body === 'string' ? init.body : String(init?.body ?? '');
    chamadas.push({ url: url.toString(), metodo: init?.method ?? 'GET', cabecalhos, corpo });

    if (url.pathname === '/Api/v3/oauth/token' && init?.method === 'POST') {
      if (cabecalhos['authorization'] !== basicEsperado)
        return json(401, { error: 'invalid_client' });
      const p = new URLSearchParams(corpo);
      if (p.get('grant_type') === 'authorization_code') {
        return p.get('code') === BLING_CODIGO_BOM
          ? emitir()
          : json(400, { error: 'invalid_grant' });
      }
      if (p.get('grant_type') === 'refresh_token') {
        if (opcoes.recusarRenovacao || p.get('refresh_token') !== renovacaoAtual) {
          return json(400, { error: 'invalid_grant' });
        }
        return emitir();
      }
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (url.pathname.startsWith('/Api/v3/contatos')) {
      if (cabecalhos['authorization'] !== `Bearer ${acessoAtual}` || acessoAtual === '') {
        return json(401, { error: { type: 'invalid_token' } });
      }
      if (url.pathname === '/Api/v3/contatos') {
        const doc = url.searchParams.get('numeroDocumento');
        return json(200, {
          data:
            doc === CNPJ_NO_BLING
              ? [{ id: contato.id, nome: contato.nome, numeroDocumento: contato.numeroDocumento }]
              : [],
        });
      }
      if (url.pathname === `/Api/v3/contatos/${contato.id}`) return json(200, { data: contato });
    }
    return json(404, { error: 'nao_encontrado' });
  }) as typeof fetch;

  return {
    fetch: fetchFalso,
    chamadas,
    /** The access token the fake accepts now. */
    acesso: () => acessoAtual,
    /** Revokes the access token on the Bling side (it stops working before its time). */
    revogarAcesso: () => {
      acessoAtual = '';
    },
    /** Calls that are not a GET to the contacts or the token endpoint: there must be none. */
    escritas: () => chamadas.filter((c) => c.metodo !== 'GET' && !c.url.includes('/oauth/token')),
  };
}
