import { describe, expect, it } from 'vitest';
import { inventarioSchema, type Inventario } from './agente.js';
import { notaDaMaquina } from './nota.js';

const GB = 1024 ** 3;

function base(): Record<string, unknown> {
  return {
    agente: { versao: '0.19.0', segundosAtivo: 60 },
    maquina: { nome: 'PC-1', fabricante: 'Dell', modelo: 'OptiPlex', numeroSerie: null },
    sistema: {
      nome: 'Microsoft Windows 11 Pro',
      versao: '24H2',
      build: '26100',
      arquitetura: 'x64',
      antivirus: { estado: 'protegido', produtos: ['Microsoft Defender'] },
    },
    hardware: {
      processador: { modelo: 'Intel Core i5-12400', nucleos: 6 },
      memoriaTotalBytes: 16 * GB,
      discos: [
        {
          nome: 'C:',
          tipo: 'ssd',
          tamanhoBytes: 500 * GB,
          livreBytes: 300 * GB,
          numeroSerie: null,
        },
      ],
      bios: { fabricante: 'Dell', versao: '1.2', data: `06/15/${new Date().getFullYear() - 1}` },
    },
    rede: { macPrincipal: null, ipv4: [] },
    software: [],
    servicos: [],
    anydesk: { id: null },
  };
}

const saudavel = {
  discos: [
    { nome: 'C:', falhaPrevista: false, temperaturaC: 38, horasLigado: 1200, desgastePercent: 5 },
  ],
  bateria: null,
  falhas30d: { telasAzuis: 0, desligamentosInesperados: 0, errosDisco: 0, travamentos: 1 },
  windows: {
    ultimaAtualizacao: new Date().toISOString().slice(0, 10),
    reinicioPendente: false,
    ativado: true,
    firewallLigado: true,
    bitlocker: 'ligado',
  },
  win11: { tpm2: true, secureBoot: true, uefi: true },
  uso: { diasLigado: 2, memoriaUsoPercent: 40, inicializacao: ['OneDrive'] },
};

const com = (saude: Record<string, unknown>) =>
  inventarioSchema.parse({ ...base(), saude: { ...saudavel, ...saude } }) as Inventario;

describe('saúde no contrato do inventário', () => {
  it('é opcional: o inventário de um agente antigo continua valendo', () => {
    expect(inventarioSchema.safeParse(base()).success).toBe(true);
  });

  it('aceita o grupo completo e cada parte pode faltar', () => {
    expect(inventarioSchema.safeParse({ ...base(), saude: saudavel }).success).toBe(true);
    expect(inventarioSchema.safeParse({ ...base(), saude: {} }).success).toBe(true);
    expect(inventarioSchema.safeParse({ ...base(), saude: { discos: [] } }).success).toBe(true);
  });

  it('é estrito e limitado: campo estranho, número fora da faixa ou lista enorme são recusados', () => {
    for (const ruim of [
      { ...saudavel, extra: 1 },
      { ...saudavel, discos: [{ ...saudavel.discos[0], desgastePercent: 300 }] },
      { ...saudavel, discos: [{ ...saudavel.discos[0], temperaturaC: -100 }] },
      { ...saudavel, falhas30d: { ...saudavel.falhas30d, telasAzuis: -1 } },
      {
        ...saudavel,
        uso: { ...saudavel.uso, inicializacao: Array.from({ length: 201 }, (_, i) => `p${i}`) },
      },
      { ...saudavel, windows: { ...saudavel.windows, bitlocker: 'talvez' } },
    ]) {
      expect(
        inventarioSchema.safeParse({ ...base(), saude: ruim }).success,
        JSON.stringify(ruim).slice(0, 80),
      ).toBe(false);
    }
  });
});

describe('o backup do Windows no contrato (agente 0.22.0)', () => {
  const com = (backup: unknown) => inventarioSchema.safeParse({ ...base(), saude: { backup } });

  it('aceita a data do último backup e se o último falhou; o grupo vazio quer dizer que nunca houve', () => {
    expect(com({ ultimoSucessoEm: '2026-11-12T22:05:00Z', ultimoFalhou: false }).success).toBe(
      true,
    );
    expect(com({ ultimoSucessoEm: '2026-11-12T19:05:00-03:00', ultimoFalhou: true }).success).toBe(
      true,
    );
    expect(com({ ultimoSucessoEm: null, ultimoFalhou: null }).success).toBe(true);
  });

  it('recusa campo estranho e data que não é um instante', () => {
    expect(com({ ultimoSucessoEm: '2026-11-12', ultimoFalhou: false }).success).toBe(false);
    expect(com({ ultimoSucessoEm: 'ontem', ultimoFalhou: false }).success).toBe(false);
    expect(com({ ultimoSucessoEm: null, ultimoFalhou: null, caminho: 'um-caminho' }).success).toBe(
      false,
    );
  });
});

