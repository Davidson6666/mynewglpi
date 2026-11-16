import { describe, expect, it } from 'vitest';
import type { Inventario } from './agente.js';
import {
  CHAVES_DE_PRECO,
  PECAS_DE_REFERENCIA,
  analiseDeUpgrade,
  perfilDoProcessador,
  tipoDeMemoria,
  type PrecosDeReferencia,
} from './upgrade.js';

const GB = 1024 ** 3;

/** An inventory with only what the analysis reads. */
function inv(o: {
  cpu?: string | null;
  tipo?: 'desktop' | 'notebook' | 'outro' | null;
  ramGb?: number | null;
  modulos?: { gb: number; tipo?: string | null; mhz?: number | null }[];
  disco?: 'ssd' | 'hdd' | 'outro';
  windows?: string;
  gpus?: string[];
  placa?: string | null;
  tpm2?: boolean;
  arranjo?: { slots: number; livres: number; soldada: boolean | null; maximoGb?: number | null };
  socket?: string;
  gpuDriver?: string | null;
}): Inventario {
  return {
    agente: { versao: '0.23.0', segundosAtivo: 1 },
    maquina: {
      nome: 'PC',
      fabricante: null,
      modelo: null,
      numeroSerie: null,
      tipoEquipamento: o.tipo === undefined ? 'desktop' : o.tipo,
    },
    sistema: {
      nome: o.windows ?? 'Microsoft Windows 10 Pro',
      versao: null,
      build: null,
      arquitetura: 'x64',
      antivirus: { estado: 'protegido', produtos: [] },
    },
    hardware: {
      processador: {
        modelo: o.cpu === undefined ? 'Intel(R) Core(TM) i5-8400 CPU @ 2.80GHz' : o.cpu,
        nucleos: 6,
      },
      memoriaTotalBytes: o.ramGb === null ? null : (o.ramGb ?? 8) * GB,
      memoriaModulos: (o.modulos ?? []).map((m) => ({
        capacidadeBytes: m.gb * GB,
        tipo: m.tipo ?? null,
        velocidadeMhz: m.mhz ?? null,
        fabricante: null,
        partNumber: null,
      })),
      gpus: (o.gpus ?? []).map((g) => ({
        modelo: g,
        memoriaBytes: null,
        driver: null,
        ...(o.gpuDriver !== undefined ? { dataDoDriver: o.gpuDriver } : {}),
      })),
      ...(o.arranjo
        ? {
            memoriaArranjo: {
              slots: o.arranjo.slots,
              livres: o.arranjo.livres,
              soldada: o.arranjo.soldada,
              maximoBytes: o.arranjo.maximoGb ? o.arranjo.maximoGb * GB : null,
            },
          }
        : {}),
      ...(o.socket ? { processadorSocket: o.socket } : {}),
      placaMae:
        o.placa === undefined
          ? { fabricante: 'ASUS', modelo: 'PRIME B360M-A' }
          : o.placa === null
            ? undefined
            : { fabricante: null, modelo: o.placa },
      discos: [
        {
          nome: 'C:',
          tipo: o.disco ?? 'ssd',
          tamanhoBytes: 480 * GB,
          livreBytes: 200 * GB,
          numeroSerie: null,
        },
      ],
    },
    rede: { macPrincipal: null, ipv4: [] },
    software: [],
    servicos: [],
    anydesk: { id: null },
    ...(o.tpm2 === undefined
      ? {}
      : { saude: { win11: { tpm2: o.tpm2, secureBoot: o.tpm2, uefi: o.tpm2 } } }),
  } as unknown as Inventario;
}

