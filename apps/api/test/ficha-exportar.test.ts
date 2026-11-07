// Exporting the customer sheet to a spreadsheet and to a PDF, and importing the spreadsheet back as a PROPOSAL (David, 2026-11-07): the
// import never saves; the screen shows the proposal and the person saves it through the normal save.
import type { FichaCliente } from '@glpi/shared';
import { unzipSync } from 'fflate';
import readXlsxFile from 'read-excel-file/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { montarXlsx } from '../src/ficha/xlsx.js';
import { fichaParaPdf } from '../src/ficha/pdf.js';
import {
  criarAppTeste,
  enviarArquivo,
  get,
  ORIGEM,
  usuarioLogado,
  type AppTeste,
  type Cookies,
} from './helpers/app.js';
import { criarCliente, encerrarConexoes, limparBanco, owner } from './helpers/db.js';

const CHAVE = Buffer.alloc(32, 9).toString('base64url');
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

let t: AppTeste;
beforeAll(async () => {
  t = await criarAppTeste({
    config: { LIMITE_PUBLICO_POR_MIN: 5000, SEGREDOS_CHAVE: CHAVE },
  });
});
afterAll(async () => {
  await t.app.close();
  await encerrarConexoes();
});

describe('a planilha escrita à mão (sem biblioteca nova)', () => {
  const folhas = [
    {
      nome: 'Dados gerais',
      linhas: [
        ['Campo', 'Valor'],
        ['Razão social', 'Amor Saúde & Cia <LTDA> "x"'],
        ['Fórmula?', '=HYPERLINK("http://exemplo.test","clique")'],
        ['Linhas', 'primeira\nsegunda'],
        ['Controle', 'a\u0000b\u0007c'],
        ['Nada', null],
      ],
    },
    { nome: 'Contatos', linhas: [['Função'], ['Dono']] },
  ];

  it('abre na biblioteca de leitura com os mesmos textos, e o texto de fórmula continua texto', async () => {
    const bytes = montarXlsx(folhas);
    expect(bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    const lidas = await readXlsxFile(bytes);
    expect(lidas.map((f) => f.sheet)).toEqual(['Dados gerais', 'Contatos']);
    const dados = lidas[0]!.data;
    expect(dados[1]).toEqual(['Razão social', 'Amor Saúde & Cia <LTDA> "x"']);
    expect(dados[2]).toEqual(['Fórmula?', '=HYPERLINK("http://exemplo.test","clique")']);
    expect(dados[3]?.[1]).toBe('primeira\nsegunda');
    expect(dados[4]?.[1]).toBe('abc'); // control characters XML does not allow are dropped
  });

  it('nenhuma célula é fórmula no arquivo (só texto)', () => {
    const arquivos = unzipSync(new Uint8Array(montarXlsx(folhas)));
    const folha = Buffer.from(arquivos['xl/worksheets/sheet1.xml']!).toString('utf8');
    expect(folha).not.toMatch(/<f[ >]/);
    expect(folha).toContain('t="inlineStr"');
  });

  it('o nome da folha é limpo (31 letras, sem caractere proibido)', async () => {
    const r = await readXlsxFile(
      montarXlsx([{ nome: 'Ativos/de:rede?*[x]'.padEnd(40, 'z'), linhas: [['a']] }]),
    );
    const nome = r[0]!.sheet;
    expect(nome.length).toBeLessThanOrEqual(31);
    expect(nome).not.toMatch(/[\\/?*[\]:]/);
  });
});

type Proposta = {
  ficha: {
    geral: Record<string, unknown>;
    contatos: { id: string; extras: unknown[] }[];
    ativos: { id: string; nome: string; senha?: string; extras: unknown[] }[];
    extras: { secreto: boolean }[];
  };
  avisos: string[];
};

type Cliente = Awaited<ReturnType<typeof criarCliente>>;
let a: Cliente;
let b: Cliente;
let gestor: Cookies;
let tecnicoA: Cookies;
let tecnicoB: Cookies;
let portal: Cookies;
let gestorId: string;

const DOC = {
  geral: {
    inscricaoEstadual: 'ISENTO',
    telefonePrincipal: '(44) 3023-0236',
    horarioFuncionamento: '07h às 18h',
    dataCadastro: '2026-10-13',
    tecnicoResponsavel: 'Cristiano',
  },
  contatos: [
    { funcao: 'Responsável financeiro', nome: 'Fernanda', telefone: '44 98837-9569' },
    { funcao: 'Contato principal', extras: [{ rotulo: 'Melhor horário', valor: 'de manhã' }] },
  ],
  ativos: [
    {
      tipo: 'roteador',
      nome: 'Roteador 1',
      ipAcesso: '192.168.0.1',
      usuario: 'admin',
      senha: 'segredo-1',
    },
    { tipo: 'roteador', nome: 'Roteador 2', senha: 'segredo-2' },
    { tipo: 'link_internet', nome: 'VIVO', extras: [{ rotulo: 'Plano', valor: '500 mega' }] },
  ],
  extras: [
    { rotulo: 'Senha do Wi-Fi', secreto: true, valor: 'wifi-1234' },
    { rotulo: 'Tel. suporte', valor: '10315' },
  ],
};

const salvar = (cookies: Cookies, clienteId: string, doc: object) =>
  t.app.inject({
    method: 'PUT',
    url: `/api/clientes/${clienteId}/ficha`,
    payload: doc,
    cookies,
    headers: { origin: ORIGEM },
  });
const exportar = (cookies: Cookies, clienteId: string, consulta: string) =>
  t.app.inject({
    method: 'GET',
    url: `/api/clientes/${clienteId}/ficha/exportar?${consulta}`,
    cookies,
  });
const importar = (cookies: Cookies, clienteId: string, nome: string, conteudo: Buffer) =>
  enviarArquivo(t.app, `/api/clientes/${clienteId}/ficha/importar`, cookies, nome, conteudo);

async function folhasDe(corpo: Buffer) {
  const r = await readXlsxFile(corpo);
  return Object.fromEntries(
    r.map((f) => [f.sheet, f.data.map((l) => l.map((c) => (c == null ? '' : String(c))))]),
  );
}

let salva: FichaCliente;
beforeEach(async () => {
  await limparBanco();
  a = await criarCliente('Hospital A');
  b = await criarCliente('Advocacia B');
  const g = await usuarioLogado(t.app, { perfis: ['gestor'] });
  gestor = g.cookies;
  gestorId = g.usuario.id;
  tecnicoA = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [a.id] })).cookies;
  tecnicoB = (await usuarioLogado(t.app, { perfis: ['tecnico'], carteira: [b.id] })).cookies;
  portal = (
    await usuarioLogado(t.app, {
      perfis: ['cliente'],
      clientes: [a.id],
      unidades: [{ clienteId: a.id, unidadeId: a.unidadeId }],
    })
  ).cookies;
  const r = await salvar(gestor, a.id, DOC);
  expect(r.statusCode, r.body).toBe(200);
  salva = r.json<FichaCliente>();
});

