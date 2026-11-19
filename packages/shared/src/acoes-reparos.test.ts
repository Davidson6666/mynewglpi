import { describe, expect, it } from 'vitest';
import {
  ACOES_COM_ALVO,
  ACOES_EM_LOTE,
  ACOES_QUE_AVISAM,
  ACOES_REMOTAS,
  FRASE_DE_CONFIRMACAO_DESINSTALAR,
  PRAZO_REINICIAR_AGORA_SEGUNDOS,
  PRAZO_REINICIAR_PADRAO_SEGUNDOS,
  EXPLICACAO_ACAO_REMOTA,
  ROTULO_ACAO_REMOTA,
  confirmouADesinstalacao,
  estadoDaAcao,
  minutosSemResposta,
  motivoDeAlvoProtegido,
  pedirAcaoEmLoteSchema,
  pedirAcaoRemotaSchema,
} from './acoes-remotas.js';

// Repairs, service control and uninstall (David, 2026-11-05; docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md).

const NOVAS = [
  'correcao_rapida',
  'correcao_profunda',
  'rede_redefinir',
  'windows_update_buscar',
  'servico_parar',
  'servico_iniciar',
  'servico_reiniciar',
  'programa_desinstalar',
  'medir_temperatura',
] as const;

const pedir = (v: unknown) => pedirAcaoRemotaSchema.safeParse(v);

describe('the new actions are in the catalog', () => {
  it('each one has a code, a label and an explanation in Portuguese', () => {
    for (const a of NOVAS) {
      expect(ACOES_REMOTAS).toContain(a);
      expect(ROTULO_ACAO_REMOTA[a].length).toBeGreaterThan(5);
      expect(EXPLICACAO_ACAO_REMOTA[a].length).toBeGreaterThan(30);
    }
  });

  it('the old ones are still there', () => {
    for (const a of ['impressora_reiniciar', 'reiniciar', 'gerar_nfo', 'renomear_computador']) {
      expect(ACOES_REMOTAS).toContain(a);
    }
  });

  it('the ones that cut the network, stop a service or remove a program ask the technician to confirm', () => {
    for (const a of [
      'rede_redefinir',
      'servico_parar',
      'servico_reiniciar',
      'programa_desinstalar',
    ]) {
      expect(ACOES_QUE_AVISAM, a).toContain(a);
    }
    expect(ACOES_QUE_AVISAM).not.toContain('correcao_rapida');
  });
});