describe('o perfil do processador', () => {
  const p = (modelo: string, tipo: 'desktop' | 'notebook' = 'desktop') =>
    perfilDoProcessador(modelo, tipo);

  it('Intel de mesa: geração, socket, vídeo integrado e tipo de memória da plataforma', () => {
    expect(p('Intel(R) Core(TM) i5-4590 CPU @ 3.30GHz')).toMatchObject({
      geracao: 4,
      socket: 'LGA1150',
      igpu: 'sim',
      soldado: 'nao',
      memoria: 'DDR3',
      reconhecido: true,
    });
    expect(p('Intel(R) Core(TM) i3-2120 CPU @ 3.30GHz')).toMatchObject({
      geracao: 2,
      socket: 'LGA1155',
      memoria: 'DDR3',
    });
    expect(p('Intel(R) Core(TM) i7-8700K CPU @ 3.70GHz')).toMatchObject({
      geracao: 8,
      socket: 'LGA1151',
      memoria: 'DDR4',
    });
    expect(p('Intel(R) Core(TM) i5-10400 CPU @ 2.90GHz')).toMatchObject({
      geracao: 10,
      socket: 'LGA1200',
      memoria: 'DDR4',
    });
    expect(p('12th Gen Intel(R) Core(TM) i5-12400')).toMatchObject({
      geracao: 12,
      socket: 'LGA1700',
      memoria: 'DDR4_ou_DDR5',
    });
  });

  it('o sufixo F e KF não têm vídeo integrado', () => {
    expect(p('Intel(R) Core(TM) i7-9700F CPU @ 3.00GHz').igpu).toBe('nao');
    expect(p('Intel(R) Core(TM) i5-12400F').igpu).toBe('nao');
    expect(p('Intel(R) Core(TM) i7-9700K CPU @ 3.60GHz').igpu).toBe('sim');
  });

  it('notebook: sufixo U, Y, H, HQ, P e M quer dizer "provavelmente soldado"', () => {
    expect(p('Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz', 'notebook')).toMatchObject({
      geracao: 8,
      soldado: 'provavelmente',
      socket: null,
    });
    expect(p('Intel(R) Core(TM) i7-4710HQ CPU @ 2.50GHz', 'notebook')).toMatchObject({
      geracao: 4,
      soldado: 'provavelmente',
    });
    expect(p('Intel(R) Core(TM) i3-1005G1 CPU @ 1.20GHz', 'notebook')).toMatchObject({
      geracao: 10,
      soldado: 'provavelmente',
    });
  });

  it('AMD Ryzen: AM4 até a série 5000, AM5 a partir da 7000; só o sufixo G tem vídeo no AM4', () => {
    expect(p('AMD Ryzen 5 3600 6-Core Processor')).toMatchObject({
      familia: 'amd_ryzen',
      socket: 'AM4',
      memoria: 'DDR4',
      igpu: 'nao',
    });
    expect(p('AMD Ryzen 5 5600G with Radeon Graphics')).toMatchObject({
      socket: 'AM4',
      igpu: 'sim',
    });
    expect(p('AMD Ryzen 7 7700X 8-Core Processor')).toMatchObject({
      socket: 'AM5',
      memoria: 'DDR5',
      igpu: 'sim',
    });
    expect(p('AMD Ryzen 5 5500U with Radeon Graphics', 'notebook').soldado).toBe('provavelmente');
  });

  it('modelo que não reconhece: "não reconhecido", sem chute', () => {
    expect(p('Genuine Foo CPU 9000')).toMatchObject({
      reconhecido: false,
      socket: null,
      igpu: 'desconhecido',
      soldado: 'desconhecido',
    });
    expect(perfilDoProcessador(null, 'desktop').reconhecido).toBe(false);
  });
});

