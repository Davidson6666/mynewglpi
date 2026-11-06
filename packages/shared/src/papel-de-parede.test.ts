import { describe, expect, it } from 'vitest';
import {
  ACOES_EM_LOTE,
  ACOES_REMOTAS,
  CODIGOS_PAPEL,
  ESTILOS_PAPEL,
  EXPLICACAO_ACAO_REMOTA,
  PAPEL_LIMITE_ENVIO_BYTES,
  PAPEL_LIMITE_GUARDADO_BYTES,
  PAPEL_MAX_ALTURA,
  PAPEL_MAX_LARGURA,
  ROTULO_ACAO_REMOTA,
  ROTULO_CODIGO_PAPEL,
  ROTULO_ESTILO_PAPEL,
  VALORES_DO_ESTILO_PAPEL,
  pedirAcaoEmLoteSchema,
  pedirAcaoRemotaSchema,
} from './acoes-remotas.js';

// The wallpaper actions (David, 2026-11-06; docs/superpowers/specs/2026-11-06-papel-de-parede-design.md).

const IMAGEM = '5b8f3c6e-3f0a-4c6b-9d3e-1a2b3c4d5e6f';
const MAQUINA = '9b2f7a10-1111-4222-8333-444455556666';

describe('as ações novas estão no catálogo', () => {
  it('as duas ações existem e têm rótulo e explicação em português', () => {
    for (const a of ['papel_de_parede_aplicar', 'papel_de_parede_ler'] as const) {
      expect(ACOES_REMOTAS).toContain(a);
      expect(ROTULO_ACAO_REMOTA[a]).toMatch(/papel de parede/i);
      expect(EXPLICACAO_ACAO_REMOTA[a].length).toBeGreaterThan(40);
    }
    expect(EXPLICACAO_ACAO_REMOTA.papel_de_parede_aplicar).toMatch(/quem está logado/i);
  });

  it('só aplicar vai em lote; ler é uma máquina por vez', () => {
    expect(ACOES_EM_LOTE).toContain('papel_de_parede_aplicar');
    expect(ACOES_EM_LOTE as readonly string[]).not.toContain('papel_de_parede_ler');
  });
});

describe('os estilos', () => {
  it('são os cinco, com os valores do Windows', () => {
    expect([...ESTILOS_PAPEL]).toEqual([
      'preencher',
      'ajustar',
      'esticar',
      'lado_a_lado',
      'centralizar',
    ]);
    expect(VALORES_DO_ESTILO_PAPEL).toEqual({
      preencher: { estilo: '10', lado: '0' },
      ajustar: { estilo: '6', lado: '0' },
      esticar: { estilo: '2', lado: '0' },
      lado_a_lado: { estilo: '0', lado: '1' },
      centralizar: { estilo: '0', lado: '0' },
    });
    for (const e of ESTILOS_PAPEL) expect(ROTULO_ESTILO_PAPEL[e].length).toBeGreaterThan(3);
  });

  it('os limites são os aprovados', () => {
    expect(PAPEL_LIMITE_ENVIO_BYTES).toBe(10 * 1024 * 1024);
    expect(PAPEL_LIMITE_GUARDADO_BYTES).toBe(5 * 1024 * 1024);
    expect(PAPEL_MAX_LARGURA).toBe(3840);
    expect(PAPEL_MAX_ALTURA).toBe(2160);
  });

  it('os códigos de resultado têm frase para o técnico', () => {
    expect([...CODIGOS_PAPEL]).toEqual([
      'trocado',
      'ninguem_logado',
      'imagem_invalida',
      'falhou_na_sessao',
      'lido',
    ]);
    for (const c of CODIGOS_PAPEL) expect(ROTULO_CODIGO_PAPEL[c].length).toBeGreaterThan(5);
  });
});

describe('pedir a ação de uma máquina', () => {
  it('aplicar exige a imagem e o estilo, em português', () => {
    const r = pedirAcaoRemotaSchema.safeParse({ acao: 'papel_de_parede_aplicar' });
    expect(r.success).toBe(false);
    const mensagens = r.success ? [] : r.error.issues.map((i) => i.message).join(' | ');
    expect(mensagens).toMatch(/imagem/i);
    expect(mensagens).toMatch(/jeito|estilo|ocupa/i);
    expect(
      pedirAcaoRemotaSchema.safeParse({ acao: 'papel_de_parede_aplicar', imagemId: IMAGEM })
        .success,
    ).toBe(false);
    expect(
      pedirAcaoRemotaSchema.safeParse({ acao: 'papel_de_parede_aplicar', estilo: 'preencher' })
        .success,
    ).toBe(false);
  });

  it('aplicar com imagem e estilo da lista passa; estilo fora da lista não', () => {
    expect(
      pedirAcaoRemotaSchema.safeParse({
        acao: 'papel_de_parede_aplicar',
        imagemId: IMAGEM,
        estilo: 'preencher',
      }).success,
    ).toBe(true);
    expect(
      pedirAcaoRemotaSchema.safeParse({
        acao: 'papel_de_parede_aplicar',
        imagemId: IMAGEM,
        estilo: 'girar',
      }).success,
    ).toBe(false);
    expect(
      pedirAcaoRemotaSchema.safeParse({
        acao: 'papel_de_parede_aplicar',
        imagemId: 'nao-e-uuid',
        estilo: 'preencher',
      }).success,
    ).toBe(false);
  });

  it('ler passa sem parâmetro e recusa imagem ou estilo', () => {
    expect(pedirAcaoRemotaSchema.safeParse({ acao: 'papel_de_parede_ler' }).success).toBe(true);
    expect(
      pedirAcaoRemotaSchema.safeParse({ acao: 'papel_de_parede_ler', imagemId: IMAGEM }).success,
    ).toBe(false);
    expect(
      pedirAcaoRemotaSchema.safeParse({ acao: 'papel_de_parede_ler', estilo: 'preencher' }).success,
    ).toBe(false);
  });

  it('imagem e estilo não valem para as outras ações', () => {
    expect(
      pedirAcaoRemotaSchema.safeParse({ acao: 'rede_limpar_dns', imagemId: IMAGEM }).success,
    ).toBe(false);
    expect(
      pedirAcaoRemotaSchema.safeParse({ acao: 'reiniciar', estilo: 'preencher' }).success,
    ).toBe(false);
  });
});

describe('pedir em lote', () => {
  it('aplicar em lote leva imagem e estilo; sem eles é recusado', () => {
    expect(
      pedirAcaoEmLoteSchema.safeParse({
        acao: 'papel_de_parede_aplicar',
        maquinaIds: [MAQUINA],
        imagemId: IMAGEM,
        estilo: 'ajustar',
      }).success,
    ).toBe(true);
    expect(
      pedirAcaoEmLoteSchema.safeParse({ acao: 'papel_de_parede_aplicar', maquinaIds: [MAQUINA] })
        .success,
    ).toBe(false);
  });

  it('ler não pode ir em lote, e os outros lotes não aceitam imagem', () => {
    expect(
      pedirAcaoEmLoteSchema.safeParse({ acao: 'papel_de_parede_ler', maquinaIds: [MAQUINA] })
        .success,
    ).toBe(false);
    expect(
      pedirAcaoEmLoteSchema.safeParse({
        acao: 'gerar_nfo',
        maquinaIds: [MAQUINA],
        imagemId: IMAGEM,
        estilo: 'preencher',
      }).success,
    ).toBe(false);
    expect(
      pedirAcaoEmLoteSchema.safeParse({ acao: 'gerar_nfo', maquinaIds: [MAQUINA] }).success,
    ).toBe(true);
  });
});
