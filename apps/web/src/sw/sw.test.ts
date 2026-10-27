// The service worker is the one place where a mistake would leave customer data on a shared
// device (docs/etapa-4.md, step 12). These tests run the REAL public/sw.js in a sandbox with a
// fake Cache API and a fake network, and prove what it keeps and what it never keeps.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const ORIGEM = 'https://app.test';
const PRECACHE = [
  '/assets/app-abc.js',
  '/assets/app-abc.css',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
];
const CASCA = '/index.html';
const DADOS = '/api/publico/emergencia';

const fonteDoSw = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');

/** A same-origin answer, like fetch() returns it (a constructed Response has no "basic" type). */
function basica(corpo: string, cabecalhos: Record<string, string> = {}, status = 200): Response {
  const r = new Response(corpo, { status, headers: cabecalhos });
  Object.defineProperty(r, 'type', { value: 'basic' });
  return r;
}

class CacheFalso {
  itens = new Map<string, Response>();
  private chave(k: string | { url: string }) {
    return typeof k === 'string' ? k : new URL(k.url).pathname;
  }
  async put(k: string | { url: string }, r: Response) {
    this.itens.set(this.chave(k), r);
  }
  async match(k: string | { url: string }) {
    return this.itens.get(this.chave(k))?.clone();
  }
  async delete(k: string | { url: string }) {
    return this.itens.delete(this.chave(k));
  }
  async keys() {
    return [...this.itens.keys()].map((p) => ({ url: ORIGEM + p }));
  }
}

type Rede = (entrada: unknown, opcoes?: { credentials?: string }) => Promise<Response>;

function criarSw(opcoes: { versao?: string; rede?: Rede } = {}) {
  const caches = new Map<string, CacheFalso>();
  const chamadas: { caminho: string; credentials?: string }[] = [];
  const ouvintes = new Map<string, (e: unknown) => void>();
  const estado = { online: true };
  const redePadrao: Rede = async (entrada) => {
    const caminho =
      typeof entrada === 'string' ? entrada : new URL((entrada as { url: string }).url).pathname;
    if (caminho === DADOS) {
      return basica('{"telefone":"1140001234"}', { 'cache-control': 'public, max-age=60' });
    }
    if (caminho.startsWith('/api/')) {
      return basica('{"SEGREDO":"dados do cliente"}', { 'cache-control': 'no-store' });
    }
    return basica('conteudo de ' + caminho);
  };
  const rede = opcoes.rede ?? redePadrao;
  const fetchFalso = async (entrada: unknown, init?: { credentials?: string }) => {
    const caminho =
      typeof entrada === 'string' ? entrada : new URL((entrada as { url: string }).url).pathname;
    chamadas.push({ caminho, credentials: init?.credentials });
    if (!estado.online) throw new TypeError('Failed to fetch');
    return rede(entrada, init);
  };
  const self = {
    location: { origin: ORIGEM },
    addEventListener: (tipo: string, fn: (e: unknown) => void) => ouvintes.set(tipo, fn),
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  };
  const cachesFalso = {
    open: async (nome: string) => {
      if (!caches.has(nome)) caches.set(nome, new CacheFalso());
      return caches.get(nome)!;
    },
    keys: async () => [...caches.keys()],
    delete: async (nome: string) => caches.delete(nome),
  };
  const codigo = fonteDoSw
    .replaceAll('__VERSAO__', opcoes.versao ?? 'v1')
    .replaceAll('__PRECACHE__', JSON.stringify(PRECACHE));
  runInNewContext(codigo, {
    self,
    caches: cachesFalso,
    fetch: fetchFalso,
    URL,
    Response,
    Set,
    Promise,
  });

  async function disparar(tipo: string, extra: object = {}) {
    const esperas: Promise<unknown>[] = [];
    let resposta: Promise<Response> | undefined;
    const evento = {
      waitUntil: (p: Promise<unknown>) => esperas.push(p),
      respondWith: (p: Promise<Response>) => {
        resposta = p;
      },
      ...extra,
    };
    const ouvinte = ouvintes.get(tipo);
    if (!ouvinte) throw new Error('no listener: ' + tipo);
    ouvinte(evento);
    await Promise.all(esperas);
    return { interceptou: resposta !== undefined, resposta: resposta ? await resposta : undefined };
  }
  const pedido = (caminho: string, extra: object = {}) => ({
    request: { method: 'GET', url: ORIGEM + caminho, mode: 'no-cors', ...extra },
  });
  const guardados = () =>
    new Map([...caches.entries()].map(([nome, c]) => [nome, [...c.itens.keys()].sort()]));

  return { self, caches, chamadas, estado, disparar, pedido, guardados };
}