describe('o tipo de memória (campo separado)', () => {
  it('a leitura do Windows vale mais que a dedução, e a correção do técnico vale mais que tudo', () => {
    const lido = inv({ modulos: [{ gb: 8, tipo: 'DDR4', mhz: 2666 }] });
    expect(tipoDeMemoria(lido)).toEqual({ valor: 'DDR4', fonte: 'leitura' });
    expect(tipoDeMemoria(lido, 'DDR3')).toEqual({ valor: 'DDR3', fonte: 'tecnico' });
  });

  it('sem leitura, deduz só quando a plataforma tem um tipo só; senão, "desconhecido"', () => {
    expect(
      tipoDeMemoria(
        inv({ cpu: 'Intel(R) Core(TM) i5-4590 CPU @ 3.30GHz', modulos: [{ gb: 4, tipo: null }] }),
      ),
    ).toEqual({ valor: 'DDR3', fonte: 'deducao' });
    expect(
      tipoDeMemoria(
        inv({ cpu: '12th Gen Intel(R) Core(TM) i5-12400', modulos: [{ gb: 8, tipo: null }] }),
      ),
    ).toEqual({ valor: null, fonte: 'desconhecido' });
  });

  it('tipo que o Windows escreve de outro jeito é normalizado; "desconhecido" ou "unknown" não conta', () => {
    expect(tipoDeMemoria(inv({ modulos: [{ gb: 8, tipo: 'DDR3L' }] })).valor).toBe('DDR3');
    expect(
      tipoDeMemoria(inv({ cpu: null, modulos: [{ gb: 8, tipo: 'Unknown' }] })).valor,
    ).toBeNull();
    expect(tipoDeMemoria(inv({ modulos: [{ gb: 8, tipo: 'LPDDR4' }] })).valor).toBe('DDR4');
  });
});

