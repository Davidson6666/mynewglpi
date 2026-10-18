import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apagarRascunho,
  CAMPOS_VAZIOS,
  chaveAoAlterar,
  chaveRascunho,
  encerrarRascunho,
  EVENTO_SAIDA_RASCUNHO,
  gerarChaveEnvio,
  lerRascunho,
  lerRascunhoGuardado,
  salvarRascunho,
  temRascunhoVivo,
  VALIDADE_RASCUNHO_MS,
  type ArmazemRascunho,
  type CamposRascunho,
} from './rascunho';

const HORA = 3_600_000;
const INICIO = Date.parse('2026-10-17T09:00:00-03:00');

/** In-memory Storage with the three methods the module uses. */
function armazemFalso() {
  const dados = new Map<string, string>();
  const armazem: ArmazemRascunho = {
    getItem: (chave) => dados.get(chave) ?? null,
    setItem: (chave, valor) => {
      dados.set(chave, String(valor));
    },
    removeItem: (chave) => {
      dados.delete(chave);
    },
  };
  return { armazem, dados };
}

const preenchido: CamposRascunho = {
  ...CAMPOS_VAZIOS,
  maquinaId: '11111111-1111-4111-8111-111111111111',
  urgencia: 'alta',
  titulo: 'Sem internet no financeiro',
  descricao: 'Parou depois da queda de energia.',
  contatoRetorno: '(11) 3333-4444 ramal 22',
};

const ANA = 'usuario-ana';
const BRUNO = 'usuario-bruno';

