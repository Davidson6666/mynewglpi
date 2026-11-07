// The customer sheet as a spreadsheet (David, 2026-11-07): the four sheets exported, and the same sheets read back as a PROPOSAL. The
// import never saves: it returns a document the screen shows for review and the person saves through the normal save. Items are tied
// to the sheet by the "Código" column (an unknown code just makes a new item); an extra field points to its item by "Onde" and "Nº do
// item" (the row of that item in its sheet), so it also works for rows that were just added.
import {
  LIMITES_FICHA,
  ROTULO_TIPO_ATIVO,
  TIPOS_ATIVO_FICHA,
  fichaSchema,
  formatarCnpj,
  type FichaCampoExtra,
  type FichaCliente,
  type FichaEntrada,
  type TipoAtivoFicha,
} from '@glpi/shared';
import readXlsxFile from 'read-excel-file/node';
import {
  normalizarColuna,
  tamanhoDescompactado,
  TAMANHO_DESCOMPACTADO_MAXIMO,
} from '../importacao/leitura.js';
import { ErroHttp } from '../erros.js';
import type { Celula, Folha } from './xlsx.js';

/** The plain-text passwords by item id, for an export that asks for them. */
export interface SenhasDaFicha {
  ativo: Map<string, string>;
  extra: Map<string, string>;
}

const NOME = {
  geral: 'Dados gerais',
  contatos: 'Contatos',
  ativos: 'Ativos de rede',
  extras: 'Campos extras',
} as const;

const ONDE = { geral: 'Ficha', contato: 'Contato', ativo: 'Ativo' } as const;

const dataBr = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '');

// ---------------------------------------------------------------- export

export function fichaParaFolhas(f: FichaCliente, senhas: SenhasDaFicha | null): Folha[] {
  const geral: Celula[][] = [
    ['Campo', 'Valor'],
    ['Razão social (do cadastro)', f.cadastro.razaoSocial],
    ['Nome fantasia (do cadastro)', f.cadastro.nomeFantasia],
    ['CNPJ (do cadastro)', f.cadastro.cnpj ? formatarCnpj(f.cadastro.cnpj) : ''],
    ['Endereço (do cadastro)', f.cadastro.endereco],
    ['Inscrição estadual', f.geral.inscricaoEstadual],
    ['Telefone principal', f.geral.telefonePrincipal],
    ['Horário de funcionamento', f.geral.horarioFuncionamento],
    ['Data do cadastro', dataBr(f.geral.dataCadastro)],
    ['Técnico responsável', f.geral.tecnicoResponsavel],
  ];
  const contatos: Celula[][] = [
    ['Código', 'Função', 'Nome', 'E-mail', 'Telefone'],
    ...f.contatos.map((c): Celula[] => [c.id, c.funcao, c.nome, c.email, c.telefone]),
  ];
  const ativos: Celula[][] = [
    [
      'Código',
      'Tipo',
      'Nome',
      'Marca/modelo',
      'IP/acesso',
      'Usuário',
      ...(senhas ? ['Senha'] : []),
      'Observações',
    ],
    ...f.ativos.map((a): Celula[] => [
      a.id,
      ROTULO_TIPO_ATIVO[a.tipo],
      a.nome,
      a.marcaModelo,
      a.ipAcesso,
      a.usuario,
      ...(senhas ? [senhas.ativo.get(a.id) ?? ''] : []),
      a.observacoes,
    ]),
  ];
  const extras: Celula[][] = [['Código', 'Onde', 'Nº do item', 'Campo', 'Valor', 'Secreto']];
  const linhaDeExtra = (e: FichaCampoExtra, onde: string, n: number | null): Celula[] => [
    e.id,
    onde,
    n,
    e.rotulo,
    e.secreto ? (senhas?.extra.get(e.id) ?? '') : (e.valor ?? ''),
    e.secreto ? 'Sim' : 'Não',
  ];
  for (const e of f.extras) extras.push(linhaDeExtra(e, ONDE.geral, null));
  f.contatos.forEach((c, i) =>
    c.extras.forEach((e) => extras.push(linhaDeExtra(e, ONDE.contato, i + 1))),
  );
  f.ativos.forEach((a, i) =>
    a.extras.forEach((e) => extras.push(linhaDeExtra(e, ONDE.ativo, i + 1))),
  );
  return [
    { nome: NOME.geral, linhas: geral },
    { nome: NOME.contatos, linhas: contatos },
    { nome: NOME.ativos, linhas: ativos },
    { nome: NOME.extras, linhas: extras },
  ];
}

// ---------------------------------------------------------------- import

const MSG_XLSX_INVALIDO =
  'Não foi possível ler esta planilha do Excel. Exporte a ficha de novo e edite o arquivo salvo como .xlsx.';