describe('o veredito', () => {
  const codigos = (a: NonNullable<ReturnType<typeof analiseDeUpgrade>>) =>
    a.recomendacoes.map((r) => r.codigo);

  it('sem inventário não há análise', () => {
    expect(analiseDeUpgrade(null, {})).toBeNull();
  });

  it('máquina boa: vale a pena manter', () => {
    const a = analiseDeUpgrade(
      inv({
        cpu: '12th Gen Intel(R) Core(TM) i5-12400',
        ramGb: 16,
        windows: 'Microsoft Windows 11 Pro',
        modulos: [
          { gb: 8, tipo: 'DDR4' },
          { gb: 8, tipo: 'DDR4' },
        ],
      }),
      {},
    )!;
    expect(a.veredito).toBe('vale_a_pena_manter');
    // the only optional suggestion of a good machine is the best processor of the same board
    expect(
      a.recomendacoes.filter((r) => r.prioridade > 0 && r.codigo !== 'trocar_processador'),
    ).toEqual([]);
  });

  it('desktop recente com HD e pouca memória: upgrade simples, SSD primeiro', () => {
    const a = analiseDeUpgrade(
      inv({
        ramGb: 4,
        disco: 'hdd',
        windows: 'Microsoft Windows 11 Pro',
        modulos: [{ gb: 4, tipo: 'DDR4' }],
      }),
      {},
    )!;
    expect(a.veredito).toBe('upgrade_simples');
    expect(codigos(a).slice(0, 2)).toEqual(['trocar_hd_por_ssd', 'aumentar_memoria']);
  });

  it('desktop de plataforma antiga (DDR3): upgrade com placa, com o aviso de comparar com máquina nova', () => {
    const a = analiseDeUpgrade(
      inv({
        cpu: 'Intel(R) Core(TM) i3-2120 CPU @ 3.30GHz',
        ramGb: 4,
        disco: 'hdd',
        modulos: [{ gb: 4, tipo: 'DDR3' }],
      }),
      {},
    )!;
    expect(a.veredito).toBe('upgrade_com_placa');
    expect(a.resumo).toMatch(/placa/i);
    expect(codigos(a)).toContain('trocar_placa_e_processador');
    expect(codigos(a)).toContain('comparar_com_maquina_nova');
    // the memory comes in the kit: no upgrade of the old memory on a platform that will be replaced
    expect(codigos(a)).not.toContain('aumentar_memoria');
    expect(codigos(a)).not.toContain('canal_duplo');
  });

  it('notebook com processador soldado e antigo: trocar a máquina, nunca "upgrade com placa"', () => {
    const a = analiseDeUpgrade(
      inv({
        tipo: 'notebook',
        cpu: 'Intel(R) Core(TM) i5-4200U CPU @ 1.60GHz',
        ramGb: 4,
        disco: 'hdd',
        modulos: [{ gb: 4, tipo: 'DDR3' }],
      }),
      {},
    )!;
    expect(a.veredito).toBe('trocar_maquina');
    expect(codigos(a)).toContain('trocar_maquina');
    expect(codigos(a)).not.toContain('trocar_placa_e_processador');
  });

  it('notebook moderno só com HD: upgrade simples, e manda conferir o slot de memória no local', () => {
    const a = analiseDeUpgrade(
      inv({
        tipo: 'notebook',
        cpu: 'Intel(R) Core(TM) i5-1135G7 @ 2.40GHz',
        ramGb: 8,
        disco: 'hdd',
        windows: 'Microsoft Windows 11 Pro',
        modulos: [{ gb: 8, tipo: 'DDR4' }],
      }),
      {},
    )!;
    expect(a.veredito).toBe('upgrade_simples');
    const mem = a.recomendacoes.find((r) => r.codigo === 'aumentar_memoria');
    expect(mem?.conferir.join(' ')).toMatch(/slot|soldada/i);
  });

  it('processador que não reconhece e problema grave: "conferir no local", confiança baixa', () => {
    const a = analiseDeUpgrade(inv({ cpu: 'Genuine Foo CPU 9000', ramGb: 2, disco: 'hdd' }), {})!;
    expect(a.veredito).toBe('conferir_no_local');
    expect(a.confianca).toBe('baixa');
  });

  it('tipo de equipamento desconhecido com processador soldado possível: conferir no local', () => {
    const a = analiseDeUpgrade(
      inv({ tipo: null, cpu: 'Intel(R) Core(TM) i5-4200U CPU @ 1.60GHz', ramGb: 4, disco: 'hdd' }),
      {},
    )!;
    expect(a.veredito).toBe('conferir_no_local');
  });

  it('Windows 10 em processador que o Windows 11 não aceita: não resolve com peça simples', () => {
    const a = analiseDeUpgrade(
      inv({
        cpu: 'Intel(R) Core(TM) i5-6500 CPU @ 3.20GHz',
        ramGb: 8,
        windows: 'Microsoft Windows 10 Pro',
        modulos: [{ gb: 8, tipo: 'DDR4' }],
        tpm2: false,
      }),
      {},
    )!;
    expect(a.veredito).toBe('upgrade_com_placa');
    expect(codigos(a)).toContain('windows_11_nao_instala');
  });

  it('vídeo integrado: diz que não precisa de placa de vídeo quando não há uma dedicada', () => {
    const a = analiseDeUpgrade(
      inv({
        gpus: ['Intel(R) UHD Graphics 630'],
        windows: 'Microsoft Windows 11 Pro',
        modulos: [
          { gb: 8, tipo: 'DDR4' },
          { gb: 8, tipo: 'DDR4' },
        ],
        ramGb: 16,
      }),
      {},
    )!;
    expect(a.recomendacoes.find((r) => r.codigo === 'sem_placa_de_video')).toBeDefined();
  });

  it('um só pente em desktop com 8 GB: sugere o segundo pente igual (canal duplo)', () => {
    const a = analiseDeUpgrade(
      inv({ ramGb: 8, windows: 'Microsoft Windows 11 Pro', modulos: [{ gb: 8, tipo: 'DDR4' }] }),
      {},
    )!;
    expect(codigos(a)).toContain('canal_duplo');
  });

  it('monitor que não foi identificado vira pedido de conferência no local', () => {
    const base = inv({
      windows: 'Microsoft Windows 11 Pro',
      modulos: [
        { gb: 8, tipo: 'DDR4' },
        { gb: 8, tipo: 'DDR4' },
      ],
      ramGb: 16,
    });
    (base.hardware as { monitores?: unknown }).monitores = [
      {
        fabricante: null,
        modelo: null,
        polegadas: null,
        larguraPx: null,
        alturaPx: null,
        hz: null,
        principal: true,
      },
    ];
    const a = analiseDeUpgrade(base, {})!;
    expect(codigos(a)).toContain('monitor_nao_identificado');
  });
});