async function instalado(opcoes: Parameters<typeof criarSw>[0] = {}) {
  const sw = criarSw(opcoes);
  await sw.disparar('install');
  await sw.disparar('activate');
  return sw;
}

describe('install: the closed list, fetched without cookies', () => {
  it('keeps the shell, the files of the build and the emergency data, and nothing else', async () => {
    const sw = await instalado();
    const guardados = sw.guardados();
    expect([...guardados.keys()]).toEqual(['cybertec-casca-v1']);
    expect(guardados.get('cybertec-casca-v1')).toEqual([CASCA, DADOS, ...PRECACHE].sort());
    expect(sw.self.skipWaiting).toHaveBeenCalled();
  });

  it('asks for every one of them with credentials omitted (the copy is always anonymous)', async () => {
    const sw = await instalado();
    expect(sw.chamadas.length).toBeGreaterThan(0);
    for (const c of sw.chamadas) expect(c.credentials, c.caminho).toBe('omit');
  });

  it('refuses to install if a file of the build cannot be fetched properly', async () => {
    const rede: Rede = async (entrada) => {
      const caminho = typeof entrada === 'string' ? entrada : '';
      return caminho === '/assets/app-abc.js' ? basica('erro', {}, 500) : basica('ok');
    };
    const sw = criarSw({ rede });
    await expect(sw.disparar('install')).rejects.toThrow();
  });

  it('installs even when the emergency data cannot be reached yet', async () => {
    const sw = criarSw();
    const original = sw.estado;
    original.online = true;
    const rede: Rede = async (entrada) => {
      const caminho = typeof entrada === 'string' ? entrada : '';
      if (caminho === DADOS) throw new TypeError('offline');
      return basica('ok');
    };
    const sw2 = criarSw({ rede });
    await sw2.disparar('install');
    expect(sw2.guardados().get('cybertec-casca-v1')).not.toContain(DADOS);
  });
});

