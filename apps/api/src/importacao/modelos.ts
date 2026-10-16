import type { TipoImportacao } from '@glpi/shared';

// Spreadsheet templates. The same definitions generate the downloadable files and the
// copies in docs/modelos-importacao (a test keeps them in sync).

export interface Coluna {
  nome: string;
  obrigatoria: boolean;
  descricao: string;
}

const col = (nome: string, descricao: string, obrigatoria = false): Coluna => ({
  nome,
  obrigatoria,
  descricao,
});

const CODIGO = col('codigo_cliente', 'Código do cliente definido pela loja (ex.: HOSP-01).', true);

export const MODELOS: Record<TipoImportacao, Coluna[]> = {
  clientes: [
    CODIGO,
    col('razao_social', 'Razão social ou nome do cliente.', true),
    col('nome_fantasia', 'Nome fantasia.'),
    col('cnpj', 'CNPJ, com ou sem pontuação. Validado pelo dígito verificador.'),
    col('endereco', 'Endereço.'),
  ],
  unidades: [
    CODIGO,
    col('nome', 'Nome da unidade (ex.: Matriz, Filial Centro).', true),
    col('endereco', 'Endereço.'),
    col('responsavel_local', 'Pessoa responsável no local.'),
  ],
  setores: [
    CODIGO,
    col('unidade', 'Nome da unidade, igual ao cadastrado.', true),
    col('nome', 'Nome do setor (ex.: Financeiro, Recepção).', true),
  ],
  maquinas: [
    CODIGO,
    col('unidade', 'Nome da unidade, igual ao cadastrado.', true),
    col('setor', 'Nome do setor dentro da unidade.'),
    col('nome', 'Nome da máquina (ex.: RECEPCAO-01).', true),
    col('patrimonio', 'Número de patrimônio. Não pode repetir no mesmo cliente.'),
    col('serial', 'Número de série. Não pode repetir no mesmo cliente.'),
    col('usuario_atual', 'Quem usa a máquina.'),
    col('sistema_operacional', 'Ex.: Windows 11 Pro.'),
    col('ip_interno', 'Ex.: 192.168.0.10.'),
    col('anydesk_id', 'ID do AnyDesk (9 ou 10 números).'),
    col('garantia_ate', 'Data no formato dd/mm/aaaa.'),
    col('nota_fiscal', 'Número da nota fiscal.'),
    col('tags', 'Separadas por vírgula (ex.: Financeiro, Impressora).'),
  ],
};

/** CSV template: UTF-8 with BOM and ';' so Excel in Portuguese opens it correctly. */
export function modeloCsv(tipo: TipoImportacao): string {
  const BOM = '\u{FEFF}';
  return `${BOM}${MODELOS[tipo].map((c) => c.nome).join(';')}\r\n`;
}
