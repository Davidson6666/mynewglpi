import { describe, expect, it } from 'vitest';
import {
  ACOES_QUE_AVISAM,
  ACOES_REMOTAS,
  EXPLICACAO_ACAO_REMOTA,
  NFO_LIMITE_COMPACTADO_BYTES,
  NFO_LIMITE_DESCOMPACTADO_BYTES,
  NFO_RETENCAO_DIAS_PADRAO,
  ROTULO_ACAO_REMOTA,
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