describe('exportar para planilha', () => {
  it('sai com as quatro folhas e SEM senha por padrão', async () => {
    const r = await exportar(gestor, a.id, 'formato=xlsx');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe(XLSX);
    expect(r.headers['content-disposition']).toMatch(
      /attachment; filename="ficha-hospital-a\.xlsx"/,
    );
    expect(r.headers['cache-control']).toMatch(/no-store/);
    const f = await folhasDe(r.rawPayload);
    expect(Object.keys(f)).toEqual(['Dados gerais', 'Contatos', 'Ativos de rede', 'Campos extras']);
    expect(f['Dados gerais']?.flat()).toEqual(
      expect.arrayContaining(['Hospital A', 'ISENTO', 'Cristiano', '13/10/2026']),
    );
    expect(f['Contatos']?.[1]).toEqual([
      salva.contatos[0]!.id,
      'Responsável financeiro',
      'Fernanda',
      '',
      '44 98837-9569',
    ]);
    expect(f['Ativos de rede']?.[0]).not.toContain('Senha');
    expect(f['Ativos de rede']?.[1]).toContain('Roteador 1');
    expect(r.body).not.toContain('segredo');
    expect(JSON.stringify(f)).not.toMatch(/segredo|wifi-1234/);
    // A secret field appears with its name and the mark, never its value.
    const wifi = f['Campos extras']?.find((l) => l.includes('Senha do Wi-Fi'));
    expect(wifi).toBeDefined();
    expect(wifi).toContain('Sim');
  });

  it('com senhas=1 leva as senhas, só para quem pode vê-las, e fica na auditoria', async () => {
    const r = await exportar(gestor, a.id, 'formato=xlsx&senhas=1');
    expect(r.statusCode).toBe(200);
    const f = await folhasDe(r.rawPayload);
    expect(f['Ativos de rede']?.[0]).toContain('Senha');
    expect(JSON.stringify(f)).toMatch(/segredo-1/);
    expect(JSON.stringify(f)).toMatch(/wifi-1234/);
    expect((await exportar(tecnicoA, a.id, 'formato=xlsx&senhas=1')).statusCode).toBe(403);
    const aud = await owner.pool.query<{ entidade: string; usuario_id: string; detalhes: unknown }>(
      `select entidade, usuario_id, detalhes from auditoria where acao = 'ficha_exportada' order by ocorrido_em`,
    );
    expect(aud.rows).toHaveLength(1);
    expect(aud.rows[0]).toMatchObject({
      entidade: 'ficha_xlsx',
      usuario_id: gestorId,
      detalhes: { campo: 'ficha_senha' },
    });
    expect(JSON.stringify(aud.rows)).not.toMatch(/segredo|wifi/);
  });

  it('o técnico exporta sem senhas; outra carteira e portal não exportam', async () => {
    expect((await exportar(tecnicoA, a.id, 'formato=xlsx')).statusCode).toBe(200);
    expect((await exportar(tecnicoB, a.id, 'formato=xlsx')).statusCode).toBe(404);
    expect((await exportar(portal, a.id, 'formato=xlsx')).statusCode).toBe(404);
    expect((await exportar({}, a.id, 'formato=xlsx')).statusCode).toBe(401);
    expect((await exportar(gestor, a.id, 'formato=docx')).statusCode).toBe(400);
  });
});