describe('the target (alvo) of service and program actions', () => {
  it('only service, uninstall and tweak actions carry one, and they need it', () => {
    // The two tweak actions (2026-11-19) take the id of a tweak of the catalog: see ajustes.test.ts.
    expect([...ACOES_COM_ALVO].sort()).toEqual(
      [
        'programa_desinstalar',
        'servico_iniciar',
        'servico_parar',
        'servico_reiniciar',
        'ajuste_aplicar',
        'ajuste_desfazer',
      ].sort(),
    );
    expect(pedir({ acao: 'servico_parar', alvo: 'Spooler' }).success).toBe(true);
    expect(pedir({ acao: 'servico_parar' }).success).toBe(false);
    expect(pedir({ acao: 'programa_desinstalar' }).success).toBe(false);
    for (const a of ['correcao_rapida', 'reiniciar', 'gerar_nfo', 'medir_temperatura']) {
      expect(pedir({ acao: a, alvo: 'Spooler' }).success, a).toBe(false);
    }
  });

  it('a service name is plain: letters, digits, dot, underscore and hyphen, up to 80', () => {
    for (const ok of ['Spooler', 'wuauserv', 'MySQL80', 'Fax_1.x-2', 'a'.repeat(80)]) {
      expect(pedir({ acao: 'servico_iniciar', alvo: ok }).success, ok).toBe(true);
    }
    for (const ruim of [
      '',
      'a'.repeat(81),
      'Print Spooler',
      'x;calc',
      'a&b',
      '../x',
      'x\ny',
      '$(id)',
      '"x"',
      'x|y',
    ]) {
      expect(pedir({ acao: 'servico_iniciar', alvo: ruim }).success, JSON.stringify(ruim)).toBe(
        false,
      );
    }
  });

  it('a program name is a plain text up to 200 characters, without control characters', () => {
    expect(pedir({ acao: 'programa_desinstalar', alvo: 'Google Chrome' }).success).toBe(true);
    expect(pedir({ acao: 'programa_desinstalar', alvo: 'Zoom (64-bit) 5.17' }).success).toBe(true);
    expect(pedir({ acao: 'programa_desinstalar', alvo: 'x'.repeat(200) }).success).toBe(true);
    for (const ruim of ['', '   ', 'x'.repeat(201), 'a\u0000b', 'a\nb', 'a\u0007b']) {
      expect(
        pedir({ acao: 'programa_desinstalar', alvo: ruim }).success,
        JSON.stringify(ruim),
      ).toBe(false);
    }
  });

  it('the essential Windows services, the agent and the remote access can never be touched', () => {
    for (const s of [
      'RpcSs',
      'rpcss',
      'DcomLaunch',
      'EventLog',
      'WinDefend',
      'mpssvc',
      'Dnscache',
      'Schedule',
    ]) {
      for (const a of ['servico_parar', 'servico_iniciar', 'servico_reiniciar']) {
        expect(pedir({ acao: a, alvo: s }).success, `${a} ${s}`).toBe(false);
      }
    }
    for (const s of [
      'CybertecAgente',
      'CybertecAtualizador',
      'CybertecExecutor',
      'AnyDesk',
      'anydesk',
    ]) {
      expect(pedir({ acao: 'servico_parar', alvo: s }).success, s).toBe(false);
      expect(motivoDeAlvoProtegido('servico_reiniciar', s)).not.toBeNull();
    }
    // The update service may be restarted, never stopped (David, 2026-11-05).
    expect(pedir({ acao: 'servico_reiniciar', alvo: 'wuauserv' }).success).toBe(true);
    expect(pedir({ acao: 'servico_parar', alvo: 'wuauserv' }).success).toBe(false);
    // An ordinary service is fine.
    expect(motivoDeAlvoProtegido('servico_parar', 'Spooler')).toBeNull();
  });

  it('the agent, the remote access and the antivirus that is part of Windows can never be uninstalled', () => {
    for (const p of [
      'Cybertec Agente',
      'Agente Cybertec 0.19.0',
      'AnyDesk',
      'AnyDesk 8.0',
      'Microsoft Defender',
      'Microsoft Defender Antivirus',
      'Windows Security',
      'Segurança do Windows',
    ]) {
      expect(pedir({ acao: 'programa_desinstalar', alvo: p }).success, p).toBe(false);
    }
    expect(pedir({ acao: 'programa_desinstalar', alvo: 'Google Chrome' }).success).toBe(true);
    expect(pedir({ acao: 'programa_desinstalar', alvo: 'Adobe Reader' }).success).toBe(true);
  });

  it('third-party antivirus CAN be uninstalled (David, 2026-11-06: an Avast that does nothing only takes space)', () => {
    for (const p of [
      'Avast Free Antivirus',
      'AVG AntiVirus Free',
      'Kaspersky Endpoint Security',
      'ESET Security',
      'Bitdefender Total Security',
      'McAfee LiveSafe',
      'Norton 360',
      'Avira Free Security',
      'Sophos Home',
      'Malwarebytes',
      'Trend Micro Maximum Security',
      'Panda Dome',
      'F-Secure SAFE',
    ]) {
      expect(pedir({ acao: 'programa_desinstalar', alvo: p }).success, p).toBe(true);
      expect(motivoDeAlvoProtegido('programa_desinstalar', p), p).toBeNull();
    }
  });

  it('the confirmation is the sentence "sim quero desinstalar", however it is capitalised or spaced', () => {
    expect(FRASE_DE_CONFIRMACAO_DESINSTALAR).toBe('sim quero desinstalar');
    for (const ok of [
      'sim quero desinstalar',
      'Sim quero desinstalar',
      '  SIM  QUERO   DESINSTALAR  ',
      'sim quero desinstalar\n',
    ]) {
      expect(confirmouADesinstalacao(ok), JSON.stringify(ok)).toBe(true);
    }
    for (const ruim of [
      '',
      'sim',
      'sim quero',
      'quero desinstalar',
      'sim quero desinstalar tudo',
      'sim, quero desinstalar',
      'simquerodesinstalar',
      'nao quero desinstalar',
      'sim quero instalar',
    ]) {
      expect(confirmouADesinstalacao(ruim), JSON.stringify(ruim)).toBe(false);
    }
  });

  it('a refusal says why, in Portuguese', () => {
    const r = pedir({ acao: 'servico_parar', alvo: 'RpcSs' });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/essencial|protegid/i);
  });
});

