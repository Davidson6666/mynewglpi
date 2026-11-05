import { describe, expect, it } from 'vitest';
import {
  ALFABETO_CODIGO,
  GRUPOS_INVENTARIO,
  TAMANHO_CODIGO,
  codigoRegistroSchema,
  enviarInventarioSchema,
  estadoDoAgente,
  formatarCodigo,
  inventarioSchema,
  navegadoresInstalados,
  registrarAgenteSchema,
} from './agente.js';

const inventario = () => ({
  agente: { versao: '0.1.0', segundosAtivo: 10 },
  maquina: { nome: 'PC', fabricante: null, modelo: null, numeroSerie: null },
  sistema: {
    nome: 'Windows 11 Pro',
    versao: null,
    build: null,
    arquitetura: null,
  },
  hardware: { processador: { modelo: null, nucleos: null }, memoriaTotalBytes: null, discos: [] },
  rede: { macPrincipal: null, ipv4: [] },
  software: [],
  servicos: [],
  anydesk: { id: null },
});

describe('installation code', () => {
  it('has no confusable characters', () => {
    expect(ALFABETO_CODIGO).not.toMatch(/[01OIL]/);
    expect(ALFABETO_CODIGO).toHaveLength(31);
  });

  it('is shown in groups of four and read back with or without dashes, any case', () => {
    const cru = 'ABCDEFGHJKMNPQRS';
    expect(cru).toHaveLength(TAMANHO_CODIGO);
    expect(formatarCodigo(cru)).toBe('ABCD-EFGH-JKMN-PQRS');
    expect(codigoRegistroSchema.parse('abcd-efgh jkmn-pqrs')).toBe(cru);
    expect(codigoRegistroSchema.parse(cru)).toBe(cru);
  });

  it('refuses a wrong length or a character outside the alphabet', () => {
    expect(codigoRegistroSchema.safeParse('ABCD-EFGH').success).toBe(false);
    expect(codigoRegistroSchema.safeParse('ABCD-EFGH-JKMN-PQR0').success).toBe(false);
    expect(codigoRegistroSchema.safeParse('ABCD-EFGH-JKMN-PQRS-TTTT').success).toBe(false);
  });
});

describe('enrollment body', () => {
  it('is strict', () => {
    const base = { codigo: 'ABCD-EFGH-JKMN-PQRS', impressao: 'a'.repeat(64), versao: '0.1.0' };
    expect(registrarAgenteSchema.safeParse(base).success).toBe(true);
    expect(registrarAgenteSchema.safeParse({ ...base, maquinaId: 'x' }).success).toBe(false);
    expect(registrarAgenteSchema.safeParse({ ...base, impressao: 'A'.repeat(64) }).success).toBe(
      false,
    );
  });
});

