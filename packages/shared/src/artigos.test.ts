import { describe, expect, it } from 'vitest';
import {
  alterarArtigoSchema,
  buscaArtigosPortalSchema,
  criarArtigoSchema,
  listarArtigosSchema,
  revisaoVencida,
  trechoDoArtigo,
} from './artigos.js';

describe('criar e alterar um artigo', () => {
  it('limpa o título e guarda o texto como texto simples com quebras de linha', () => {
    const a = criarArtigoSchema.parse({
      titulo: '  Impressora \u0000 não   imprime ',
      corpo: ' Passo 1\r\nPasso 2\u0007\n\n<script>alert(1)</script> ',
    });
    expect(a.titulo).toBe('Impressora não imprime');
    expect(a.corpo).toBe('Passo 1\nPasso 2\n\n<script>alert(1)</script>');
  });
  it('recusa título curto ou comprido, texto grande demais, campo a mais e alteração vazia, em português', () => {
    for (const ruim of [
      { titulo: 'ab', corpo: '' },
      { titulo: 'x'.repeat(121), corpo: '' },
      { titulo: 'Bom título', corpo: 'x'.repeat(20_001) },
      { titulo: 'Bom título', corpo: '', visibilidade: 'publico' },
    ]) {
      const r = criarArtigoSchema.safeParse(ruim);
      expect(r.success, JSON.stringify(ruim).slice(0, 50)).toBe(false);
    }
    const curto = criarArtigoSchema.safeParse({ titulo: 'ab', corpo: '' });
    expect(JSON.stringify(curto.error?.issues)).toContain('pelo menos 3 letras');
    expect(alterarArtigoSchema.safeParse({}).success).toBe(false);
    expect(alterarArtigoSchema.safeParse({ titulo: 'Novo título' }).success).toBe(true);
    // The visibility is never set by an edit: only the publish action changes it.
    expect(alterarArtigoSchema.safeParse({ visibilidade: 'publico' }).success).toBe(false);
  });
});

describe('a busca e a lista', () => {
  it('a busca do portal pede pelo menos 3 letras', () => {
    expect(buscaArtigosPortalSchema.safeParse({ q: 'ab' }).success).toBe(false);
    expect(buscaArtigosPortalSchema.parse({ q: '  impressora  ' }).q).toBe('impressora');
  });
  it('a lista entende os filtros', () => {
    expect(listarArtigosSchema.parse({ paraRevisar: 'true', arquivados: 'false' })).toEqual({
      paraRevisar: true,
      arquivados: false,
    });
    expect(listarArtigosSchema.safeParse({ visibilidade: 'secreto' }).success).toBe(false);
  });
});

describe('revisaoVencida e trechoDoArtigo', () => {
  const agora = new Date('2026-10-27T12:00:00Z');
  it('vence depois de 6 meses sem revisão; sem revisão conta a criação', () => {
    expect(revisaoVencida('2026-05-01T00:00:00Z', '2026-01-01T00:00:00Z', agora)).toBe(false);
    expect(revisaoVencida('2026-04-26T00:00:00Z', '2026-01-01T00:00:00Z', agora)).toBe(true);
    expect(revisaoVencida(null, '2026-09-01T00:00:00Z', agora)).toBe(false);
    expect(revisaoVencida(null, '2026-01-01T00:00:00Z', agora)).toBe(true);
  });
  it('o trecho é uma linha só e termina com reticências quando corta', () => {
    expect(trechoDoArtigo('Linha 1\n\nLinha   2')).toBe('Linha 1 Linha 2');
    const t = trechoDoArtigo('palavra '.repeat(50), 40);
    expect(t.length).toBeLessThanOrEqual(40);
    expect(t.endsWith('…')).toBe(true);
  });
});