/** The text drawn on an uncompressed PDF page: pdfkit writes it as hex strings inside TJ arrays. */
function textoDoPdf(pdf: Buffer): string {
  return [...pdf.toString('latin1').matchAll(/<([0-9a-f]+)>/gi)]
    .map((m) => Buffer.from(m[1] ?? '', 'hex').toString('latin1'))
    .join('');
}

describe('exportar para PDF', () => {
  it('sai um PDF, sem senha por padrão', async () => {
    const r = await exportar(gestor, a.id, 'formato=pdf');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.headers['content-disposition']).toMatch(/filename="ficha-hospital-a\.pdf"/);
    expect(r.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await exportar(tecnicoA, a.id, 'formato=pdf&senhas=1')).statusCode).toBe(403);
  });

  it('o texto da ficha está lá e a senha só quando pedida', async () => {
    const aberto = await fichaParaPdf(salva, null, { comprimir: false });
    const texto = textoDoPdf(aberto);
    for (const trecho of ['Hospital A', 'Roteador 1', '192.168.0.1', 'Fernanda', 'Melhor hor']) {
      expect(texto).toContain(trecho);
    }
    expect(texto).not.toContain('segredo-1');
    const comSenhas = await fichaParaPdf(
      salva,
      { ativo: new Map([[salva.ativos[0]!.id, 'segredo-1']]), extra: new Map() },
      { comprimir: false },
    );
    expect(textoDoPdf(comSenhas)).toContain('segredo-1');
  });
});