describe('the batch', () => {
  it('carries the repairs, the update scan, the temperature and the msinfo32 file', () => {
    expect([...ACOES_EM_LOTE].sort()).toEqual(
      [
        'correcao_profunda',
        'correcao_rapida',
        'gerar_nfo',
        'medir_temperatura',
        'papel_de_parede_aplicar',
        'windows_update_buscar',
      ].sort(),
    );
    const ids = ['3f2b6a40-6b0c-4b3e-9f51-1c2d3e4f5a6b'];
    for (const a of ACOES_EM_LOTE) {
      // The wallpaper batch also carries the image and the style (its own tests are in papel-de-parede.test.ts).
      const extra =
        a === 'papel_de_parede_aplicar'
          ? { imagemId: '5b8f3c6e-3f0a-4c6b-9d3e-1a2b3c4d5e6f', estilo: 'preencher' }
          : {};
      expect(
        pedirAcaoEmLoteSchema.safeParse({ acao: a, maquinaIds: ids, ...extra }).success,
        a,
      ).toBe(true);
    }
  });

  it('never carries a restart, a rename, a network reset, a service or an uninstall', () => {
    const ids = ['3f2b6a40-6b0c-4b3e-9f51-1c2d3e4f5a6b'];
    for (const a of [
      'reiniciar',
      'renomear_computador',
      'rede_redefinir',
      'servico_parar',
      'servico_iniciar',
      'servico_reiniciar',
      'programa_desinstalar',
    ]) {
      expect(pedirAcaoEmLoteSchema.safeParse({ acao: a, maquinaIds: ids }).success, a).toBe(false);
    }
  });
});

describe('the deep repair has its own wait', () => {
  it('the server does not call a deep repair lost after the usual 15 minutes', () => {
    expect(minutosSemResposta('correcao_profunda')).toBe(75);
    expect(minutosSemResposta('limpar_temporarios')).toBe(15);
    const pedidaEm = new Date('2026-11-05T10:00:00Z');
    const linha = {
      expiraEm: new Date('2026-11-05T10:10:00Z'),
      entregueEm: new Date('2026-11-05T10:00:05Z'),
      concluidaEm: null,
      resultado: null,
      pedidaEm,
    };
    const quarentaMin = new Date('2026-11-05T10:40:00Z');
    expect(estadoDaAcao({ ...linha, acao: 'correcao_profunda' }, quarentaMin)).toBe('em_execucao');
    expect(estadoDaAcao({ ...linha, acao: 'limpar_temporarios' }, quarentaMin)).toBe(
      'sem_resposta',
    );
    expect(estadoDaAcao(linha, quarentaMin)).toBe('sem_resposta');
    expect(
      estadoDaAcao({ ...linha, acao: 'correcao_profunda' }, new Date('2026-11-05T11:30:00Z')),
    ).toBe('sem_resposta');
  });
});

describe('reiniciar agora, sem aviso (David, 2026-11-06)', () => {
  const pedirAgora = (v: unknown) => pedirAcaoRemotaSchema.safeParse(v);

  it('prazo 0 vale para reiniciar e para renomear com reinício; 59 e 1801 não', () => {
    expect(pedirAgora({ acao: 'reiniciar', prazoSegundos: 0 }).success).toBe(true);
    expect(pedirAgora({ acao: 'reiniciar', prazoSegundos: 60 }).success).toBe(true);
    expect(pedirAgora({ acao: 'reiniciar', prazoSegundos: 1800 }).success).toBe(true);
    for (const ruim of [59, 1, -1, 1801, 0.5]) {
      expect(pedirAgora({ acao: 'reiniciar', prazoSegundos: ruim }).success, String(ruim)).toBe(
        false,
      );
    }
    expect(
      pedirAgora({
        acao: 'renomear_computador',
        nomeNovo: 'PC-1',
        reiniciarDepois: true,
        prazoSegundos: 0,
      }).success,
    ).toBe(true);
  });

  it('sem prazo o padrão continua sendo 5 minutos (é o servidor que preenche)', () => {
    expect(pedirAgora({ acao: 'reiniciar' }).success).toBe(true);
    expect(PRAZO_REINICIAR_PADRAO_SEGUNDOS).toBe(300);
    expect(PRAZO_REINICIAR_AGORA_SEGUNDOS).toBe(0);
  });
});