describe('o que falta e a confiança', () => {
  it('slots de memória e socket ainda não vêm do agente: aparecem como "dados que faltam"', () => {
    const a = analiseDeUpgrade(inv({ modulos: [{ gb: 8, tipo: 'DDR4' }] }), {})!;
    expect(a.dadosQueFaltam).toEqual(
      expect.arrayContaining(['slots_de_memoria', 'socket_do_processador']),
    );
  });

  it('confiança alta só com processador reconhecido, tipo de equipamento e memória conhecidos', () => {
    const alta = analiseDeUpgrade(
      inv({ ramGb: 4, disco: 'hdd', modulos: [{ gb: 4, tipo: 'DDR4' }] }),
      {},
    )!;
    expect(alta.confianca).toBe('media'); // slots and socket are still not read: never "alta" in this phase
    const baixa = analiseDeUpgrade(inv({ cpu: 'Foo' }), {})!;
    expect(baixa.confianca).toBe('baixa');
  });
});

describe('os preços de referência', () => {
  const precos: PrecosDeReferencia = {
    ssd_480gb: {
      minimoCentavos: 18000,
      medianoCentavos: 22000,
      maximoCentavos: 28000,
      lojas: 5,
      atualizadoEm: '2026-11-10T12:00:00Z',
      fonte: 'manual',
    },
    ram_8gb_ddr4: {
      minimoCentavos: 12000,
      medianoCentavos: 15000,
      maximoCentavos: 19000,
      lojas: 3,
      atualizadoEm: '2026-11-10T12:00:00Z',
      fonte: 'manual',
    },
  };

  it('a recomendação traz a faixa de preço e a data quando existe; senão, "sem preço"', () => {
    const a = analiseDeUpgrade(
      inv({
        ramGb: 4,
        disco: 'hdd',
        windows: 'Microsoft Windows 11 Pro',
        modulos: [{ gb: 4, tipo: 'DDR4' }],
      }),
      precos,
    )!;
    const ssd = a.recomendacoes.find((r) => r.codigo === 'trocar_hd_por_ssd')!;
    expect(ssd.custo).toMatchObject({ medianoCentavos: 22000, lojas: 5, fonte: 'manual' });
    const ram = a.recomendacoes.find((r) => r.codigo === 'aumentar_memoria')!;
    expect(ram.custo?.medianoCentavos).toBe(15000);
    const semPreco = analiseDeUpgrade(
      inv({
        ramGb: 4,
        disco: 'hdd',
        windows: 'Microsoft Windows 11 Pro',
        modulos: [{ gb: 4, tipo: 'DDR4' }],
      }),
      {},
    )!;
    expect(semPreco.recomendacoes.find((r) => r.codigo === 'trocar_hd_por_ssd')!.custo).toBeNull();
  });

  it('sem saber o tipo de memória, não escolhe preço de pente (senão seria chute)', () => {
    const a = analiseDeUpgrade(
      inv({
        cpu: '12th Gen Intel(R) Core(TM) i5-12400',
        ramGb: 4,
        windows: 'Microsoft Windows 11 Pro',
        modulos: [{ gb: 4, tipo: null }],
      }),
      precos,
    )!;
    expect(a.recomendacoes.find((r) => r.codigo === 'aumentar_memoria')!.custo).toBeNull();
  });

  it('a lista de peças de referência tem rótulo e as chaves são as que a análise usa', () => {
    expect(PECAS_DE_REFERENCIA.length).toBeGreaterThan(10);
    for (const p of PECAS_DE_REFERENCIA) expect(p.rotulo.length).toBeGreaterThan(3);
    expect(CHAVES_DE_PRECO).toEqual(
      expect.arrayContaining([
        'ssd_480gb',
        'ram_8gb_ddr4',
        'maquina_nova_desktop_entrada',
        'maquina_nova_notebook_intermediaria',
      ]),
    );
  });

  it('máquina para trocar: sugere a faixa de máquina nova do nível certo, com o preço quando cadastrado', () => {
    const p: PrecosDeReferencia = {
      maquina_nova_notebook_entrada: {
        minimoCentavos: 250000,
        medianoCentavos: 300000,
        maximoCentavos: 350000,
        lojas: 4,
        atualizadoEm: '2026-11-10T12:00:00Z',
        fonte: 'manual',
      },
    };
    const a = analiseDeUpgrade(
      inv({
        tipo: 'notebook',
        cpu: 'Intel(R) Core(TM) i5-4200U CPU @ 1.60GHz',
        ramGb: 4,
        disco: 'hdd',
        modulos: [{ gb: 4, tipo: 'DDR3' }],
      }),
      p,
    )!;
    const nova = a.recomendacoes.find((r) => r.codigo === 'trocar_maquina')!;
    expect(nova.custo?.medianoCentavos).toBe(300000);
  });
});