describe('saúde na nota', () => {
  const nota = (i: Inventario) => notaDaMaquina(i)!;
  const codigos = (i: Inventario) => nota(i).motivos.map((m) => m.codigo);

  it('máquina saudável continua 100', () => {
    expect(nota(com({})).nota).toBe(100);
  });

  it('disco com falha prevista tira 40 e pede troca urgente com backup', () => {
    const r = nota(com({ discos: [{ ...saudavel.discos[0], falhaPrevista: true }] }));
    expect(r.nota).toBe(60);
    expect(r.motivos[0]).toMatchObject({ codigo: 'disco_falhando', pontos: 40 });
    expect(r.motivos[0]!.sugestao).toMatch(/backup/i);
  });

  it('SSD com desgaste acima de 90% tira 20', () => {
    expect(nota(com({ discos: [{ ...saudavel.discos[0], desgastePercent: 95 }] })).nota).toBe(80);
    expect(nota(com({ discos: [{ ...saudavel.discos[0], desgastePercent: 90 }] })).nota).toBe(100);
  });

  it('mais de 3 telas azuis em 30 dias tira 15; desligamentos inesperados tiram 5', () => {
    expect(nota(com({ falhas30d: { ...saudavel.falhas30d, telasAzuis: 4 } })).nota).toBe(85);
    expect(nota(com({ falhas30d: { ...saudavel.falhas30d, telasAzuis: 3 } })).nota).toBe(100);
    expect(
      nota(com({ falhas30d: { ...saudavel.falhas30d, desligamentosInesperados: 2 } })).nota,
    ).toBe(95);
  });

  it('bateria com mais de 50% de desgaste tira 5', () => {
    expect(
      nota(
        com({ bateria: { capacidadeProjetoMWh: 50000, capacidadeAtualMWh: 20000, ciclos: 600 } }),
      ).nota,
    ).toBe(95);
    expect(
      nota(
        com({ bateria: { capacidadeProjetoMWh: 50000, capacidadeAtualMWh: 30000, ciclos: 300 } }),
      ).nota,
    ).toBe(100);
  });

  it('sem atualização do Windows há mais de 60 dias tira 10', () => {
    const velha = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    expect(nota(com({ windows: { ...saudavel.windows, ultimaAtualizacao: velha } })).nota).toBe(90);
  });

  it('não compatível com Windows 11 vira sugestão sem tirar ponto', () => {
    const i = com({ win11: { tpm2: false, secureBoot: true, uefi: true } });
    expect(nota(i).nota).toBe(100);
    expect(codigos(i)).toContain('sem_windows_11');
    expect(nota(i).motivos.find((m) => m.codigo === 'sem_windows_11')!.pontos).toBe(0);
  });

  it('BitLocker desligado vira sugestão sem tirar ponto', () => {
    const i = com({ windows: { ...saudavel.windows, bitlocker: 'desligado' } });
    expect(nota(i).nota).toBe(100);
    expect(codigos(i)).toContain('bitlocker_desligado');
  });

  it('dado de saúde ausente não tira ponto', () => {
    const i = com({
      discos: [
        {
          nome: 'C:',
          falhaPrevista: null,
          temperaturaC: null,
          horasLigado: null,
          desgastePercent: null,
        },
      ],
      bateria: null,
      falhas30d: undefined,
      windows: undefined,
    });
    expect(nota(i).nota).toBe(100);
  });
});

describe('os dados de hardware do agente 0.24.0 no contrato', () => {
  const hw = (extra: Record<string, unknown>) => {
    const b = base();
    return inventarioSchema.safeParse({
      ...b,
      hardware: { ...(b.hardware as Record<string, unknown>), ...extra },
    });
  };

  it('aceita os slots de memória, o socket, o código e a entrada do monitor e a data do driver; um agente antigo continua valendo', () => {
    expect(inventarioSchema.safeParse(base()).success).toBe(true);
    expect(
      hw({
        memoriaArranjo: { slots: 2, livres: 1, soldada: false, maximoBytes: 64 * GB },
        processadorSocket: 'LGA1151',
        monitores: [
          {
            fabricante: 'LGD',
            modelo: null,
            polegadas: 24,
            larguraPx: 1920,
            alturaPx: 1080,
            hz: 60,
            principal: true,
            codigoProduto: '04AE',
            entrada: 'digital',
          },
        ],
        gpus: [
          {
            modelo: 'Intel(R) UHD Graphics 630',
            memoriaBytes: null,
            driver: '30.0',
            dataDoDriver: '2024-03-05',
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      hw({ memoriaArranjo: { slots: 2, livres: 0, soldada: null, maximoBytes: null } }).success,
    ).toBe(true);
  });

  it('recusa o que está fora da faixa, campo estranho e texto onde devia haver código', () => {
    for (const ruim of [
      { memoriaArranjo: { slots: 0, livres: 0, soldada: false, maximoBytes: null } },
      { memoriaArranjo: { slots: 200, livres: 0, soldada: false, maximoBytes: null } },
      { memoriaArranjo: { slots: 2, livres: -1, soldada: false, maximoBytes: null } },
      { memoriaArranjo: { slots: 2, livres: 1, soldada: false, maximoBytes: null, extra: 1 } },
      { processadorSocket: 'x'.repeat(31) },
      {
        monitores: [
          {
            fabricante: null,
            modelo: null,
            polegadas: null,
            larguraPx: null,
            alturaPx: null,
            hz: null,
            principal: true,
            codigoProduto: 'ZZZZ',
          },
        ],
      },
      {
        monitores: [
          {
            fabricante: null,
            modelo: null,
            polegadas: null,
            larguraPx: null,
            alturaPx: null,
            hz: null,
            principal: true,
            entrada: 'vga',
          },
        ],
      },
      { gpus: [{ modelo: 'X', memoriaBytes: null, driver: null, dataDoDriver: 'ontem' }] },
    ]) {
      expect(hw(ruim).success, JSON.stringify(ruim).slice(0, 80)).toBe(false);
    }
  });
});