describe('rascunho do chamado', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(INICIO);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('salva e restaura os campos', () => {
    const { armazem } = armazemFalso();
    expect(salvarRascunho(ANA, preenchido, INICIO, armazem)).toBe(true);
    expect(lerRascunho(ANA, INICIO + HORA, armazem)).toEqual(preenchido);
  });

  it('as 24 horas contam a partir do PRIMEIRO salvamento: editar não estende o prazo', () => {
    const { armazem, dados } = armazemFalso();
    salvarRascunho(ANA, preenchido, INICIO, armazem);
    // Edits at 10 h and at 23 h do not move the start of the window.
    salvarRascunho(ANA, { ...preenchido, titulo: 'editado às 10h' }, INICIO + 10 * HORA, armazem);
    salvarRascunho(ANA, { ...preenchido, titulo: 'editado às 23h' }, INICIO + 23 * HORA, armazem);
    expect(lerRascunho(ANA, INICIO + 23 * HORA, armazem)?.titulo).toBe('editado às 23h');
    const guardado = JSON.parse(dados.get(chaveRascunho(ANA)) ?? '{}') as { iniciadoEm: number };
    expect(guardado.iniciadoEm).toBe(INICIO);
    // 24 h after the FIRST save the draft is gone, although it was edited an hour earlier.
    expect(lerRascunho(ANA, INICIO + VALIDADE_RASCUNHO_MS, armazem)).toBeNull();
    expect(dados.has(chaveRascunho(ANA))).toBe(false);
  });

  it('depois de expirar, escrever de novo abre uma nova janela de 24 horas', () => {
    const { armazem, dados } = armazemFalso();
    salvarRascunho(ANA, preenchido, INICIO, armazem);
    const depois = INICIO + 30 * HORA;
    // The old text is gone; what is typed now starts a fresh draft.
    salvarRascunho(ANA, { ...CAMPOS_VAZIOS, titulo: 'novo texto' }, depois, armazem);
    const guardado = JSON.parse(dados.get(chaveRascunho(ANA)) ?? '{}') as {
      iniciadoEm: number;
      campos: CamposRascunho;
    };
    expect(guardado.iniciadoEm).toBe(depois);
    expect(guardado.campos.descricao).toBe('');
    expect(lerRascunho(ANA, depois + 23 * HORA, armazem)?.titulo).toBe('novo texto');
    expect(lerRascunho(ANA, depois + 24 * HORA, armazem)).toBeNull();
  });

  it('um rascunho no formato antigo (sem iniciadoEm) é descartado', () => {
    const { armazem, dados } = armazemFalso();
    dados.set(chaveRascunho(ANA), JSON.stringify({ salvoEm: INICIO, campos: preenchido }));
    expect(lerRascunho(ANA, INICIO + HORA, armazem)).toBeNull();
    expect(dados.has(chaveRascunho(ANA))).toBe(false);
  });

  it('sair avisa o formulário aberto (que cancela o salvamento pendente) e apaga o rascunho', () => {
    const { armazem } = armazemFalso();
    const alvo = new EventTarget();
    let avisos = 0;
    alvo.addEventListener(EVENTO_SAIDA_RASCUNHO, () => {
      avisos += 1;
      // At the moment of the notice the draft still exists: the form must stop first.
      expect(lerRascunho(ANA, INICIO, armazem)).not.toBeNull();
    });
    salvarRascunho(ANA, preenchido, INICIO, armazem);
    encerrarRascunho(ANA, armazem, alvo);
    expect(avisos).toBe(1);
    expect(lerRascunho(ANA, INICIO, armazem)).toBeNull();
  });

  it('usa o relógio do sistema quando nenhuma data é passada', () => {
    const { armazem } = armazemFalso();
    salvarRascunho(ANA, preenchido, Date.now(), armazem);
    vi.setSystemTime(INICIO + 2 * HORA);
    expect(lerRascunho(ANA, Date.now(), armazem)).toEqual(preenchido);
  });

  it('grava só os sete campos de texto, nunca outra coisa', () => {
    const { armazem, dados } = armazemFalso();
    const comExtra = { ...preenchido, arquivo: 'segredo' } as CamposRascunho;
    salvarRascunho(ANA, comExtra, INICIO, armazem);
    const guardado = JSON.parse(dados.get(chaveRascunho(ANA)) ?? '{}') as {
      campos: Record<string, unknown>;
    };
    expect(Object.keys(guardado.campos).sort()).toEqual(Object.keys(CAMPOS_VAZIOS).sort());
    expect(JSON.stringify(guardado)).not.toContain('segredo');
  });

  it('restaura com 23 h 59 min 59 s e apaga exatamente às 24 h', () => {
    const { armazem, dados } = armazemFalso();
    salvarRascunho(ANA, preenchido, INICIO, armazem);

    expect(lerRascunho(ANA, INICIO + VALIDADE_RASCUNHO_MS - 1, armazem)).toEqual(preenchido);
    expect(dados.has(chaveRascunho(ANA))).toBe(true);

    expect(lerRascunho(ANA, INICIO + VALIDADE_RASCUNHO_MS, armazem)).toBeNull();
    expect(dados.has(chaveRascunho(ANA))).toBe(false);
  });

  it('um novo salvamento troca o texto mas NÃO renova a data (30 h depois o rascunho já não existe)', () => {
    const { armazem } = armazemFalso();
    salvarRascunho(ANA, preenchido, INICIO, armazem);
    salvarRascunho(ANA, { ...preenchido, titulo: 'Outro título' }, INICIO + 20 * HORA, armazem);
    expect(lerRascunho(ANA, INICIO + 21 * HORA, armazem)?.titulo).toBe('Outro título');
    expect(lerRascunho(ANA, INICIO + 30 * HORA, armazem)).toBeNull();
  });

  it('formulário sem nada digitado não deixa rascunho', () => {
    const { armazem, dados } = armazemFalso();
    salvarRascunho(ANA, preenchido, INICIO, armazem);
    expect(salvarRascunho(ANA, { ...CAMPOS_VAZIOS, titulo: '   ' }, INICIO, armazem)).toBe(false);
    expect(dados.has(chaveRascunho(ANA))).toBe(false);
  });

  it('apaga o rascunho do usuário sem tocar nos outros', () => {
    const { armazem, dados } = armazemFalso();
    salvarRascunho(ANA, preenchido, INICIO, armazem);
    salvarRascunho(BRUNO, preenchido, INICIO, armazem);
    apagarRascunho(ANA, armazem);
    expect(lerRascunho(ANA, INICIO, armazem)).toBeNull();
    expect(lerRascunho(BRUNO, INICIO, armazem)).toEqual(preenchido);
    expect(dados.has(chaveRascunho(ANA))).toBe(false);
  });

  it('um rascunho pertence a um só usuário', () => {
    const { armazem } = armazemFalso();
    salvarRascunho(ANA, preenchido, INICIO, armazem);
    expect(lerRascunho(BRUNO, INICIO, armazem)).toBeNull();
    expect(lerRascunho(ANA, INICIO, armazem)).toEqual(preenchido);
  });

  it('JSON corrompido é descartado sem quebrar', () => {
    const { armazem, dados } = armazemFalso();
    dados.set(chaveRascunho(ANA), '{isto não é json');
    expect(lerRascunho(ANA, INICIO, armazem)).toBeNull();
    expect(dados.has(chaveRascunho(ANA))).toBe(false);
  });

  it('formato inesperado é descartado', () => {
    const { armazem, dados } = armazemFalso();
    const chave = chaveRascunho(ANA);
    const formatosRuins = [
      'null',
      '42',
      JSON.stringify({ iniciadoEm: 'ontem', campos: preenchido }),
      JSON.stringify({ iniciadoEm: INICIO, campos: { titulo: 'so isto' } }),
      JSON.stringify({ iniciadoEm: INICIO, campos: { ...preenchido, urgencia: 3 } }),
    ];
    for (const bruto of formatosRuins) {
      dados.set(chave, bruto);
      expect(lerRascunho(ANA, INICIO, armazem), bruto).toBeNull();
      expect(dados.has(chave), bruto).toBe(false);
    }
  });

  it('data no futuro é descartada', () => {
    const { armazem } = armazemFalso();
    salvarRascunho(ANA, preenchido, INICIO + HORA, armazem);
    expect(lerRascunho(ANA, INICIO, armazem)).toBeNull();
  });

  it('armazenamento que lança exceção não quebra o formulário', () => {
    const quebrado: ArmazemRascunho = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(salvarRascunho(ANA, preenchido, INICIO, quebrado)).toBe(false);
    expect(lerRascunho(ANA, INICIO, quebrado)).toBeNull();
    expect(() => apagarRascunho(ANA, quebrado)).not.toThrow();
  });

  it('sem armazenamento nenhum (null) o formulário segue funcionando', () => {
    expect(salvarRascunho(ANA, preenchido, INICIO, null)).toBe(false);
    expect(lerRascunho(ANA, INICIO, null)).toBeNull();
    expect(() => apagarRascunho(ANA, null)).not.toThrow();
  });
});

