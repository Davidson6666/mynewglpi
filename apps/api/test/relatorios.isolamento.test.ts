// MANDATORY isolation tests for the reports (stage 6): a report covers only the customers the person may see, and the audit of an export
// can hold nothing but the kind, the period and the format (the database itself refuses anything else).
import type { RelatorioGerado } from '@glpi/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { criarAppTeste, get, usuarioLogado, type AppTeste } from './helpers/app.js';
import {
  criarChamado,
  criarCliente,
  encerrarConexoes,
  erroDoBanco,
  limparBanco,
  owner,
} from './helpers/db.js';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste();
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

const periodo = () => {
  const d = new Date(Date.now() - 3 * 3_600_000);
  return `de=${new Date(d.getTime() - 86_400_000).toISOString().slice(0, 10)}&ate=${d.toISOString().slice(0, 10)}`;
};

let a: Awaited<ReturnType<typeof criarCliente>>;
let b: Awaited<ReturnType<typeof criarCliente>>;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  await criarChamado(a, { titulo: 'Chamado do A' });
  await criarChamado(b, { titulo: 'SEGREDO-DO-B' });
});

describe('o que um relatório cobre', () => {
  it('um técnico com a tela liberada vê só a própria carteira em todos os relatórios gerais', async () => {
    const tec = await usuarioLogado(t.app, {
      perfis: ['tecnico'],
      carteira: [a.id],
      individuais: [{ permissao: 'ver_relatorios', concedida: true }],
    });
    for (const tipo of ['sla', 'reaberturas', 'tecnicos']) {
      const r = await get(t.app, `/api/relatorios/${tipo}?${periodo()}`, tec.cookies);
      expect(r.statusCode, tipo).toBe(200);
      expect(r.body, tipo).not.toMatch(/Advocacia B|SEGREDO-DO-B/);
    }
    const sla = (
      await get(t.app, `/api/relatorios/sla?${periodo()}`, tec.cookies)
    ).json<RelatorioGerado>();
    expect(sla.secoes.find((s) => s.titulo === 'Por cliente')!.linhas.map((l) => l.grupo)).toEqual([
      'Hospital A',
    ]);
    // The mensal report of the other customer is "not found", with the same answer as a customer that does not exist.
    const fora = await get(
      t.app,
      `/api/relatorios/mensal_cliente?${periodo()}&clienteId=${b.id}`,
      tec.cookies,
    );
    const inexistente = await get(
      t.app,
      `/api/relatorios/mensal_cliente?${periodo()}&clienteId=00000000-0000-4000-8000-000000000000`,
      tec.cookies,
    );
    expect(fora.statusCode).toBe(404);
    expect(inexistente.statusCode).toBe(404);
    expect(fora.body).toBe(inexistente.body);
  });
});

describe('o que a auditoria de uma exportação aceita', () => {
  const inserir = (detalhes: object) =>
    owner.pool.query(
      `insert into auditoria (acao, detalhes) values ('relatorio_exportado', $1::jsonb)`,
      [JSON.stringify(detalhes)],
    );

  it('só tipo, período e formato nas formas certas: o banco recusa valor, campo a mais ou forma errada', async () => {
    await inserir({
      relatorio: { tipo: 'sla', de: '2026-10-01', ate: '2026-10-31', formato: 'csv' },
    });
    await inserir({
      relatorio: { tipo: 'sla', de: '2026-10-01', ate: '2026-10-31', formato: 'pdf' },
    });
    const ruins: object[] = [
      { relatorio: { tipo: 'sla', de: '2026-10-01', ate: '2026-10-31', formato: 'csv', total: 5 } },
      {
        relatorio: {
          tipo: 'sla',
          de: '2026-10-01',
          ate: '2026-10-31',
          formato: 'csv',
          cliente: 'Hospital A',
        },
      },
      { relatorio: { tipo: 'sla', de: '2026-10-01', ate: '2026-10-31' } },
      { relatorio: { tipo: 'inventado', de: '2026-10-01', ate: '2026-10-31', formato: 'csv' } },
      { relatorio: { tipo: 'sla', de: 'ontem', ate: '2026-10-31', formato: 'csv' } },
      { relatorio: { tipo: 'sla', de: '2026-10-01', ate: '2026-10-31', formato: 'docx' } },
      { relatorio: 'sla' },
      { valores: [1, 2, 3] },
    ];
    for (const d of ruins) {
      expect(await erroDoBanco(inserir(d)), JSON.stringify(d)).toMatch(/auditoria_detalhes_chaves/);
    }
  });
});