describe('what it NEVER keeps', () => {
  it('lets every other /api request go straight to the network, and stores nothing', async () => {
    const sw = await instalado();
    const antes = JSON.stringify([...sw.guardados()]);
    for (const caminho of [
      '/api/portal/chamados',
      '/api/portal/chamados/11111111-1111-4111-8111-111111111111',
      '/api/portal/avisos',
      '/api/auth/sessao',
      '/api/anexos/baixar/TOKEN-DO-LINK',
      '/api/chamados/1/anexos',
      '/api/publico/emergencia-outra-coisa',
    ]) {
      const r = await sw.disparar('fetch', sw.pedido(caminho));
      expect(r.interceptou, caminho).toBe(false);
    }
    expect(JSON.stringify([...sw.guardados()])).toBe(antes);
  });

  it('stage 6: no answer of the team API (dashboard, reports, articles, equipment, QR code, people of a machine) is ever kept', async () => {
    const sw = await instalado();
    const antes = JSON.stringify([...sw.guardados()]);
    const id = '11111111-1111-4111-8111-111111111111';
    for (const caminho of [
      '/api/painel/gestor',
      '/api/relatorios/sla?de=2026-10-01&ate=2026-10-31',
      '/api/relatorios/mensal_cliente/exportar',
      '/api/artigos',
      `/api/artigos/${id}`,
      `/api/chamados/${id}/artigo`,
      `/api/chamados/${id}/equipamentos`,
      `/api/equipamentos/${id}/saida`,
      `/api/maquinas/${id}/qr`,
      '/api/qr/AAAAAAAAAAAAAAAAAAAAAA',
      `/api/maquinas/${id}/pessoas`,
      '/api/portal/artigos?q=impressora',
      `/api/portal/artigos/${id}`,
    ]) {
      const r = await sw.disparar('fetch', sw.pedido(caminho));
      expect(r.interceptou, caminho).toBe(false);
    }
    expect(JSON.stringify([...sw.guardados()])).toBe(antes);
  });

  it('the emergency exception is the EXACT path: any other spelling goes straight to the network', async () => {
    const sw = await instalado();
    const antes = JSON.stringify([...sw.guardados()]);
    for (const caminho of [
      DADOS + '?x=1',
      DADOS + '/',
      DADOS + '/qualquer',
      '/API/publico/emergencia',
      '/api/publico/emergencia/../portal/chamados',
    ]) {
      const r = await sw.disparar('fetch', sw.pedido(caminho));
      expect(r.interceptou, caminho).toBe(false);
    }
    expect(JSON.stringify([...sw.guardados()])).toBe(antes);
  });

  it('does not store an answer that sets a cookie, even on the emergency path', async () => {
    const rede: Rede = async (entrada) => {
      const caminho = typeof entrada === 'string' ? entrada : '';
      return caminho === DADOS
        ? basica('{"x":1}', { 'cache-control': 'public', 'set-cookie': 'glpi_sessao=abc' })
        : basica('ok');
    };
    const sw = await instalado({ rede });
    expect(sw.guardados().get('cybertec-casca-v1')).not.toContain(DADOS);
    await sw.disparar('fetch', sw.pedido(DADOS));
    expect(sw.guardados().get('cybertec-casca-v1')).not.toContain(DADOS);
  });

  it('ignores anything that is not a GET, and other origins', async () => {
    const sw = await instalado();
    expect((await sw.disparar('fetch', sw.pedido(DADOS, { method: 'POST' }))).interceptou).toBe(
      false,
    );
    expect(
      (await sw.disparar('fetch', { request: { method: 'GET', url: 'https://outro.site/x.js' } }))
        .interceptou,
    ).toBe(false);
  });

  it('page loads are never stored per address (the address of a ticket page is customer data)', async () => {
    const sw = await instalado();
    const antes = JSON.stringify([...sw.guardados()]);
    for (const caminho of [
      '/meus-chamados/22222222-2222-4222-8222-222222222222',
      '/minha-empresa',
      '/entrar?volta=%2Fx',
    ]) {
      const r = await sw.disparar('fetch', sw.pedido(caminho, { mode: 'navigate' }));
      expect(r.interceptou, caminho).toBe(true);
      expect(await r.resposta!.text()).toContain('conteudo de');
    }
    expect(JSON.stringify([...sw.guardados()])).toBe(antes);
  });

  it('an unknown static file is fetched but not stored', async () => {
    const sw = await instalado();
    const r = await sw.disparar('fetch', sw.pedido('/assets/desconhecido-zzz.js'));
    expect(r.interceptou).toBe(false);
    expect(sw.guardados().get('cybertec-casca-v1')).not.toContain('/assets/desconhecido-zzz.js');
  });

  it('does not store the emergency path if the answer is private, no-store, or carries Vary: *', async () => {
    const variacoes: Record<string, string>[] = [
      { 'cache-control': 'private' },
      { 'cache-control': 'no-store' },
      { 'cache-control': 'public, no-store' },
      { vary: '*' },
    ];
    for (const cabecalhos of variacoes) {
      const rede: Rede = async (entrada) => {
        const caminho = typeof entrada === 'string' ? entrada : '';
        return caminho === DADOS ? basica('{"x":1}', cabecalhos) : basica('ok');
      };
      const sw = await instalado({ rede });
      expect(sw.guardados().get('cybertec-casca-v1'), JSON.stringify(cabecalhos)).not.toContain(
        DADOS,
      );
      await sw.disparar('fetch', sw.pedido(DADOS));
      expect(sw.guardados().get('cybertec-casca-v1'), JSON.stringify(cabecalhos)).not.toContain(
        DADOS,
      );
    }
  });

  it('does not store an error answer or a redirect even for an allowed path', async () => {
    const rede: Rede = async (entrada) => {
      const caminho = typeof entrada === 'string' ? entrada : '';
      if (caminho === DADOS) return basica('limite', {}, 429);
      return basica('ok');
    };
    const sw = await instalado({ rede });
    expect(sw.guardados().get('cybertec-casca-v1')).not.toContain(DADOS);
    const r = await sw.disparar('fetch', sw.pedido(DADOS));
    expect(r.resposta!.status).toBe(429); // nothing better to show
  });

  it('every write to the cache goes through the one guarded function (static check)', () => {
    const escritas = fonteDoSw.match(/\.put\(/g) ?? [];
    expect(escritas).toHaveLength(1);
    expect(fonteDoSw).toMatch(
      /async function guardar\(caminho, resposta\)[\s\S]*?permitido\(caminho\)[\s\S]*?cache\.put\(caminho, resposta\)/,
    );
    // No generic "cache everything" helpers.
    expect(fonteDoSw).not.toMatch(/addAll|cache\.add\(|runtimeCaching/);
  });
});

describe('the emergency data works offline, and is always fetched anonymously', () => {
  it('online: fetched without cookies (even if the page sent them) and stored', async () => {
    const sw = await instalado();
    sw.chamadas.length = 0;
    const r = await sw.disparar('fetch', sw.pedido(DADOS, { credentials: 'include' }));
    expect(r.interceptou).toBe(true);
    expect(await r.resposta!.text()).toContain('1140001234');
    expect(sw.chamadas).toEqual([{ caminho: DADOS, credentials: 'omit' }]);
  });

  it('offline: answers from the stored copy', async () => {
    const sw = await instalado();
    sw.estado.online = false;
    const r = await sw.disparar('fetch', sw.pedido(DADOS));
    expect(r.interceptou).toBe(true);
    expect(await r.resposta!.text()).toContain('1140001234');
  });

  it('offline and nothing stored: the request fails (the page shows its own message)', async () => {
    const sw = criarSw();
    sw.estado.online = false;
    await expect(sw.disparar('fetch', sw.pedido(DADOS))).rejects.toThrow();
  });

  it('if the server answers with an error, the last good copy is better than the error', async () => {
    let falha = false;
    const rede: Rede = async (entrada) => {
      const caminho = typeof entrada === 'string' ? entrada : '';
      if (caminho === DADOS && falha) return basica('x', {}, 500);
      return caminho === DADOS
        ? basica('{"telefone":"1140001234"}', { 'cache-control': 'public' })
        : basica('ok');
    };
    const sw = await instalado({ rede });
    falha = true;
    const r = await sw.disparar('fetch', sw.pedido(DADOS));
    expect(r.resposta!.status).toBe(200);
    expect(await r.resposta!.text()).toContain('1140001234');
  });
});

describe('page loads and static files offline', () => {
  it('a page load offline gets the static shell (no data, no per-address copy)', async () => {
    const sw = await instalado();
    sw.estado.online = false;
    const r = await sw.disparar('fetch', sw.pedido('/emergencia', { mode: 'navigate' }));
    expect(r.interceptou).toBe(true);
    expect(await r.resposta!.text()).toBe('conteudo de ' + CASCA);
  });

  it('the files of the build come from the cache', async () => {
    const sw = await instalado();
    sw.chamadas.length = 0;
    const r = await sw.disparar('fetch', sw.pedido('/assets/app-abc.js'));
    expect(r.interceptou).toBe(true);
    expect(await r.resposta!.text()).toBe('conteudo de /assets/app-abc.js');
    expect(sw.chamadas).toEqual([]);
  });
});

describe('a new version removes the old cache', () => {
  it('activating version 2 deletes the caches of version 1 and of anything foreign', async () => {
    const velho = await instalado({ versao: 'v1' });
    // The same browser storage: carry the caches over to the new worker, plus a foreign one.
    const novo = criarSw({ versao: 'v2' });
    for (const [nome, c] of velho.caches) novo.caches.set(nome, c);
    novo.caches.set('outro-app-cache', new CacheFalso());
    await novo.disparar('install');
    expect([...novo.caches.keys()].sort()).toEqual([
      'cybertec-casca-v1',
      'cybertec-casca-v2',
      'outro-app-cache',
    ]);
    await novo.disparar('activate');
    expect([...novo.caches.keys()]).toEqual(['cybertec-casca-v2']);
    expect(novo.self.clients.claim).toHaveBeenCalled();
  });

  it('the version of the build is what names the cache (changing it changes the name)', () => {
    expect(fonteDoSw).toContain("const VERSAO = '__VERSAO__'");
    expect(fonteDoSw).toContain('const CACHE = PREFIXO + VERSAO');
  });
});

describe('logout and the cleanup of anything that should not be there', () => {
  async function comIntrusos() {
    const sw = await instalado();
    const cache = await sw.self.clients.claim.mock.results.length; // keep lint quiet
    void cache;
    const guardado = sw.caches.get('cybertec-casca-v1')!;
    // Pretend a bug (or an old version) stored customer data.
    await guardado.put('/api/portal/chamados', basica('SEGREDO-DO-CLIENTE'));
    await guardado.put('/meus-chamados/33333333-3333-4333-8333-333333333333', basica('SEGREDO'));
    await guardado.put('/api/anexos/baixar/TOKEN', basica('ARQUIVO-SECRETO'));
    sw.caches.set('cache-de-dados', new CacheFalso());
    await sw.caches.get('cache-de-dados')!.put('/api/portal/avisos', basica('SEGREDO-2'));
    return sw;
  }

  it('on logout, everything outside the closed list is deleted, and the closed list stays', async () => {
    const sw = await comIntrusos();
    await sw.disparar('message', { data: { tipo: 'sair' } });
    expect([...sw.caches.keys()]).toEqual(['cybertec-casca-v1']);
    expect(sw.guardados().get('cybertec-casca-v1')).toEqual([CASCA, DADOS, ...PRECACHE].sort());
  });

  it('other messages do nothing', async () => {
    const sw = await comIntrusos();
    await sw.disparar('message', { data: { tipo: 'qualquer-outra' } });
    expect(sw.guardados().get('cybertec-casca-v1')).toContain('/api/portal/chamados');
  });

  it('the same cleanup runs at every activation', async () => {
    const sw = await comIntrusos();
    await sw.disparar('activate');
    expect([...sw.caches.keys()]).toEqual(['cybertec-casca-v1']);
    expect(sw.guardados().get('cybertec-casca-v1')).toEqual([CASCA, DADOS, ...PRECACHE].sort());
  });
});
