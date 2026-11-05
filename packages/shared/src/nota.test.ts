import { describe, expect, it } from 'vitest';
import type { Inventario } from './agente.js';
import { ROTULO_FAIXA_NOTA, notaDaMaquina } from './nota.js';

const GB = 1024 ** 3;

/** A healthy machine: Windows 11, 16 GB, SSD with room, protected, BIOS from last year. Score 100. */
function boa(): Inventario {
  return {
    agente: { versao: '0.18.1', segundosAtivo: 60 },
    maquina: { nome: 'PC-1', fabricante: 'Dell', modelo: 'OptiPlex', numeroSerie: null },
    sistema: {
      nome: 'Microsoft Windows 11 Pro',
      versao: '24H2',
      build: '26100',
      arquitetura: 'x64',
      instaladoEm: '2025-01-10',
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
  } as unknown as Inventario;
}

function com(mudar: (i: Inventario) => void): Inventario {
  const i = boa();
  mudar(i);
  return i;
}
const codigos = (i: Inventario) => notaDaMaquina(i)!.motivos.map((m) => m.codigo);

describe('nota da máquina', () => {
  it('máquina saudável tira 100, faixa Bom, sem motivos', () => {
    expect(notaDaMaquina(boa())).toEqual({
      nota: 100,
      faixa: 'bom',
      motivos: [],
      semInformacao: [],
    });
  });

  it('sem inventário não há nota', () => {
    expect(notaDaMaquina(null)).toBeNull();
  });

  it('HD mecânico no disco do Windows perde 25 e sugere SSD', () => {
    const r = notaDaMaquina(com((i) => (i.hardware.discos[0]!.tipo = 'hdd')))!;
    expect(r.nota).toBe(75);
    expect(r.motivos[0]).toMatchObject({ codigo: 'disco_hd', pontos: 25 });
    expect(r.motivos[0]!.sugestao).toMatch(/SSD/);
  });

  it('HD num disco que não é o do Windows não conta', () => {
    const i = com((x) =>
      x.hardware.discos.push({
        nome: 'D:',
        tipo: 'hdd',
        tamanhoBytes: GB,
        livreBytes: 1,
        numeroSerie: null,
      }),
    );
    expect(notaDaMaquina(i)!.nota).toBe(100);
  });

  it('espaço livre: abaixo de 10% perde 15, de 10% a 20% perde 5', () => {
    expect(notaDaMaquina(com((i) => (i.hardware.discos[0]!.livreBytes = 40 * GB)))!.nota).toBe(85);
    expect(notaDaMaquina(com((i) => (i.hardware.discos[0]!.livreBytes = 75 * GB)))!.nota).toBe(95);
    expect(notaDaMaquina(com((i) => (i.hardware.discos[0]!.livreBytes = 100 * GB)))!.nota).toBe(
      100,
    );
  });

  it('memória: menos de 4 GB perde 30, 4 GB perde 20, até 8 GB perde 5', () => {
    expect(notaDaMaquina(com((i) => (i.hardware.memoriaTotalBytes = 2 * GB)))!.nota).toBe(70);
    expect(notaDaMaquina(com((i) => (i.hardware.memoriaTotalBytes = 4 * GB)))!.nota).toBe(80);
    expect(notaDaMaquina(com((i) => (i.hardware.memoriaTotalBytes = 8 * GB)))!.nota).toBe(95);
    expect(notaDaMaquina(com((i) => (i.hardware.memoriaTotalBytes = 12 * GB)))!.nota).toBe(100);
  });

  it('memória um pouco abaixo de 4 GB (o Windows reserva um pedaço) conta como 4 GB', () => {
    expect(notaDaMaquina(com((i) => (i.hardware.memoriaTotalBytes = 3.8 * GB)))!.nota).toBe(80);
  });

  it('Windows 7, 8 e 8.1 perdem 30; Windows 10 perde 15; Windows 11 nada', () => {
    for (const nome of [
      'Microsoft Windows 7 Professional',
      'Microsoft Windows 8 Pro',
      'Microsoft Windows 8.1 Pro',
    ])
      expect(notaDaMaquina(com((i) => (i.sistema.nome = nome)))!.nota, nome).toBe(70);
    expect(notaDaMaquina(com((i) => (i.sistema.nome = 'Microsoft Windows 10 Pro')))!.nota).toBe(85);
    expect(codigos(com((i) => (i.sistema.nome = 'Microsoft Windows 10 Pro')))).toEqual([
      'windows_10',
    ]);
  });

  it('antivírus: sem monitoramento perde 20, em atenção perde 10, desconhecido vira "sem informação"', () => {
    const am = (estado: string) =>
      com((i) => ((i.sistema.antivirus as { estado: string }).estado = estado));
    expect(notaDaMaquina(am('nao_monitorado'))!.nota).toBe(80);
    expect(notaDaMaquina(am('atencao'))!.nota).toBe(90);
    const d = notaDaMaquina(am('desconhecido'))!;
    expect(d.nota).toBe(100);
    expect(d.semInformacao).toContain('antivirus');
  });

  it('BIOS com mais de 8 anos perde 5; data ilegível vira "sem informação"', () => {
    const ano = new Date().getFullYear();
    expect(notaDaMaquina(com((i) => (i.hardware.bios!.data = `01/01/${ano - 10}`)))!.nota).toBe(95);
    expect(notaDaMaquina(com((i) => (i.hardware.bios!.data = `${ano - 10}-01-01`)))!.nota).toBe(95);
    const r = notaDaMaquina(com((i) => (i.hardware.bios!.data = 'sem data')))!;
    expect(r.nota).toBe(100);
    expect(r.semInformacao).toContain('idade');
  });

  it('dados ausentes de um agente antigo não derrubam a nota', () => {
    const i = com((x) => {
      x.hardware.memoriaTotalBytes = null as unknown as number;
      x.hardware.discos = [];
      x.hardware.bios!.data = null;
    });
    const r = notaDaMaquina(i)!;
    expect(r.nota).toBe(100);
    expect(r.semInformacao).toEqual(expect.arrayContaining(['memoria', 'disco', 'idade']));
  });

  it('a soma nunca passa de zero para baixo, e as faixas mudam em 50 e 80', () => {
    const pior = com((i) => {
      i.hardware.discos[0]!.tipo = 'hdd';
      i.hardware.discos[0]!.livreBytes = GB;
      i.hardware.memoriaTotalBytes = 2 * GB;
      i.sistema.nome = 'Microsoft Windows 7 Professional';
      (i.sistema.antivirus as { estado: string }).estado = 'nao_monitorado';
      i.hardware.bios!.data = '01/01/2010';
    });
    const r = notaDaMaquina(pior)!;
    expect(r.nota).toBe(0);
    expect(r.faixa).toBe('cuidado');
    expect(notaDaMaquina(com((i) => (i.hardware.memoriaTotalBytes = 4 * GB)))!.faixa).toBe('bom'); // 80
    expect(
      notaDaMaquina(
        com((i) => {
          i.hardware.memoriaTotalBytes = 4 * GB;
          i.hardware.discos[0]!.livreBytes = 75 * GB;
        }),
      )!.faixa,
    ).toBe('atencao'); // 75
    const cinquenta = com((i) => {
      i.sistema.nome = 'Microsoft Windows 7';
      i.hardware.memoriaTotalBytes = 4 * GB;
    });
    expect(notaDaMaquina(cinquenta)!.nota).toBe(50);
    expect(notaDaMaquina(cinquenta)!.faixa).toBe('atencao');
    const quarentaENove = com((i) => {
      i.sistema.nome = 'Microsoft Windows 7';
      i.hardware.memoriaTotalBytes = 4 * GB;
      i.hardware.bios!.data = '01/01/2010';
    });
    expect(notaDaMaquina(quarentaENove)!.faixa).toBe('cuidado');
  });

  it('cada motivo tem texto e sugestão em português, e as faixas têm rótulo', () => {
    const r = notaDaMaquina(
      com((i) => {
        i.hardware.discos[0]!.tipo = 'hdd';
        i.sistema.nome = 'Microsoft Windows 10 Pro';
      }),
    )!;
    for (const m of r.motivos) {
      expect(m.texto.length).toBeGreaterThan(5);
      expect(m.sugestao.length).toBeGreaterThan(5);
    }
    expect(ROTULO_FAIXA_NOTA).toEqual({
      bom: 'Bom',
      atencao: 'Atenção',
      cuidado: 'Precisa de cuidado',
    });
  });
});