const textoDaCelula = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const d = String(v.getUTCDate()).padStart(2, '0');
    const m = String(v.getUTCMonth() + 1).padStart(2, '0');
    return `${d}/${m}/${v.getUTCFullYear()}`;
  }
  return String(v).trim();
};

/** Every sheet of an .xlsx as rows of text (the sheet rows keep their place: the first row is row 1). */
export async function lerFolhasXlsx(
  bytes: Buffer,
): Promise<{ nome: string; linhas: string[][] }[]> {
  const total = tamanhoDescompactado(bytes);
  if (total === null) throw new ErroHttp(415, MSG_XLSX_INVALIDO);
  if (total > TAMANHO_DESCOMPACTADO_MAXIMO) {
    throw new ErroHttp(413, 'A planilha do Excel é grande demais depois de descompactada.');
  }
  try {
    const folhas = await readXlsxFile(bytes);
    return folhas.map((f) => ({
      nome: f.sheet,
      linhas: f.data.map((l) => l.map(textoDaCelula)),
    }));
  } catch {
    throw new ErroHttp(415, MSG_XLSX_INVALIDO);
  }
}

const TIPOS_POR_TEXTO = new Map<string, TipoAtivoFicha>();
for (const t of TIPOS_ATIVO_FICHA) {
  TIPOS_POR_TEXTO.set(normalizarColuna(t), t);
  TIPOS_POR_TEXTO.set(normalizarColuna(ROTULO_TIPO_ATIVO[t]), t);
}

const SIM = new Set(['sim', 's', 'x', '1', 'true', 'verdadeiro']);

