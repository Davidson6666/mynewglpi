import { describe, expect, it } from 'vitest';
import {
  CODIGOS_DE_EVENTO,
  CODIGOS_DE_INSTALACAO,
  CODIGOS_ENVIADOS_PELO_AGENTE,
  RECEITAS,
  descreverErroDoWindows,
  enviarEventosSchema,
  interpretarCodigoDeInstalacao,
  receitaDoCodigo,
} from './diagnostico.js';

describe('o catálogo de receitas', () => {
  it('todo código de evento e todo passo do instalador têm receita completa', () => {
    for (const c of [...CODIGOS_DE_EVENTO, ...CODIGOS_DE_INSTALACAO]) {
      const r = RECEITAS[c];
      expect(r, c).toBeDefined();
      expect(r!.codigo).toBe(c);
      expect(r!.titulo.length, c).toBeGreaterThan(5);
      expect(r!.causa.length, c).toBeGreaterThan(20);
      expect(r!.passos.length, c).toBeGreaterThan(0);
      for (const p of r!.passos) expect(p.fazer.length, c).toBeGreaterThan(5);
      expect(r!.seNaoResolver.length, c).toBeGreaterThan(10);
      expect(['info', 'aviso', 'erro']).toContain(r!.nivel);
      expect(typeof r!.validada).toBe('boolean');
    }
  });

  it('os códigos de evento são letras maiúsculas e _, até 40; os do instalador são minúsculas e _', () => {
    for (const c of CODIGOS_DE_EVENTO) expect(c).toMatch(/^[A-Z][A-Z_]{2,39}$/);
    for (const c of CODIGOS_DE_INSTALACAO) expect(c).toMatch(/^[a-z][a-z_]{1,39}$/);
  });

  it('o agente só manda os códigos que ele mesmo gera, nunca os do servidor', () => {
    expect(CODIGOS_ENVIADOS_PELO_AGENTE as readonly string[]).not.toContain(
      'MAQUINA_AGUARDA_APROVACAO',
    );
    for (const c of CODIGOS_ENVIADOS_PELO_AGENTE)
      expect(CODIGOS_DE_EVENTO as readonly string[]).toContain(c);
  });

  it('a receita do WMI traz os comandos de verificação e conserto, com o nome do serviço do agente', () => {
    const r = RECEITAS.COLETA_WMI_INDISPONIVEL!;
    const texto = r.passos.map((p) => p.fazer).join(' ');
    expect(texto).toMatch(/Winmgmt/);
    expect(texto).toMatch(/winmgmt \/verifyrepository/);
    expect(texto).toMatch(/CybertecAgente/);
    expect(r.validada).toBe(true);
  });

  it('receita não validada é marcada assim, e código desconhecido não tem receita', () => {
    expect(RECEITAS.CERTIFICADO_DESCONHECIDO!.validada).toBe(false);
    expect(receitaDoCodigo('NAO_EXISTE')).toBeNull();
    expect(receitaDoCodigo('COLETA_FALHOU')?.codigo).toBe('COLETA_FALHOU');
  });
});

describe('o código que o instalador mostra', () => {
  it('lê o passo e o número do Windows, ignorando maiúsculas e espaços', () => {
    expect(interpretarCodigoDeInstalacao('gravar_endereco-5')).toEqual({
      passo: 'gravar_endereco',
      erro: 5,
    });
    expect(interpretarCodigoDeInstalacao('  Criar_Servico-1073 ')).toEqual({
      passo: 'criar_servico',
      erro: 1073,
    });
    expect(interpretarCodigoDeInstalacao('copiar')).toEqual({ passo: 'copiar', erro: null });
    expect(interpretarCodigoDeInstalacao('geral')).toEqual({ passo: 'geral', erro: null });
  });

  it('recusa o que não é código do instalador', () => {
    for (const ruim of [
      '',
      'passo_que_nao_existe',
      'copiar-',
      'copiar-abc',
      'copiar-99999999999',
      '../../etc',
      'copiar; drop',
    ]) {
      expect(interpretarCodigoDeInstalacao(ruim), ruim).toBeNull();
    }
  });

  it('traduz os números do Windows mais comuns e diz "sem tradução" para os outros', () => {
    expect(descreverErroDoWindows(5)).toMatch(/acesso negado/i);
    expect(descreverErroDoWindows(112)).toMatch(/espaço/i);
    expect(descreverErroDoWindows(1072)).toMatch(/reinici/i);
    expect(descreverErroDoWindows(424242)).toBeNull();
  });

  it('todo passo do instalador existente tem receita pelo código do passo', () => {
    for (const p of [
      'gravar_endereco',
      'criar_servico',
      'gerenciador',
      'copiar',
      'iniciar',
      'nao_subiu',
      'geral',
    ]) {
      expect(receitaDoCodigo(p), p).not.toBeNull();
    }
  });
});

describe('o lote de eventos do agente', () => {
  const ok = { codigo: 'COLETA_FALHOU', ocorridoEm: '2026-11-15T12:00:00Z' };

  it('aceita de 1 a 100 eventos com código conhecido e data', () => {
    expect(enviarEventosSchema.safeParse({ eventos: [ok] }).success).toBe(true);
    expect(
      enviarEventosSchema.safeParse({ eventos: Array.from({ length: 100 }, () => ok) }).success,
    ).toBe(true);
    expect(enviarEventosSchema.safeParse({ eventos: [] }).success).toBe(false);
    expect(
      enviarEventosSchema.safeParse({ eventos: Array.from({ length: 101 }, () => ok) }).success,
    ).toBe(false);
  });

  it('recusa código desconhecido, código do servidor, texto extra e data que não é um instante', () => {
    expect(
      enviarEventosSchema.safeParse({ eventos: [{ ...ok, codigo: 'QUALQUER' }] }).success,
    ).toBe(false);
    expect(
      enviarEventosSchema.safeParse({ eventos: [{ ...ok, codigo: 'MAQUINA_AGUARDA_APROVACAO' }] })
        .success,
    ).toBe(false);
    expect(
      enviarEventosSchema.safeParse({ eventos: [{ ...ok, mensagem: 'C:\\\\Users\\\\x' }] }).success,
    ).toBe(false);
    expect(
      enviarEventosSchema.safeParse({ eventos: [{ ...ok, ocorridoEm: 'ontem' }] }).success,
    ).toBe(false);
    expect(enviarEventosSchema.safeParse({ eventos: [ok], extra: 1 }).success).toBe(false);
  });
});
