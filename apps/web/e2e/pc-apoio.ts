// The fake agent of the specs of the portal of a computer: a plain HTTP client, like the Go one.
import { expect, type APIRequestContext, type Page } from '@playwright/test';

const IMPRESSAO = 'c'.repeat(64);

/** The agent of the machine: enrolls with a code the team made, and asks for the link of the portal. */
export async function agenteDoPc(page: Page, request: APIRequestContext, maquinaId: string) {
  const origem = new URL(page.url()).origin;
  const gerar = await page.request.post(`/api/maquinas/${maquinaId}/agente/codigo`, {
    data: {},
    headers: { origin: origem },
  });
  expect(gerar.status()).toBe(201);
  const { codigo } = (await gerar.json()) as { codigo: string };
  const registro = await request.post('/api/agente/registrar', {
    data: { codigo, impressao: IMPRESSAO, versao: '0.14.0' },
  });
  expect(registro.status()).toBe(201);
  const { token } = (await registro.json()) as { token: string };
  const headers = { authorization: `Bearer ${token}`, 'x-agente-impressao': IMPRESSAO };
  return {
    /** The raw answer of the server (to see a 409 when the team switched the access off). */
    async pedirLink(): Promise<{ status: number; mensagem: string | null }> {
      const r = await request.post('/api/agente/link-pc', { headers, data: {} });
      const corpo = (await r.json().catch(() => null)) as { mensagem?: string } | null;
      return { status: r.status(), mensagem: corpo?.mensagem ?? null };
    },
    async link(): Promise<string> {
      const r = await request.post('/api/agente/link-pc', { headers, data: {} });
      expect(r.status()).toBe(200);
      const { url } = (await r.json()) as { url: string };
      const u = new URL(url);
      return `${u.pathname}${u.hash}`;
    },
  };
}