describe('inventory', () => {
  it('has exactly the approved groups', () => {
    expect(GRUPOS_INVENTARIO).toEqual([
      'agente',
      'maquina',
      'sistema',
      'hardware',
      'rede',
      'software',
      'servicos',
      'anydesk',
      'saude',
    ]);
    expect(inventarioSchema.safeParse(inventario()).success).toBe(true);
  });

  it.each([
    ['an extra group', (i: Record<string, unknown>) => ({ ...i, processos: [] })],
    [
      'a path in a service',
      (i: Record<string, unknown>) => ({
        ...i,
        servicos: [{ nome: 'S', estado: 'rodando', caminho: 'C:\\x.exe' }],
      }),
    ],
    [
      'a command line in a service',
      (i: Record<string, unknown>) => ({
        ...i,
        servicos: [{ nome: 'S', estado: 'rodando', linhaDeComando: 'x -p senha' }],
      }),
    ],
    [
      'an install path in a program',
      (i: Record<string, unknown>) => ({
        ...i,
        software: [{ nome: 'P', versao: null, editor: null, caminho: 'C:\\P' }],
      }),
    ],
    [
      'a second MAC',
      (i: Record<string, unknown>) => ({
        ...i,
        rede: { macPrincipal: null, ipv4: [], macs: ['AA:BB:CC:DD:EE:FF'] },
      }),
    ],
    [
      'a user group (the agent does not send users any more)',
      (i: Record<string, unknown>) => ({ ...i, usuario: { contaAtual: null } }),
    ],
    [
      'an AnyDesk password',
      (i: Record<string, unknown>) => ({ ...i, anydesk: { id: '123456789', senha: 'x' } }),
    ],
    [
      'an AnyDesk alias instead of digits',
      (i: Record<string, unknown>) => ({ ...i, anydesk: { id: 'loja@ad' } }),
    ],
    [
      'a MAC in lower case',
      (i: Record<string, unknown>) => ({
        ...i,
        rede: { macPrincipal: 'aa:bb:cc:dd:ee:ff', ipv4: [] },
      }),
    ],
    [
      'a disk of another kind',
      (i: Record<string, unknown>) => ({
        ...i,
        hardware: {
          processador: { modelo: null, nucleos: null },
          memoriaTotalBytes: null,
          discos: [
            { nome: 'C:', tipo: 'nvme', tamanhoBytes: 1, livreBytes: null, numeroSerie: null },
          ],
        },
      }),
    ],
  ])('refuses %s', (_nome, mudar) => {
    expect(inventarioSchema.safeParse(mudar(inventario())).success).toBe(false);
  });

  describe('extended equipment data (0.15.0)', () => {
    const monitor: {
      fabricante: string;
      modelo: string;
      polegadas: number | null;
      larguraPx: number;
      alturaPx: number;
      hz: number | null;
      principal: boolean;
    } = {
      fabricante: 'SAM',
      modelo: 'S24F350',
      polegadas: 24,
      larguraPx: 1920,
      alturaPx: 1080,
      hz: 60,
      principal: true,
    };
    const comNovos = () => {
      const i = inventario();
      return {
        ...i,
        maquina: { ...i.maquina, tipoEquipamento: 'notebook' },
        hardware: { ...i.hardware, monitores: [monitor, { ...monitor, principal: false }] },
        rede: { ...i.rede, conexao: 'wifi' },
      };
    };

    it('is valid without the new fields (an agent older than 0.15.0)', () => {
      expect(inventarioSchema.safeParse(inventario()).success).toBe(true);
    });

    it('accepts the equipment type, the monitors and the connection', () => {
      expect(inventarioSchema.safeParse(comNovos()).success).toBe(true);
    });

    it('accepts a monitor of unknown size and a machine with no monitor', () => {
      const i = comNovos();
      i.hardware.monitores = [{ ...monitor, polegadas: null, hz: null }];
      expect(inventarioSchema.safeParse(i).success).toBe(true);
      i.hardware.monitores = [];
      expect(inventarioSchema.safeParse(i).success).toBe(true);
    });

    it('refuses an equipment type or a connection outside the lists', () => {
      const a = comNovos();
      a.maquina.tipoEquipamento = 'servidor';
      expect(inventarioSchema.safeParse(a).success).toBe(false);
      const b = comNovos();
      b.rede.conexao = 'bluetooth';
      expect(inventarioSchema.safeParse(b).success).toBe(false);
    });

    it('refuses more than 8 monitors, a size or a rate of zero, and unknown keys in a monitor', () => {
      const nove = comNovos();
      nove.hardware.monitores = Array.from({ length: 9 }, () => ({ ...monitor }));
      expect(inventarioSchema.safeParse(nove).success).toBe(false);
      for (const ruim of [{ polegadas: 0 }, { hz: 0 }, { larguraPx: 0 }, { alturaPx: 20001 }]) {
        const i = comNovos();
        i.hardware.monitores = [{ ...monitor, ...ruim }];
        expect(inventarioSchema.safeParse(i).success, JSON.stringify(ruim)).toBe(false);
      }
      const extra = comNovos();
      extra.hardware.monitores = [{ ...monitor, serie: 'ABC' } as typeof monitor];
      expect(inventarioSchema.safeParse(extra).success).toBe(false);
    });
  });

  it('accepts AnyDesk IDs of 8 to 12 digits only', () => {
    for (const [id, ok] of [
      ['12345678', true],
      ['123456789012', true],
      ['1234567', false],
      ['1234567890123', false],
      ['1234 5678', false],
    ] as const) {
      expect(inventarioSchema.safeParse({ ...inventario(), anydesk: { id } }).success, id).toBe(ok);
    }
  });

  it('the send wrapper needs a uuid key and a time zone', () => {
    const ok = {
      chaveEnvio: '11111111-1111-4111-8111-111111111111',
      coletadoEm: '2026-10-20T10:00:00-03:00',
      dados: inventario(),
    };
    expect(enviarInventarioSchema.safeParse(ok).success).toBe(true);
    expect(enviarInventarioSchema.safeParse({ ...ok, chaveEnvio: 'x' }).success).toBe(false);
    expect(
      enviarInventarioSchema.safeParse({ ...ok, coletadoEm: '2026-10-20T10:00:00' }).success,
    ).toBe(false);
    expect(enviarInventarioSchema.safeParse({ ...ok, maquinaId: 'x' }).success).toBe(false);
  });
});

describe('agent state', () => {
  const t0 = new Date('2026-10-20T12:00:00Z');
  const apos = (min: number) => new Date(t0.getTime() + min * 60_000);

  it('is derived from the last contact: online up to 15 minutes, then offline', () => {
    expect(estadoDoAgente('com_agente', t0, apos(0))).toBe('online');
    expect(estadoDoAgente('com_agente', t0, apos(15))).toBe('online');
    expect(estadoDoAgente('com_agente', t0, apos(15.1))).toBe('offline');
    expect(estadoDoAgente('com_agente', null, apos(1))).toBe('offline');
  });

  it('without an agent there is no online or offline, whatever the last contact says', () => {
    expect(estadoDoAgente('sem_agente', t0, apos(1))).toBe('sem_agente');
    expect(estadoDoAgente('qualquer_outro', t0, apos(1))).toBe('sem_agente');
  });
});

describe('installed browsers', () => {
  const sw = (...nomes: string[]) => nomes.map((nome) => ({ nome, versao: null, editor: null }));

  it('are recognised by the name of the program, in alphabetical order, without repeats', () => {
    expect(
      navegadoresInstalados(
        sw('Mozilla Firefox (x64 pt-BR)', 'Google Chrome', 'Microsoft Edge', 'Google Chrome Beta'),
      ),
    ).toEqual(['Google Chrome', 'Microsoft Edge', 'Mozilla Firefox']);
    expect(navegadoresInstalados(sw('Opera GX', 'Brave', 'Vivaldi'))).toEqual([
      'Brave',
      'Opera',
      'Vivaldi',
    ]);
  });

  it('leave out what is not a browser, the web view component and anything unknown', () => {
    expect(
      navegadoresInstalados(sw('Microsoft Edge WebView2 Runtime', 'AnyDesk', 'Notepad++')),
    ).toEqual([]);
    expect(navegadoresInstalados([])).toEqual([]);
    expect(navegadoresInstalados(undefined)).toEqual([]);
  });
});