describe('os dados novos do agente 0.24.0 refinam a análise', () => {
  const codigos = (a: NonNullable<ReturnType<typeof analiseDeUpgrade>>) =>
    a.recomendacoes.map((r) => r.codigo);
  const win11 = 'Microsoft Windows 11 Pro';

  it('com os slots lidos, a recomendação diz quantos estão livres e o dado deixa de faltar', () => {
    const a = analiseDeUpgrade(
      inv({
        tipo: 'notebook',
        cpu: 'Intel(R) Core(TM) i5-1135G7 @ 2.40GHz',
        ramGb: 8,
        windows: win11,
        modulos: [{ gb: 8, tipo: 'DDR4' }],
        arranjo: { slots: 2, livres: 1, soldada: false, maximoGb: 32 },
      }),
      {},
    )!;
    const mem = a.recomendacoes.find((r) => r.codigo === 'aumentar_memoria')!;
    expect(mem.conferir.join(' ')).toMatch(/1 slot livre/);
    expect(a.dadosQueFaltam).not.toContain('slots_de_memoria');
  });

  it('memória soldada sem slot livre: não dá para aumentar, e 4 GB soldados em notebook pedem máquina nova', () => {
    const a = analiseDeUpgrade(
      inv({
        tipo: 'notebook',
        cpu: 'Intel(R) Core(TM) i5-1135G7 @ 2.40GHz',
        ramGb: 8,
        windows: win11,
        modulos: [{ gb: 8, tipo: 'DDR4' }],
        arranjo: { slots: 1, livres: 0, soldada: true },
      }),
      {},
    )!;
    expect(codigos(a)).toContain('memoria_soldada');
    expect(codigos(a)).not.toContain('aumentar_memoria');
    const pouca = analiseDeUpgrade(
      inv({
        tipo: 'notebook',
        cpu: 'Intel(R) Core(TM) i5-1135G7 @ 2.40GHz',
        ramGb: 4,
        windows: win11,
        modulos: [{ gb: 4, tipo: 'DDR4' }],
        arranjo: { slots: 1, livres: 0, soldada: true },
      }),
      {},
    )!;
    expect(pouca.veredito).toBe('trocar_maquina');
  });

  it('o máximo que a placa aceita limita o alvo de memória', () => {
    const a = analiseDeUpgrade(
      inv({
        cpu: 'Intel(R) Core(TM) i5-8400 CPU @ 2.80GHz',
        ramGb: 4,
        windows: win11,
        modulos: [{ gb: 4, tipo: 'DDR4' }],
        arranjo: { slots: 2, livres: 1, soldada: false, maximoGb: 8 },
      }),
      {},
    )!;
    const mem = a.recomendacoes.find((r) => r.codigo === 'aumentar_memoria')!;
    expect(mem.conferir.join(' ')).toMatch(/máximo.*8 GB/i);
  });

  it('o socket lido da BIOS vale mais que o deduzido; "BGA" quer dizer soldado', () => {
    const lido = analiseDeUpgrade(
      inv({
        cpu: 'Intel(R) Core(TM) i5-8400 CPU @ 2.80GHz',
        socket: 'LGA1151',
        modulos: [{ gb: 8, tipo: 'DDR4' }],
        windows: win11,
      }),
      {},
    )!;
    expect(lido.processador.socket).toBe('LGA1151');
    expect(lido.dadosQueFaltam).not.toContain('socket_do_processador');
    const soldado = analiseDeUpgrade(
      inv({ tipo: null, cpu: 'Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz', socket: 'FCBGA1356' }),
      {},
    )!;
    expect(soldado.processador.soldado).toBe('sim');
    expect(soldado.processador.socket).toBeNull();
    // A vague label is not trusted: the deduction stays and the socket still counts as missing.
    const vago = analiseDeUpgrade(
      inv({ cpu: 'Intel(R) Core(TM) i5-8400 CPU @ 2.80GHz', socket: 'U3E1' }),
      {},
    )!;
    expect(vago.dadosQueFaltam).toContain('socket_do_processador');
  });

  it('com tudo lido a confiança pode ser alta', () => {
    const a = analiseDeUpgrade(
      inv({
        cpu: 'Intel(R) Core(TM) i5-8400 CPU @ 2.80GHz',
        socket: 'LGA1151',
        ramGb: 8,
        modulos: [
          { gb: 8, tipo: 'DDR4' },
          { gb: 0.0001, tipo: 'DDR4' },
        ].slice(0, 1),
        windows: win11,
        arranjo: { slots: 2, livres: 1, soldada: false, maximoGb: 64 },
      }),
      {},
    )!;
    expect(a.dadosQueFaltam).toEqual([]);
    expect(a.confianca).toBe('alta');
  });

  it('monitor por cabo VGA e monitor sem nome mas com código do produto', () => {
    const base = inv({
      windows: win11,
      modulos: [
        { gb: 8, tipo: 'DDR4' },
        { gb: 8, tipo: 'DDR4' },
      ],
      ramGb: 16,
    });
    (base.hardware as { monitores?: unknown }).monitores = [
      {
        fabricante: 'LGD',
        modelo: null,
        polegadas: 15.6,
        larguraPx: 1366,
        alturaPx: 768,
        hz: 60,
        principal: true,
        codigoProduto: '04AE',
        entrada: 'analogica',
      },
    ];
    const a = analiseDeUpgrade(base, {})!;
    expect(codigos(a)).toContain('monitor_vga');
    const sem = a.recomendacoes.find((r) => r.codigo === 'monitor_nao_identificado')!;
    expect(sem.porque).toMatch(/04AE/);
  });

  it('driver de vídeo com mais de dois anos pede atualização; recente não', () => {
    const velho = analiseDeUpgrade(
      inv({
        gpus: ['Intel(R) UHD Graphics 630'],
        gpuDriver: '2022-01-10',
        windows: win11,
        modulos: [
          { gb: 8, tipo: 'DDR4' },
          { gb: 8, tipo: 'DDR4' },
        ],
        ramGb: 16,
      }),
      {},
      { agora: new Date('2026-11-15T00:00:00Z') },
    )!;
    expect(codigos(velho)).toContain('driver_de_video_antigo');
    const novo = analiseDeUpgrade(
      inv({
        gpus: ['Intel(R) UHD Graphics 630'],
        gpuDriver: '2026-03-01',
        windows: win11,
        modulos: [
          { gb: 8, tipo: 'DDR4' },
          { gb: 8, tipo: 'DDR4' },
        ],
        ramGb: 16,
      }),
      {},
      { agora: new Date('2026-11-15T00:00:00Z') },
    )!;
    expect(codigos(novo)).not.toContain('driver_de_video_antigo');
  });
});