/** dd/mm/aaaa or aaaa-mm-dd to aaaa-mm-dd, or null when it is not a real date. */
function dataIso(texto: string): string | null {
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(texto);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  const partes = br
    ? { a: br[3], m: br[2], d: br[1] }
    : iso
      ? { a: iso[1], m: iso[2], d: iso[3] }
      : null;
  if (!partes?.a || !partes.m || !partes.d) return null;
  const { a, m, d } = partes;
  const data = new Date(Date.UTC(Number(a), Number(m) - 1, Number(d)));
  if (
    data.getUTCFullYear() !== Number(a) ||
    data.getUTCMonth() !== Number(m) - 1 ||
    data.getUTCDate() !== Number(d)
  ) {
    return null;
  }
  return `${a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

type Linha = { numero: number; celulas: string[] };

/** Header names to their position, and the non-empty data rows with the number they have in the sheet. */
function lerTabela(linhas: string[][]): { colunas: Map<string, number>; dados: Linha[] } {
  const [cabecalho = [], ...resto] = linhas;
  const colunas = new Map<string, number>();
  cabecalho.forEach((nome, i) => {
    const chave = normalizarColuna(nome);
    if (chave && !colunas.has(chave)) colunas.set(chave, i);
  });
  const dados = resto
    .map((celulas, i) => ({ numero: i + 2, celulas }))
    .filter((l) => l.celulas.some((c) => c.trim() !== ''));
  return { colunas, dados };
}

const celula = (l: Linha, colunas: Map<string, number>, nome: string): string => {
  const i = colunas.get(nome);
  return i === undefined ? '' : (l.celulas[i] ?? '').trim();
};

/** The extras of a current item, as an input document (a secret one carries no value: it stays as it is). */
const extrasAtuais = (lista: FichaCampoExtra[]) =>
  lista.map((e) =>
    e.secreto
      ? { id: e.id, rotulo: e.rotulo, secreto: true }
      : { id: e.id, rotulo: e.rotulo, secreto: false, valor: e.valor ?? '' },
  );

export interface PropostaDaFicha {
  ficha: ReturnType<typeof fichaSchema.parse>;
  avisos: string[];
}

/**
 * Turns the sheets into a proposed document. A sheet that is missing leaves its part as it is now (with a notice). Throws 400 with the
 * sheet and the row of each problem. Passwords of the sheet are read only when `podeSenhas`.
 */
export function folhasParaProposta(
  folhas: { nome: string; linhas: string[][] }[],
  atual: FichaCliente,
  podeSenhas: boolean,
): PropostaDaFicha {
  const porNome = new Map(folhas.map((f) => [normalizarColuna(f.nome), f.linhas]));
  const folha = (nome: string) => porNome.get(normalizarColuna(nome));
  const tem = {
    geral: folha(NOME.geral),
    contatos: folha(NOME.contatos),
    ativos: folha(NOME.ativos),
    extras: folha(NOME.extras),
  };
  if (!tem.geral && !tem.contatos && !tem.ativos && !tem.extras) {
    throw new ErroHttp(
      400,
      'Esta planilha não parece uma ficha exportada deste sistema. Exporte a ficha, edite o arquivo e importe de novo.',
    );
  }
  const avisos: string[] = [];
  const problemas: string[] = [];
  const erro = (folhaNome: string, numero: number, texto: string) =>
    problemas.push(`${folhaNome}, linha ${numero}: ${texto}`);
  let senhasIgnoradas = false;
  const senhaDaCelula = (texto: string): string | undefined => {
    if (texto === '') return undefined;
    if (!podeSenhas) {
      senhasIgnoradas = true;
      return undefined;
    }
    return texto;
  };

  // ---- General ----
  const geral = {
    inscricaoEstadual: atual.geral.inscricaoEstadual,
    telefonePrincipal: atual.geral.telefonePrincipal,
    horarioFuncionamento: atual.geral.horarioFuncionamento,
    dataCadastro: atual.geral.dataCadastro,
    tecnicoResponsavel: atual.geral.tecnicoResponsavel,
  };
  if (tem.geral) {
    const campos: Record<string, keyof typeof geral> = {
      inscricao_estadual: 'inscricaoEstadual',
      telefone_principal: 'telefonePrincipal',
      horario_funcionamento: 'horarioFuncionamento',
      data_cadastro: 'dataCadastro',
      tecnico_responsavel: 'tecnicoResponsavel',
    };
    for (const l of lerTabela(tem.geral).dados) {
      const campo = campos[normalizarColuna(l.celulas[0] ?? '')];
      if (!campo) continue; // the customer's own record (name, CNPJ, address) is changed in "Editar", not here
      const valor = (l.celulas[1] ?? '').trim();
      if (campo === 'dataCadastro') {
        const iso = valor === '' ? null : dataIso(valor);
        if (valor !== '' && iso === null)
          erro(NOME.geral, l.numero, 'Data do cadastro inválida. Use dd/mm/aaaa.');
        else geral.dataCadastro = iso;
      } else {
        geral[campo] = valor === '' ? null : valor;
      }
    }
  } else {
    avisos.push(`A folha "${NOME.geral}" não está na planilha: essa parte ficou como está.`);
  }

  // ---- Contacts ----
  const idsContatos = new Set(atual.contatos.map((c) => c.id));
  const origemContatos: number[] = [];
  let contatos: FichaEntrada['contatos'];
  if (tem.contatos) {
    const { colunas, dados } = lerTabela(tem.contatos);
    contatos = dados.map((l) => {
      origemContatos.push(l.numero);
      const codigo = celula(l, colunas, 'codigo');
      return {
        ...(idsContatos.has(codigo) ? { id: codigo } : {}),
        funcao: celula(l, colunas, 'funcao'),
        nome: celula(l, colunas, 'nome'),
        email: celula(l, colunas, 'e_mail'),
        telefone: celula(l, colunas, 'telefone'),
        extras: [],
      };
    });
  } else {
    avisos.push(`A folha "${NOME.contatos}" não está na planilha: essa parte ficou como está.`);
    contatos = atual.contatos.map((c) => ({
      id: c.id,
      funcao: c.funcao,
      nome: c.nome,
      email: c.email,
      telefone: c.telefone,
      extras: extrasAtuais(c.extras),
    }));
  }

  // ---- Assets ----
  const idsAtivos = new Set(atual.ativos.map((a) => a.id));
  const origemAtivos: number[] = [];
  let ativos: FichaEntrada['ativos'];
  if (tem.ativos) {
    const { colunas, dados } = lerTabela(tem.ativos);
    ativos = dados.map((l) => {
      origemAtivos.push(l.numero);
      const codigo = celula(l, colunas, 'codigo');
      const textoTipo = celula(l, colunas, 'tipo');
      const tipo = TIPOS_POR_TEXTO.get(normalizarColuna(textoTipo));
      if (!tipo) erro(NOME.ativos, l.numero, `Tipo de ativo desconhecido: "${textoTipo}".`);
      const senha = senhaDaCelula(celula(l, colunas, 'senha'));
      return {
        ...(idsAtivos.has(codigo) ? { id: codigo } : {}),
        tipo: tipo ?? 'outro',
        nome: celula(l, colunas, 'nome'),
        marcaModelo: celula(l, colunas, 'marca_modelo'),
        ipAcesso: celula(l, colunas, 'ip_acesso'),
        usuario: celula(l, colunas, 'usuario'),
        ...(senha === undefined ? {} : { senha }),
        observacoes: celula(l, colunas, 'observacoes'),
        extras: [],
      };
    });
  } else {
    avisos.push(`A folha "${NOME.ativos}" não está na planilha: essa parte ficou como está.`);
    ativos = atual.ativos.map((a) => ({
      id: a.id,
      tipo: a.tipo,
      nome: a.nome,
      marcaModelo: a.marcaModelo,
      ipAcesso: a.ipAcesso,
      usuario: a.usuario,
      observacoes: a.observacoes,
      extras: extrasAtuais(a.extras),
    }));
  }

  // ---- Extra fields ----
  let extras: FichaEntrada['extras'] = [];
  const origemExtras: { escopo: 'extras' | 'contatos' | 'ativos'; item: number; numero: number }[] =
    [];
  if (tem.extras) {
    const dono = new Map<string, string>();
    for (const e of atual.extras) dono.set(e.id, 'geral');
    for (const c of atual.contatos) for (const e of c.extras) dono.set(e.id, `contato:${c.id}`);
    for (const a of atual.ativos) for (const e of a.extras) dono.set(e.id, `ativo:${a.id}`);
    const { colunas, dados } = lerTabela(tem.extras);
    for (const l of dados) {
      const onde = normalizarColuna(celula(l, colunas, 'onde'));
      const campo = celula(l, colunas, 'campo');
      const secreto = SIM.has(celula(l, colunas, 'secreto').toLowerCase());
      const valorTexto = celula(l, colunas, 'valor');
      const valor = secreto ? senhaDaCelula(valorTexto) : valorTexto;
      let escopo: 'extras' | 'contatos' | 'ativos';
      let item = -1;
      let donoNovo = 'geral';
      if (onde === 'ficha' || onde === '') {
        escopo = 'extras';
      } else if (onde === 'contato' || onde === 'ativo') {
        const n = Number(celula(l, colunas, 'n_item'));
        const lista = onde === 'contato' ? contatos : ativos;
        if (!Number.isInteger(n) || n < 1 || n > lista.length) {
          erro(
            NOME.extras,
            l.numero,
            `Nº do item inválido: há ${lista.length} ${onde === 'contato' ? 'contatos' : 'ativos'}.`,
          );
          continue;
        }
        escopo = onde === 'contato' ? 'contatos' : 'ativos';
        item = n - 1;
        const pai = lista[item]?.id;
        donoNovo = pai ? `${onde}:${pai}` : 'novo';
      } else {
        erro(NOME.extras, l.numero, 'Em "Onde", use Ficha, Contato ou Ativo.');
        continue;
      }
      const codigo = celula(l, colunas, 'codigo');
      // The code is kept only while the field still belongs to the same item (otherwise it is a new field there).
      const id = dono.get(codigo) === donoNovo ? codigo : undefined;
      const campoExtra = {
        ...(id ? { id } : {}),
        rotulo: campo,
        secreto,
        ...(valor === undefined ? {} : { valor }),
      };
      origemExtras.push({ escopo, item, numero: l.numero });
      if (escopo === 'extras') extras.push(campoExtra);
      else if (escopo === 'contatos') contatos[item]?.extras?.push(campoExtra);
      else ativos[item]?.extras?.push(campoExtra);
    }
  } else {
    avisos.push(`A folha "${NOME.extras}" não está na planilha: essa parte ficou como está.`);
    extras = extrasAtuais(atual.extras);
  }

  if (senhasIgnoradas) {
    avisos.push(
      'As senhas da planilha foram ignoradas: você não tem permissão para guardar senhas.',
    );
  }

  // ---- The same rules as saving ----
  const r = fichaSchema.safeParse({ geral, contatos, ativos, extras });
  if (!r.success) {
    for (const i of r.error.issues) {
      const [parte, indice, campo, sub] = i.path;
      if (parte === 'contatos' && typeof indice === 'number') {
        if (campo === 'extras') {
          const o = origemExtras.filter((x) => x.escopo === 'contatos' && x.item === indice)[
            Number(sub)
          ];
          erro(NOME.extras, o?.numero ?? 1, i.message);
        } else {
          erro(NOME.contatos, origemContatos[indice] ?? 1, i.message);
        }
      } else if (parte === 'ativos' && typeof indice === 'number') {
        if (campo === 'extras') {
          const o = origemExtras.filter((x) => x.escopo === 'ativos' && x.item === indice)[
            Number(sub)
          ];
          erro(NOME.extras, o?.numero ?? 1, i.message);
        } else {
          erro(NOME.ativos, origemAtivos[indice] ?? 1, i.message);
        }
      } else if (parte === 'extras' && typeof indice === 'number') {
        const o = origemExtras.filter((x) => x.escopo === 'extras')[indice];
        erro(NOME.extras, o?.numero ?? 1, i.message);
      } else {
        problemas.push(i.message);
      }
    }
  }
  if (problemas.length > 0 || !r.success) {
    const mostrados = problemas.slice(0, 5).join(' ');
    const resto = problemas.length > 5 ? ` E mais ${problemas.length - 5} problemas.` : '';
    throw new ErroHttp(400, `A planilha tem dados que não posso usar. ${mostrados}${resto}`);
  }
  if (r.data.ativos.length > LIMITES_FICHA.ativos) {
    throw new ErroHttp(400, 'A planilha tem ativos demais.');
  }
  return { ficha: r.data, avisos };
}