describe('chave de envio do chamado (passo 12)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(INICIO);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('é criada uma vez, na primeira alteração, e depois sempre reaproveitada', () => {
    const primeira = chaveAoAlterar(null);
    expect(primeira).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    // Every later change (and every retry) keeps the same key.
    expect(chaveAoAlterar(primeira)).toBe(primeira);
    expect(chaveAoAlterar(primeira)).toBe(primeira);
    expect(chaveAoAlterar(null)).not.toBe(primeira);
  });

  it('sobrevive a recarregar enquanto o rascunho vive, junto com os campos', () => {
    const { armazem } = armazemFalso();
    const chave = gerarChaveEnvio();
    salvarRascunho(ANA, preenchido, INICIO, armazem, chave);
    salvarRascunho(ANA, { ...preenchido, titulo: 'outro' }, INICIO + 5 * HORA, armazem, chave);
    const restaurado = lerRascunhoGuardado(ANA, INICIO + 6 * HORA, armazem);
    expect(restaurado?.chaveEnvio).toBe(chave);
    expect(restaurado?.campos.titulo).toBe('outro');
  });

  it('um salvamento que não informa a chave não a apaga', () => {
    const { armazem } = armazemFalso();
    const chave = gerarChaveEnvio();
    salvarRascunho(ANA, preenchido, INICIO, armazem, chave);
    salvarRascunho(ANA, { ...preenchido, descricao: 'mais texto' }, INICIO + HORA, armazem);
    expect(lerRascunhoGuardado(ANA, INICIO + HORA, armazem)?.chaveEnvio).toBe(chave);
  });

  it('expirado o rascunho, a chave some e o próximo envio usa outra', () => {
    const { armazem } = armazemFalso();
    const chave = gerarChaveEnvio();
    salvarRascunho(ANA, preenchido, INICIO, armazem, chave);
    expect(temRascunhoVivo(ANA, INICIO + VALIDADE_RASCUNHO_MS, armazem)).toBe(false);
    expect(lerRascunhoGuardado(ANA, INICIO + VALIDADE_RASCUNHO_MS, armazem)).toBeNull();
    salvarRascunho(ANA, preenchido, INICIO + VALIDADE_RASCUNHO_MS, armazem, gerarChaveEnvio());
    expect(lerRascunhoGuardado(ANA, INICIO + VALIDADE_RASCUNHO_MS, armazem)?.chaveEnvio).not.toBe(
      chave,
    );
  });

  it('enviado ou saído (rascunho apagado), a chave não volta', () => {
    const { armazem } = armazemFalso();
    const chave = gerarChaveEnvio();
    salvarRascunho(ANA, preenchido, INICIO, armazem, chave);
    apagarRascunho(ANA, armazem);
    expect(lerRascunhoGuardado(ANA, INICIO, armazem)).toBeNull();
    salvarRascunho(ANA, preenchido, INICIO, armazem);
    expect(lerRascunhoGuardado(ANA, INICIO, armazem)?.chaveEnvio).toBeNull();
  });

  it('a chave pertence ao usuário do rascunho', () => {
    const { armazem } = armazemFalso();
    salvarRascunho(ANA, preenchido, INICIO, armazem, gerarChaveEnvio());
    expect(lerRascunhoGuardado(BRUNO, INICIO, armazem)).toBeNull();
    salvarRascunho(BRUNO, preenchido, INICIO, armazem);
    expect(lerRascunhoGuardado(BRUNO, INICIO, armazem)?.chaveEnvio).toBeNull();
  });

  it('rascunho com chave que não é uuid é descartado, como os outros formatos ruins', () => {
    const { armazem, dados } = armazemFalso();
    dados.set(
      chaveRascunho(ANA),
      JSON.stringify({ iniciadoEm: INICIO, campos: preenchido, chaveEnvio: 'nao-e-uuid' }),
    );
    expect(lerRascunhoGuardado(ANA, INICIO, armazem)).toBeNull();
    expect(dados.has(chaveRascunho(ANA))).toBe(false);
  });

  it('sem armazenamento, a chave fica só na memória do formulário (o módulo não falha)', () => {
    const chave = gerarChaveEnvio();
    expect(salvarRascunho(ANA, preenchido, INICIO, null, chave)).toBe(false);
    expect(lerRascunhoGuardado(ANA, INICIO, null)).toBeNull();
    expect(chaveAoAlterar(chave)).toBe(chave);
  });

  it('gerarChaveEnvio devolve um uuid quando randomUUID não existe (contexto sem https)', () => {
    const cripto = globalThis.crypto;
    const original = Object.getOwnPropertyDescriptor(cripto, 'randomUUID');
    Object.defineProperty(cripto, 'randomUUID', { value: undefined, configurable: true });
    try {
      expect(gerarChaveEnvio()).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    } finally {
      if (original) Object.defineProperty(cripto, 'randomUUID', original);
      else delete (cripto as { randomUUID?: unknown }).randomUUID;
    }
  });
});