describe('o melhor processador que a placa aceita', () => {
  const win11 = 'Microsoft Windows 11 Pro';
  const rec = (o: Parameters<typeof inv>[0]) =>
    analiseDeUpgrade(
      inv({
        windows: win11,
        ramGb: 16,
        modulos: [
          { gb: 8, tipo: 'DDR4' },
          { gb: 8, tipo: 'DDR4' },
        ],
        ...o,
      }),
      {},
    )!.recomendacoes.find((r) => r.codigo === 'trocar_processador');

  it('desktop moderno com i5: sugere o i7 da mesma plataforma, sem trocar a placa', () => {
    const r = rec({ cpu: 'Intel(R) Core(TM) i5-9400 CPU @ 2.90GHz' })!;
    expect(r.titulo).toMatch(/i7-9700/);
    expect(r.conferir.join(' ')).toMatch(/BIOS|chipset/i);
    expect(rec({ cpu: 'Intel(R) Core(TM) i5-10400 CPU @ 2.90GHz' })!.titulo).toMatch(/i7-10700/);
    expect(rec({ cpu: '12th Gen Intel(R) Core(TM) i5-12400' })!.titulo).toMatch(/i7-12700/);
    expect(rec({ cpu: '13th Gen Intel(R) Core(TM) i5-13400' })!.titulo).toMatch(/i7-14700/);
  });

  it('AM4 sem placa de vídeo dedicada: sugere o Ryzen com vídeo integrado (5700G); com placa dedicada, o 5700X', () => {
    expect(
      rec({ cpu: 'AMD Ryzen 5 3600 6-Core Processor', gpus: ['AMD Radeon RX 580'] })!.titulo,
    ).toMatch(/5700X/);
    expect(
      rec({ cpu: 'AMD Ryzen 5 5600G with Radeon Graphics', gpus: ['AMD Radeon(TM) Graphics'] })!
        .titulo,
    ).toMatch(/5700G/);
    expect(rec({ cpu: 'AMD Ryzen 5 7600 6-Core Processor' })!.titulo).toMatch(/7700/);
  });

  it('não sugere quando já é i7/i9 ou Ryzen 7/9, nem em notebook, nem em plataforma antiga', () => {
    expect(rec({ cpu: 'Intel(R) Core(TM) i7-9700 CPU @ 3.00GHz' })).toBeUndefined();
    expect(
      rec({ cpu: 'AMD Ryzen 7 5800X 8-Core Processor', gpus: ['NVIDIA GeForce GTX 1650'] }),
    ).toBeUndefined();
    expect(rec({ tipo: 'notebook', cpu: 'Intel(R) Core(TM) i5-1135G7 @ 2.40GHz' })).toBeUndefined();
    expect(rec({ cpu: 'Intel(R) Core(TM) i5-4590 CPU @ 3.30GHz' })).toBeUndefined();
  });

  it('o preço vem da chave daquele processador', () => {
    const a = analiseDeUpgrade(
      inv({
        cpu: 'Intel(R) Core(TM) i5-10400 CPU @ 2.90GHz',
        windows: win11,
        ramGb: 16,
        modulos: [
          { gb: 8, tipo: 'DDR4' },
          { gb: 8, tipo: 'DDR4' },
        ],
      }),
      {
        processador_lga1200_i7_10700: {
          minimoCentavos: 90000,
          medianoCentavos: 110000,
          maximoCentavos: 130000,
          lojas: 3,
          atualizadoEm: '2026-11-10T12:00:00Z',
          fonte: 'manual',
        },
      },
    )!;
    expect(
      a.recomendacoes.find((r) => r.codigo === 'trocar_processador')!.custo?.medianoCentavos,
    ).toBe(110000);
    expect(CHAVES_DE_PRECO).toContain('processador_am4_r7_5700g');
  });

  it('a memória máxima da plataforma aparece quando a BIOS não informa', () => {
    const a = analiseDeUpgrade(
      inv({
        cpu: 'Intel(R) Core(TM) i5-10400 CPU @ 2.90GHz',
        windows: win11,
        ramGb: 8,
        modulos: [{ gb: 8, tipo: 'DDR4' }],
      }),
      {},
    )!;
    expect(a.memoriaMaximaDaPlataformaGb).toBe(128);
  });
});
