// Upload pipeline before storage (docs/etapa-4.md): size, type by content, metadata removal.
// The malware scan runs afterwards, in the verification job, on the stored (clean) file.
import { LIMITES_ANEXO, type TipoMimeAnexo } from '@glpi/shared';
import { limparImagem } from './imagem.js';
import { verificarPdf, type MotivoRecusaPdf } from './pdf.js';
import { detectarTipo } from './tipo.js';

export type MotivoRecusa =
  | 'anexo_grande_demais'
  | 'anexo_vazio'
  | 'tipo_nao_permitido'
  | 'imagem_invalida'
  | MotivoRecusaPdf;

export type AnexoPreparado =
  | { ok: true; conteudo: Buffer; tipo: TipoMimeAnexo; nome: string }
  | { ok: false; motivo: MotivoRecusa };

/** Messages for people (pt-BR), without technical codes. */
export const MENSAGEM_RECUSA: Record<MotivoRecusa, string> = {
  anexo_grande_demais: 'O arquivo passa de 10 MB.',
  anexo_vazio: 'O arquivo está vazio.',
  tipo_nao_permitido: 'Envie uma imagem (JPEG, PNG ou WEBP) ou um PDF.',
  imagem_invalida: 'Não foi possível abrir a imagem. Tente salvar de novo e reenviar.',
  pdf_criptografado: 'PDF protegido por senha não é aceito.',
  pdf_javascript: 'Este PDF tem conteúdo programável e não é aceito por segurança.',
  pdf_acao_automatica: 'Este PDF executa ações automáticas e não é aceito por segurança.',
  pdf_arquivo_embutido: 'Este PDF tem arquivos dentro dele e não é aceito por segurança.',
  pdf_formulario: 'PDF com formulário preenchível não é aceito. Imprima em PDF e envie de novo.',
  pdf_nao_inspecionavel: 'Não foi possível verificar este PDF. Imprima em PDF e envie de novo.',
  pdf_metadados:
    'Não foi possível remover os dados internos deste PDF. Imprima em PDF e envie de novo.',
};

/**
 * Display name only: the last path segment, without control characters, at most 255
 * characters. Never used for storage.
 */
export function nomeExibicao(nome: string): string {
  const base = nome.split(/[/\\]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const limpo = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (limpo || 'arquivo').slice(0, 255);
}

export async function prepararAnexo(
  entrada: Buffer,
  nomeOriginal: string,
): Promise<AnexoPreparado> {
  if (entrada.length === 0) return { ok: false, motivo: 'anexo_vazio' };
  if (entrada.length > LIMITES_ANEXO.bytesPorArquivo) {
    return { ok: false, motivo: 'anexo_grande_demais' };
  }
  const tipo = detectarTipo(entrada);
  if (!tipo) return { ok: false, motivo: 'tipo_nao_permitido' };

  let conteudo: Buffer;
  if (tipo === 'application/pdf') {
    const r = verificarPdf(entrada);
    if (!r.ok) return r;
    conteudo = r.pdf;
  } else {
    try {
      conteudo = await limparImagem(entrada, tipo);
    } catch {
      return { ok: false, motivo: 'imagem_invalida' };
    }
  }
  // Re-encoding can make an image a little larger than the original.
  if (conteudo.length > LIMITES_ANEXO.bytesPorArquivo) {
    return { ok: false, motivo: 'anexo_grande_demais' };
  }
  return { ok: true, conteudo, tipo, nome: nomeExibicao(nomeOriginal) };
}
