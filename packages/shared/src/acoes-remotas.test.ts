import { describe, expect, it } from 'vitest';
import {
  ACOES_QUE_AVISAM,
  ACOES_REMOTAS,
  EXPLICACAO_ACAO_REMOTA,
  NFO_LIMITE_COMPACTADO_BYTES,
  NFO_LIMITE_DESCOMPACTADO_BYTES,
  NFO_RETENCAO_DIAS_PADRAO,
  ROTULO_ACAO_REMOTA,
  pedirAcaoEmLoteSchema,
  pedirAcaoRemotaSchema,
} from './acoes-remotas.js';
import { PERMISSOES, permissoesEfetivas } from './permissoes.js';

describe('the msinfo32 action (gerar_nfo)', () => {
  it('is in the catalog, with a label and an explanation in Portuguese', () => {
    expect(ACOES_REMOTAS).toContain('gerar_nfo');
    expect(ROTULO_ACAO_REMOTA.gerar_nfo).toBe('Gerar arquivo msinfo32 (.nfo)');
    const texto = EXPLICACAO_ACAO_REMOTA.gerar_nfo;
    expect(texto).toMatch(/msinfo32/);
    expect(texto).toMatch(/minutos/);
    // The technician must read what the file carries before asking for it.
    for (const palavra of ['programas', 'variáveis de ambiente', 'nomes de usuários'])
      expect(texto, palavra).toContain(palavra);
  });

  it('does not warn the person at the machine and takes no warning time', () => {
    expect(ACOES_QUE_AVISAM).not.toContain('gerar_nfo');
    expect(pedirAcaoRemotaSchema.safeParse({ acao: 'gerar_nfo' }).success).toBe(true);
  });

  it('has limits: 64 MB compressed, 256 MB expanded, 90 days (provisional)', () => {
    expect(NFO_LIMITE_COMPACTADO_BYTES).toBe(64 * 1024 * 1024);
    expect(NFO_LIMITE_DESCOMPACTADO_BYTES).toBe(256 * 1024 * 1024);
    expect(NFO_RETENCAO_DIAS_PADRAO).toBe(90);
  });
});

describe('the permission baixar_nfo', () => {
  it('exists and goes to admin and manager only, never to a technician or a customer', () => {
    expect(PERMISSOES).toContain('baixar_nfo');
    for (const perfil of ['admin', 'gestor'] as const)
      expect(permissoesEfetivas([perfil]), perfil).toContain('baixar_nfo');
    for (const perfil of ['tecnico', 'tecnico_amplo', 'cliente'] as const)
      expect(permissoesEfetivas([perfil]), perfil).not.toContain('baixar_nfo');
  });
});

describe('renaming the computer (renomear_computador)', () => {
  const pedir = (corpo: object) => pedirAcaoRemotaSchema.safeParse(corpo);

  it('is in the catalog with a label and an explanation that says the name only applies after a restart', () => {
    expect(ACOES_REMOTAS).toContain('renomear_computador');
    expect(ROTULO_ACAO_REMOTA.renomear_computador).toBe('Renomear o computador');
    const texto = EXPLICACAO_ACAO_REMOTA.renomear_computador;
    expect(texto).toMatch(/reinici/i);
    expect(texto).toMatch(/domínio/i);
  });

  it('needs a valid new name, and only this action takes it', () => {
    expect(pedir({ acao: 'renomear_computador' }).success).toBe(false);
    expect(pedir({ acao: 'renomear_computador', nomeNovo: 'VENDAS-01' }).success).toBe(true);
    expect(pedir({ acao: 'gerar_nfo', nomeNovo: 'VENDAS-01' }).success).toBe(false);
    expect(pedir({ acao: 'reiniciar', reiniciarDepois: true }).success).toBe(false);
    expect(pedir({ acao: 'gerar_nfo', atualizarNomeSistema: true }).success).toBe(false);
  });

  it('refuses names the Windows would refuse or that could carry anything but a name', () => {
    const ruins = [
      '',
      ' ',
      'A'.repeat(16),
      '12345',
      '-VENDAS',
      'VENDAS-',
      'VENDAS 01',
      'VENDAS_01',
      'VÉNDAS',
      'VENDAS.local',
      'PC;calc',
      'PC&dir',
      'PC"x',
      '../x',
      'a\nb',
    ];
    for (const nomeNovo of ruins)
      expect(pedir({ acao: 'renomear_computador', nomeNovo }).success, nomeNovo).toBe(false);
    for (const nomeNovo of ['A', 'PC-1', 'vendas', 'VENDAS-01', 'A'.repeat(15), 'a1b2'])
      expect(pedir({ acao: 'renomear_computador', nomeNovo }).success, nomeNovo).toBe(true);
  });

  it('accepts the two options as true or false and nothing else', () => {
    const base = { acao: 'renomear_computador', nomeNovo: 'VENDAS-01' };
    expect(pedir({ ...base, reiniciarDepois: true, atualizarNomeSistema: true }).success).toBe(
      true,
    );
    expect(pedir({ ...base, reiniciarDepois: false, atualizarNomeSistema: false }).success).toBe(
      true,
    );
    expect(pedir({ ...base, reiniciarDepois: 'sim' }).success).toBe(false);
  });

  it('warns the person at the machine only when the restart is asked (the screen decides), never in the batch', () => {
    expect(ACOES_QUE_AVISAM).toContain('renomear_computador');
    expect(
      pedirAcaoEmLoteSchema.safeParse({ acao: 'renomear_computador', maquinaIds: [] }).success,
    ).toBe(false);
  });
});