describe('importar a planilha (só propõe, não grava)', () => {
  async function planilhaExportada(consulta = 'formato=xlsx&senhas=1') {
    return exportar(gestor, a.id, consulta).then((r) => r.rawPayload);
  }

  it('ida e volta: exportar e importar devolve a mesma ficha, com os mesmos ids', async () => {
    const r = await importar(gestor, a.id, 'ficha.xlsx', await planilhaExportada());
    expect(r.statusCode, r.body).toBe(200);
    const { ficha, avisos } = r.json<Proposta>();
    expect(avisos).toEqual([]);
    expect(ficha.geral).toMatchObject({
      inscricaoEstadual: 'ISENTO',
      dataCadastro: '2026-10-13',
      tecnicoResponsavel: 'Cristiano',
    });
    expect(ficha.contatos.map((c) => c.id)).toEqual(salva.contatos.map((c) => c.id));
    expect(ficha.contatos[1]?.extras).toMatchObject([
      { id: salva.contatos[1]!.extras[0]!.id, rotulo: 'Melhor horário', valor: 'de manhã' },
    ]);
    expect(ficha.ativos.map((x) => [x.id, x.nome, x.senha])).toEqual([
      [salva.ativos[0]!.id, 'Roteador 1', 'segredo-1'],
      [salva.ativos[1]!.id, 'Roteador 2', 'segredo-2'],
      [salva.ativos[2]!.id, 'VIVO', undefined],
    ]);
    expect(ficha.ativos[2]?.extras).toMatchObject([{ rotulo: 'Plano', valor: '500 mega' }]);
    expect(ficha.extras.find((e) => e.secreto)).toMatchObject({
      rotulo: 'Senha do Wi-Fi',
      valor: 'wifi-1234',
    });
    // Nothing was saved: the sheet is as it was.
    const igual = await get(t.app, `/api/clientes/${a.id}/ficha`, gestor);
    expect(igual.json<FichaCliente>().atualizadoEm).toBe(salva.atualizadoEm);
    // And the proposal is a valid document: saving it works and keeps the passwords.
    const gravou = await salvar(gestor, a.id, { ...ficha, atualizadoEm: salva.atualizadoEm });
    expect(gravou.statusCode, gravou.body).toBe(200);
    expect(gravou.json<FichaCliente>().ativos.map((x) => x.temSenha)).toEqual([true, true, false]);
  });

  it('exportada sem senhas, importar não apaga as senhas (a coluna não existe, a senha fica)', async () => {
    const r = await importar(gestor, a.id, 'ficha.xlsx', await planilhaExportada('formato=xlsx'));
    const { ficha } = r.json<{
      ficha: { ativos: { senha?: unknown }[]; extras: { secreto: boolean; valor?: unknown }[] };
    }>();
    expect(ficha.ativos.every((x) => x.senha === undefined)).toBe(true);
    expect(ficha.extras.find((e) => e.secreto)?.valor).toBeUndefined();
  });

  it('quem não vê senhas importa uma planilha com senhas: as senhas são ignoradas, com aviso', async () => {
    const r = await importar(tecnicoA, a.id, 'ficha.xlsx', await planilhaExportada());
    expect(r.statusCode, r.body).toBe(200);
    const { ficha, avisos } = r.json<{
      ficha: { ativos: { senha?: unknown }[] };
      avisos: string[];
    }>();
    expect(ficha.ativos.every((x) => x.senha === undefined)).toBe(true);
    expect(avisos.join(' ')).toMatch(/senhas/i);
    expect(JSON.stringify(r.json())).not.toMatch(/segredo|wifi-1234/);
  });

  it('uma folha que falta deixa aquela parte como está, com aviso', async () => {
    const folhas = await folhasDe(await planilhaExportada());
    delete folhas['Contatos'];
    const bytes = montarXlsx(Object.entries(folhas).map(([nome, linhas]) => ({ nome, linhas })));
    const r = await importar(gestor, a.id, 'ficha.xlsx', bytes);
    expect(r.statusCode, r.body).toBe(200);
    const { ficha, avisos } = r.json<{ ficha: { contatos: { id: string }[] }; avisos: string[] }>();
    expect(ficha.contatos.map((c) => c.id)).toEqual(salva.contatos.map((c) => c.id));
    expect(avisos.join(' ')).toMatch(/Contatos/);
  });

  it('linhas novas viram itens novos, um código desconhecido vira item novo, e um texto de fórmula fica texto', async () => {
    const folhas = await folhasDe(await planilhaExportada());
    folhas['Ativos de rede']!.push(['', 'Switch', 'Switch do rack', 'HP', '', '', '', '']);
    folhas['Ativos de rede']!.push([crypto.randomUUID(), 'Roteador', '=1+1', '', '', '', '', '']);
    const bytes = montarXlsx(Object.entries(folhas).map(([nome, linhas]) => ({ nome, linhas })));
    const r = await importar(gestor, a.id, 'ficha.xlsx', bytes);
    expect(r.statusCode, r.body).toBe(200);
    const { ficha } = r.json<{
      ficha: { ativos: { id?: string; tipo: string; nome: string }[] };
    }>();
    expect(ficha.ativos).toHaveLength(5);
    expect(ficha.ativos[3]).toMatchObject({ tipo: 'switch', nome: 'Switch do rack' });
    expect(ficha.ativos[3]?.id).toBeUndefined();
    expect(ficha.ativos[4]).toMatchObject({ tipo: 'roteador', nome: '=1+1' });
    expect(ficha.ativos[4]?.id).toBeUndefined();
  });

  it('dado inválido volta com a linha e a folha, e nada é gravado', async () => {
    const folhas = await folhasDe(await planilhaExportada());
    folhas['Ativos de rede']![2]![1] = 'Geladeira';
    folhas['Dados gerais']!.push(['Data do cadastro', '31/02/2026']);
    const bytes = montarXlsx(Object.entries(folhas).map(([nome, linhas]) => ({ nome, linhas })));
    const r = await importar(gestor, a.id, 'ficha.xlsx', bytes);
    expect(r.statusCode).toBe(400);
    expect(r.json<{ mensagem: string }>().mensagem).toMatch(/Ativos de rede.*linha 3/);
  });

  it('o que não é planilha do Excel, ou não parece uma ficha, é recusado', async () => {
    expect((await importar(gestor, a.id, 'ficha.csv', Buffer.from('a;b\n1;2'))).statusCode).toBe(
      415,
    );
    expect(
      (await importar(gestor, a.id, 'ficha.xlsx', Buffer.from('isto não é um zip'))).statusCode,
    ).toBe(415);
    const outra = montarXlsx([{ nome: 'Planilha1', linhas: [['x'], ['y']] }]);
    const r = await importar(gestor, a.id, 'ficha.xlsx', outra);
    expect(r.statusCode).toBe(400);
    expect(r.json<{ mensagem: string }>().mensagem).toMatch(/ficha/i);
  });

  it('só quem pode editar importa: técnico de outra carteira 404, sem login 401', async () => {
    const bytes = await planilhaExportada('formato=xlsx');
    expect((await importar(tecnicoB, a.id, 'ficha.xlsx', bytes)).statusCode).toBe(404);
    expect((await importar({}, a.id, 'ficha.xlsx', bytes)).statusCode).toBe(401);
    expect((await importar(portal, a.id, 'ficha.xlsx', bytes)).statusCode).toBe(404);
  });

  it('o arquivo importado fica na auditoria (nome e quantidade, nunca conteúdo)', async () => {
    await importar(gestor, a.id, 'ficha.xlsx', await planilhaExportada());
    const aud = await owner.pool.query<{ usuario_id: string; detalhes: { importacao?: unknown } }>(
      `select usuario_id, detalhes from auditoria where acao = 'ficha_importada'`,
    );
    expect(aud.rows).toHaveLength(1);
    expect(aud.rows[0]?.usuario_id).toBe(gestorId);
    expect(JSON.stringify(aud.rows)).not.toMatch(/segredo|wifi|Fernanda/);
  });
});
