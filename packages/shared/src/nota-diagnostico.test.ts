import { describe, expect, it } from 'vitest';
import type { Inventario } from './agente.js';
import { notaDaMaquina } from './nota.js';
import { nivelDoProcessador } from './nota-diagnostico.js';

// The diagnostic for the customer (David, 2026-11-06): the score lists EVERY bad point of the machine, not only memory and disk.
// Processor, memory kind, disk size, temperature, hours and errors, video, cooling, Windows activation, firewall, antivirus, uptime...

const GB = 1024 ** 3;

function boa(): Inventario {
  return {
    agente: { versao: '0.20.1', segundosAtivo: 60 },
    maquina: {
      nome: 'PC-1',
      fabricante: 'Dell',
      modelo: 'OptiPlex',
      numeroSerie: null,
      tipoEquipamento: 'desktop',
    },
    sistema: {
      nome: 'Microsoft Windows 11 Pro',
      versao: '24H2',
      build: '26100',
      arquitetura: 'x64',
      antivirus: { estado: 'protegido', produtos: ['Microsoft Defender'] },
    },
    hardware: {
      processador: { modelo: 'Intel(R) Core(TM) i5-12400', nucleos: 6 },
      memoriaTotalBytes: 16 * GB,
      memoriaModulos: [
        {
          capacidadeBytes: 8 * GB,
          tipo: 'DDR4',
          velocidadeMhz: 3200,
          fabricante: null,
          partNumber: null,
        },
        {
          capacidadeBytes: 8 * GB,
          tipo: 'DDR4',
          velocidadeMhz: 3200,
          fabricante: null,
          partNumber: null,
        },
      ],
      gpus: [{ modelo: 'Intel(R) UHD Graphics 730', memoriaBytes: null, driver: '31.0.101.4502' }],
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
    rede: { macPrincipal: null, ipv4: [], conexao: 'cabo' },
    software: [],
    servicos: [],
    anydesk: { id: null },
    saude: {
      discos: [
        {
          nome: 'Disco 0',
          falhaPrevista: false,
          temperaturaC: 38,
          horasLigado: 3000,
          desgastePercent: 3,
        },
      ],
      bateria: null,
      falhas30d: { telasAzuis: 0, desligamentosInesperados: 0, errosDisco: 0, travamentos: 0 },
      windows: {
        ultimaAtualizacao: new Date().toISOString().slice(0, 10),
        reinicioPendente: false,
        ativado: true,
        firewallLigado: true,
        bitlocker: 'ligado',
      },
      win11: { tpm2: true, secureBoot: true, uefi: true },
      uso: { diasLigado: 2, memoriaUsoPercent: 40, inicializacao: ['OneDrive'] },
    },
  } as unknown as Inventario;
}
const com = (m: (i: Inventario) => void): Inventario => {
  const i = boa();
  m(i);
  return i;
};
const nota = (i: Inventario) => notaDaMaquina(i)!;
const motivo = (i: Inventario, codigo: string) => nota(i).motivos.find((m) => m.codigo === codigo);
const saude = (i: Inventario) => i.saude!;

describe('a máquina boa continua 100, sem nenhum motivo', () => {
  it('nada novo dispara numa máquina saudável', () => {
    expect(nota(boa()).nota).toBe(100);
    expect(nota(boa()).motivos).toEqual([]);
  });
});

describe('o processador', () => {
  it('reconhece a geração', () => {
    const casos: Array<[string, 'muito_antigo' | 'antigo' | null]> = [
      ['Intel(R) Core(TM) i5-12400', null],
      ['13th Gen Intel(R) Core(TM) i7-13700K', null],
      ['Intel(R) Core(TM) i7-1165G7 @ 2.80GHz', null],
      ['Intel(R) Core(TM) i5-1035G1 CPU @ 1.00GHz', null],
      ['Intel(R) Core(TM) i3-10100', null],
      ['Intel(R) Core(TM) i5-8250U CPU @ 1.60GHz', null],
      ['Intel(R) Core(TM) i7-7700K CPU @ 4.20GHz', 'antigo'],
      ['Intel(R) Core(TM) i5-6500 CPU @ 3.20GHz', 'antigo'],
      ['Intel(R) Core(TM) i5-5200U', 'antigo'],
      ['Intel(R) Core(TM) i5-4590 CPU @ 3.30GHz', 'muito_antigo'],
      ['Intel(R) Core(TM) i3-2120 CPU @ 3.30GHz', 'muito_antigo'],
      ['Intel(R) Core(TM) i5 CPU 750 @ 2.67GHz', 'muito_antigo'],
      ['Intel(R) Core(TM) i3 CPU M 350 @ 2.27GHz', 'muito_antigo'],
      ['Intel(R) Core(TM)2 Duo CPU E7500 @ 2.93GHz', 'muito_antigo'],
      ['Intel(R) Pentium(R) CPU G620 @ 2.60GHz', 'muito_antigo'],
      ['Intel(R) Pentium(R) Dual-Core CPU E5300', 'muito_antigo'],
      ['Intel(R) Celeron(R) CPU G1610 @ 2.60GHz', 'muito_antigo'],
      ['Intel(R) Atom(TM) CPU N270', 'muito_antigo'],
      ['Intel(R) Celeron(R) N4020 CPU @ 1.10GHz', null],
      ['Intel(R) Pentium(R) Gold G5400', null],
      ['AMD FX(tm)-6300 Six-Core Processor', 'muito_antigo'],
      ['AMD A8-7600 Radeon R7', 'muito_antigo'],
      ['AMD Athlon(tm) II X2 250 Processor', 'muito_antigo'],
      ['AMD Phenom(tm) II X4 955 Processor', 'muito_antigo'],
      ['AMD Ryzen 5 1600 Six-Core Processor', 'antigo'],
      ['AMD Ryzen 5 2600 Six-Core Processor', null],
      ['AMD Ryzen 7 5800X 8-Core Processor', null],
      ['AMD Athlon Silver 3050U with Radeon Graphics', null],
      ['', null],
    ];
    for (const [modelo, quer] of casos) {
      expect(nivelDoProcessador(modelo), modelo).toBe(quer);
    }
    expect(nivelDoProcessador(null)).toBeNull();
  });

  it('geração muito antiga perde 15 e sugere trocar o processador', () => {
    const i = com(
      (x) => (x.hardware.processador.modelo = 'Intel(R) Core(TM) i5-4590 CPU @ 3.30GHz'),
    );
    expect(motivo(i, 'processador_muito_antigo')).toMatchObject({ pontos: 15, orcavel: true });
    expect(motivo(i, 'processador_muito_antigo')!.sugestao).toMatch(/processador/i);
    expect(nota(i).nota).toBe(85);
  });

  it('geração antiga (que o Windows 11 não aceita) perde 8', () => {
    const i = com((x) => (x.hardware.processador.modelo = 'Intel(R) Core(TM) i7-7700K'));
    expect(motivo(i, 'processador_antigo')).toMatchObject({ pontos: 8 });
    expect(motivo(i, 'processador_muito_antigo')).toBeUndefined();
  });

  it('dois núcleos ou menos perdem 8, sem contar duas vezes uma máquina já muito antiga', () => {
    const i = com((x) => (x.hardware.processador.nucleos = 2));
    expect(motivo(i, 'processador_poucos_nucleos')).toMatchObject({ pontos: 8 });
    const velha = com((x) => {
      x.hardware.processador.modelo = 'Intel(R) Core(TM)2 Duo CPU E7500';
      x.hardware.processador.nucleos = 2;
    });
    expect(motivo(velha, 'processador_muito_antigo')).toBeDefined();
    expect(motivo(velha, 'processador_poucos_nucleos')).toBeUndefined();
  });

  it('processador sem informação não perde nada', () => {
    const i = com((x) => {
      x.hardware.processador.modelo = null as unknown as string;
      x.hardware.processador.nucleos = null as unknown as number;
    });
    expect(nota(i).nota).toBe(100);
  });
});

describe('a memória', () => {
  it('DDR3 perde 5 e DDR2 perde 10, com a sugestão de trocar a base', () => {
    const d3 = com((x) => x.hardware.memoriaModulos!.forEach((m) => (m.tipo = 'DDR3')));
    expect(motivo(d3, 'memoria_ddr3')).toMatchObject({ pontos: 5, orcavel: true });
    const d2 = com((x) => x.hardware.memoriaModulos!.forEach((m) => (m.tipo = 'DDR2')));
    expect(motivo(d2, 'memoria_ddr2')).toMatchObject({ pontos: 10 });
    expect(motivo(d2, 'memoria_ddr3')).toBeUndefined();
  });

  it('um pente só num computador de mesa vira sugestão sem tirar ponto (dois pentes iguais deixam mais rápido)', () => {
    const i = com((x) => (x.hardware.memoriaModulos = [x.hardware.memoriaModulos![0]!]));
    expect(motivo(i, 'memoria_um_pente')).toMatchObject({ pontos: 0, orcavel: true });
    expect(nota(i).nota).toBe(100);
    // A notebook often has the second slot free for another reason: not told.
    const nb = com((x) => {
      x.maquina.tipoEquipamento = 'notebook';
      x.hardware.memoriaModulos = [x.hardware.memoriaModulos![0]!];
    });
    expect(motivo(nb, 'memoria_um_pente')).toBeUndefined();
  });

  it('memória quase cheia na hora da leitura é uma sugestão sem pontos', () => {
    const i = com((x) => (saude(x).uso!.memoriaUsoPercent = 93));
    expect(motivo(i, 'memoria_quase_cheia')).toMatchObject({ pontos: 0, orcavel: true });
  });
});

describe('os discos', () => {
  it('SSD pequeno (a máquina toda com menos de 150 GB) perde 5', () => {
    const i = com((x) => {
      x.hardware.discos = [
        { nome: 'C:', tipo: 'ssd', tamanhoBytes: 111 * GB, livreBytes: 80 * GB, numeroSerie: null },
      ];
    });
    expect(motivo(i, 'ssd_pequeno')).toMatchObject({ pontos: 5, orcavel: true });
    // A big disk split into volumes is not a small SSD.
    const dividido = com((x) => {
      x.hardware.discos = [
        { nome: 'C:', tipo: 'ssd', tamanhoBytes: 100 * GB, livreBytes: 60 * GB, numeroSerie: null },
        {
          nome: 'D:',
          tipo: 'ssd',
          tamanhoBytes: 400 * GB,
          livreBytes: 300 * GB,
          numeroSerie: null,
        },
      ];
    });
    expect(motivo(dividido, 'ssd_pequeno')).toBeUndefined();
  });

  it('disco quente (60 °C ou mais) perde 5 e manda limpar e olhar o cooler', () => {
    const i = com((x) => (saude(x).discos![0]!.temperaturaC = 63));
    expect(motivo(i, 'disco_quente')).toMatchObject({ pontos: 5, orcavel: true });
    expect(motivo(i, 'disco_quente')!.sugestao).toMatch(/cooler|ventila/i);
    expect(
      motivo(
        com((x) => (saude(x).discos![0]!.temperaturaC = 59)),
        'disco_quente',
      ),
    ).toBeUndefined();
  });

  it('disco com 35 mil horas ligado ou mais perde 5', () => {
    const i = com((x) => (saude(x).discos![0]!.horasLigado = 36000));
    expect(motivo(i, 'disco_muitas_horas')).toMatchObject({ pontos: 5 });
    expect(
      motivo(
        com((x) => (saude(x).discos![0]!.horasLigado = 34000)),
        'disco_muitas_horas',
      ),
    ).toBeUndefined();
  });

  it('20 erros de disco ou mais em 30 dias perdem 10', () => {
    const i = com((x) => (saude(x).falhas30d!.errosDisco = 25));
    expect(motivo(i, 'erros_de_disco')).toMatchObject({ pontos: 10, orcavel: true });
    expect(
      motivo(
        com((x) => (saude(x).falhas30d!.errosDisco = 19)),
        'erros_de_disco',
      ),
    ).toBeUndefined();
  });
});

describe('o vídeo', () => {
  it('driver básico da Microsoft perde 10 e a sugestão é instalar o driver (não é compra)', () => {
    const i = com(
      (x) =>
        (x.hardware.gpus = [
          { modelo: 'Microsoft Basic Display Adapter', memoriaBytes: null, driver: null },
        ]),
    );
    expect(motivo(i, 'video_sem_driver')).toMatchObject({ pontos: 10, orcavel: false });
  });

  it('placa de vídeo de uma geração antiga perde 5', () => {
    for (const modelo of [
      'NVIDIA GeForce GTX 650',
      'NVIDIA GeForce 9500 GT',
      'NVIDIA GeForce GT 730',
      'AMD Radeon HD 5450',
    ]) {
      const i = com((x) => (x.hardware.gpus = [{ modelo, memoriaBytes: null, driver: '1' }]));
      expect(motivo(i, 'video_antigo'), modelo).toMatchObject({ pontos: 5, orcavel: true });
    }
    for (const modelo of [
      'NVIDIA GeForce RTX 3060',
      'NVIDIA GeForce GTX 1650',
      'AMD Radeon RX 580',
      'Intel(R) UHD Graphics 630',
    ]) {
      const i = com((x) => (x.hardware.gpus = [{ modelo, memoriaBytes: null, driver: '1' }]));
      expect(motivo(i, 'video_antigo'), modelo).toBeUndefined();
    }
  });
});

describe('o aquecimento e as falhas', () => {
  it('desligamento sem aviso agora também fala do cooler e da pasta térmica', () => {
    const i = com((x) => (saude(x).falhas30d!.desligamentosInesperados = 2));
    expect(motivo(i, 'desligamentos_inesperados')!.sugestao).toMatch(/cooler/i);
    expect(motivo(i, 'desligamentos_inesperados')!.orcavel).toBe(true);
  });

  it('10 programas que travaram ou mais perdem 5', () => {
    const i = com((x) => (saude(x).falhas30d!.travamentos = 12));
    expect(motivo(i, 'travamentos')).toMatchObject({ pontos: 5, orcavel: false });
    expect(
      motivo(
        com((x) => (saude(x).falhas30d!.travamentos = 9)),
        'travamentos',
      ),
    ).toBeUndefined();
  });
});

describe('o Windows e a segurança', () => {
  it('Windows não ativado perde 10 (e a licença é uma compra)', () => {
    const i = com((x) => (saude(x).windows!.ativado = false));
    expect(motivo(i, 'windows_nao_ativado')).toMatchObject({ pontos: 10, orcavel: true });
  });

  it('firewall desligado perde 10 e não é orçamento', () => {
    const i = com((x) => (saude(x).windows!.firewallLigado = false));
    expect(motivo(i, 'firewall_desligado')).toMatchObject({ pontos: 10, orcavel: false });
  });

  it('mais de um antivírus de verdade perde 5; o Defender ao lado de outro não conta', () => {
    const dois = com(
      (x) => (x.sistema.antivirus = { estado: 'protegido', produtos: ['Avast Free', 'Kaspersky'] }),
    );
    expect(motivo(dois, 'varios_antivirus')).toMatchObject({ pontos: 5, orcavel: false });
    const normal = com(
      (x) =>
        (x.sistema.antivirus = {
          estado: 'protegido',
          produtos: ['Microsoft Defender', 'Kaspersky'],
        }),
    );
    expect(motivo(normal, 'varios_antivirus')).toBeUndefined();
  });

  it('30 dias ou mais sem reiniciar perdem 3; reinício pendente perde 2', () => {
    expect(
      motivo(
        com((x) => (saude(x).uso!.diasLigado = 45)),
        'sem_reiniciar',
      ),
    ).toMatchObject({ pontos: 3, orcavel: false });
    expect(
      motivo(
        com((x) => (saude(x).uso!.diasLigado = 29)),
        'sem_reiniciar',
      ),
    ).toBeUndefined();
    expect(
      motivo(
        com((x) => (saude(x).windows!.reinicioPendente = true)),
        'reinicio_pendente',
      ),
    ).toMatchObject({ pontos: 2 });
  });

  it('mais de 12 programas que iniciam com o Windows perdem 3', () => {
    const i = com(
      (x) => (saude(x).uso!.inicializacao = Array.from({ length: 13 }, (_, n) => `P${n}`)),
    );
    expect(motivo(i, 'muitos_na_inicializacao')).toMatchObject({ pontos: 3, orcavel: false });
    expect(
      motivo(
        com((x) => (saude(x).uso!.inicializacao = Array.from({ length: 12 }, (_, n) => `P${n}`))),
        'muitos_na_inicializacao',
      ),
    ).toBeUndefined();
  });

  it('computador de mesa no Wi-Fi vira sugestão sem pontos', () => {
    const i = com((x) => (x.rede.conexao = 'wifi'));
    expect(motivo(i, 'wifi_em_desktop')).toMatchObject({ pontos: 0, orcavel: false });
    expect(
      motivo(
        com((x) => {
          x.rede.conexao = 'wifi';
          x.maquina.tipoEquipamento = 'notebook';
        }),
        'wifi_em_desktop',
      ),
    ).toBeUndefined();
  });

  it('bateria muito gasta (mais de 70%) perde 8 e a só gasta (mais de 50%) continua perdendo 5', () => {
    const b = (atual: number) =>
      com(
        (x) =>
          (saude(x).bateria = {
            capacidadeProjetoMWh: 50000,
            capacidadeAtualMWh: atual,
            ciclos: 500,
          }),
      );
    expect(motivo(b(10000), 'bateria_desgastada')).toMatchObject({ pontos: 8 });
    expect(motivo(b(20000), 'bateria_desgastada')).toMatchObject({ pontos: 5 });
    expect(motivo(b(30000), 'bateria_desgastada')).toBeUndefined();
  });
});

describe('o diagnóstico completo', () => {
  it('uma máquina com tudo ruim lista TODOS os pontos, do mais pesado ao mais leve, e a nota não passa de zero', () => {
    const pior = com((x) => {
      x.hardware.processador = {
        modelo: 'Intel(R) Core(TM) i3-2120 CPU @ 3.30GHz',
        nucleos: 2,
      } as never;
      x.hardware.memoriaTotalBytes = 4 * GB;
      x.hardware.memoriaModulos = [
        {
          capacidadeBytes: 4 * GB,
          tipo: 'DDR3',
          velocidadeMhz: 1333,
          fabricante: null,
          partNumber: null,
        },
      ];
      x.hardware.gpus = [
        { modelo: 'Microsoft Basic Display Adapter', memoriaBytes: null, driver: null },
      ];
      x.hardware.discos = [
        { nome: 'C:', tipo: 'hdd', tamanhoBytes: 250 * GB, livreBytes: 10 * GB, numeroSerie: null },
      ];
      x.sistema.nome = 'Microsoft Windows 10 Home';
      x.sistema.antivirus = { estado: 'nao_monitorado', produtos: [] };
      x.rede.conexao = 'wifi';
      const s = saude(x);
      s.discos = [
        {
          nome: 'Disco 0',
          falhaPrevista: true,
          temperaturaC: 70,
          horasLigado: 50000,
          desgastePercent: null,
        },
      ];
      s.falhas30d = { telasAzuis: 6, desligamentosInesperados: 4, errosDisco: 80, travamentos: 20 };
      s.windows = {
        ultimaAtualizacao: '2024-01-01',
        reinicioPendente: true,
        ativado: false,
        firewallLigado: false,
        bitlocker: 'desligado',
      };
      s.uso = {
        diasLigado: 90,
        memoriaUsoPercent: 95,
        inicializacao: Array.from({ length: 20 }, (_, n) => `P${n}`),
      };
    });
    const r = nota(pior);
    const codigos = r.motivos.map((m) => m.codigo);
    for (const esperado of [
      'disco_falhando',
      'processador_muito_antigo',
      'disco_hd',
      'erros_de_disco',
      'memoria_ddr3',
      'video_sem_driver',
      'windows_nao_ativado',
      'firewall_desligado',
      'disco_quente',
      'disco_muitas_horas',
      'travamentos',
      'sem_reiniciar',
      'reinicio_pendente',
      'muitos_na_inicializacao',
      'wifi_em_desktop',
      'memoria_quase_cheia',
      'bitlocker_desligado',
      'sem_atualizacao',
      'antivirus_ausente',
      'telas_azuis',
    ]) {
      expect(codigos, esperado).toContain(esperado);
    }
    expect(r.nota).toBe(0);
    expect(r.faixa).toBe('cuidado');
    const pontos = r.motivos.map((m) => m.pontos);
    expect([...pontos].sort((a, b) => b - a)).toEqual(pontos);
    // Every reason says what is wrong and what to do, in Portuguese.
    for (const m of r.motivos) {
      expect(m.texto.length, m.codigo).toBeGreaterThan(10);
      expect(m.sugestao.length, m.codigo).toBeGreaterThan(5);
      expect(typeof m.orcavel, m.codigo).toBe('boolean');
    }
    // No code twice.
    expect(new Set(codigos).size).toBe(codigos.length);
  });

  it('o que o agente antigo não mandou não derruba nem inventa motivo', () => {
    const i = boa();
    delete (i as { saude?: unknown }).saude;
    delete (i.hardware as { gpus?: unknown }).gpus;
    delete (i.hardware as { memoriaModulos?: unknown }).memoriaModulos;
    expect(nota(i).nota).toBe(100);
    expect(nota(i).motivos).toEqual([]);
  });
});
