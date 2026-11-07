// The PDF of the customer sheet (David, 2026-11-07), laid out like the paper form: general data, key contacts, network assets. Passwords
// appear only when asked for (and allowed). Same technique as the report and quote PDFs: the built-in Helvetica (WinAnsi), no font file,
// no link, no script.
import {
  ROTULO_TIPO_ATIVO,
  formatarCnpj,
  type FichaCampoExtra,
  type FichaCliente,
} from '@glpi/shared';
import PDFDocument from 'pdfkit';
import { textoParaPdf } from '../relatorios/pdf.js';
import type { SenhasDaFicha } from './planilha.js';

const MARGEM = 40;
const COR_SUAVE = '#555555';
const COR_LINHA = '#bbbbbb';

const dataBr = (iso: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');

export function fichaParaPdf(
  f: FichaCliente,
  senhas: SenhasDaFicha | null,
  opcoes: { comprimir?: boolean } = {},
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGEM,
    compress: opcoes.comprimir ?? true,
    info: {
      Title: `Ficha do cliente ${f.cadastro.razaoSocial}`.slice(0, 120),
      Author: 'Cybertec Informática',
      Producer: 'Cybertec',
    },
  });
  const pedacos: Buffer[] = [];
  const pronto = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (p: Buffer) => pedacos.push(p));
    doc.on('end', () => resolve(Buffer.concat(pedacos)));
    doc.on('error', reject);
  });
  const largura = doc.page.width - 2 * MARGEM;
  const t = (v: string | null | undefined) => textoParaPdf(v ?? '');
  const fim = () => doc.page.height - MARGEM - 30;
  // The footer of the paper form, on every page: drawn now for the first one and again whenever a page is added.
  const rodape = t(
    'RUA ARARUNA, 873 B – CENTRO – CAMPO MOURÃO – PR · CONTATO (44) 99968-8228 / 3016-4461',
  );
  const desenharRodape = () => {
    const { x, y } = doc;
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor(COR_SUAVE)
      .text(rodape, MARGEM, doc.page.height - MARGEM - 16, {
        width: largura,
        align: 'center',
        lineBreak: false,
      });
    doc.x = x;
    doc.y = y;
    doc.font('Helvetica').fontSize(9).fillColor('#000000');
  };
  doc.on('pageAdded', desenharRodape);
  const garantir = (altura: number) => {
    if (doc.y + altura > fim()) doc.addPage();
  };

  const titulo = (texto: string) => {
    garantir(40);
    doc.moveDown(0.8);
    doc
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor('#000000')
      .text(t(texto), MARGEM, doc.y, { width: largura });
    const y = doc.y + 2;
    doc
      .moveTo(MARGEM, y)
      .lineTo(MARGEM + largura, y)
      .strokeColor(COR_LINHA)
      .stroke();
    doc.y = y + 6;
    doc.font('Helvetica').fontSize(9);
  };
  /** One "label: value" line; the value wraps inside its column. */
  const campo = (rotulo: string, valor: string | null | undefined, x = MARGEM, larg = largura) => {
    const texto = t(valor);
    const altura = Math.max(doc.heightOfString(texto || '—', { width: larg - 130 }), 11);
    garantir(altura + 4);
    const y = doc.y;
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(COR_SUAVE)
      .text(t(rotulo), x, y, { width: 125 });
    doc
      .font('Helvetica')
      .fillColor('#000000')
      .text(texto || '—', x + 130, y, { width: larg - 130 });
    doc.y = y + altura + 3;
  };
  const extras = (lista: FichaCampoExtra[], senhasExtras: Map<string, string> | null) => {
    for (const e of lista) {
      const valor = e.secreto
        ? (senhasExtras?.get(e.id) ?? (e.temValor ? '(guardada)' : null))
        : e.valor;
      campo(e.rotulo, valor);
    }
  };

  desenharRodape();
  doc
    .font('Helvetica-Bold')
    .fontSize(17)
    .text('Cybertec Soluções em Informática', MARGEM, MARGEM, { width: largura });
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor(COR_SUAVE)
    .text('CNPJ 62.331.041/0001-18 · IE 91168176-56', { width: largura });
  doc.moveDown(0.8);
  doc
    .font('Helvetica-Bold')
    .fontSize(13)
    .fillColor('#000000')
    .text(t('FICHA DE CADASTRO DE CLIENTE & INVENTÁRIO DE TI'), { width: largura });
  doc
    .font('Helvetica')
    .fontSize(9)
    .text(
      t(
        `Data do cadastro: ${dataBr(f.geral.dataCadastro)}    Técnico/responsável: ${f.geral.tecnicoResponsavel ?? '—'}`,
      ),
      { width: largura },
    );

  titulo('1. DADOS GERAIS DO CLIENTE (PJ)');
  campo('Razão social', f.cadastro.razaoSocial);
  campo('Nome fantasia', f.cadastro.nomeFantasia);
  campo('CNPJ', f.cadastro.cnpj ? formatarCnpj(f.cadastro.cnpj) : null);
  campo('Inscrição estadual', f.geral.inscricaoEstadual);
  campo('Endereço completo', f.cadastro.endereco);
  campo('Telefone principal', f.geral.telefonePrincipal);
  campo('Horário de funcionamento', f.geral.horarioFuncionamento);
  extras(f.extras, senhas?.extra ?? null);

  titulo('2. CONTATOS CHAVE');
  if (f.contatos.length === 0)
    doc.text('Nenhum contato registrado.', MARGEM, doc.y, { width: largura });
  for (const c of f.contatos) {
    garantir(50);
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor('#000000')
      .text(t(c.funcao), MARGEM, doc.y, { width: largura });
    doc.font('Helvetica').fontSize(9);
    campo('Nome', c.nome);
    campo('E-mail', c.email);
    campo('Telefone / WhatsApp', c.telefone);
    extras(c.extras, senhas?.extra ?? null);
    doc.moveDown(0.4);
  }

  titulo('3. ATIVOS DE REDE E INFRAESTRUTURA');
  if (f.ativos.length === 0)
    doc.text('Nenhum ativo registrado.', MARGEM, doc.y, { width: largura });
  for (const a of f.ativos) {
    garantir(70);
    const nome = a.nome ? ` · ${a.nome}` : '';
    doc
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .fillColor('#000000')
      .text(t(`${ROTULO_TIPO_ATIVO[a.tipo]}${nome}`), MARGEM, doc.y, { width: largura });
    doc.font('Helvetica').fontSize(9);
    campo('Marca / modelo', a.marcaModelo);
    campo('IP / acesso local', a.ipAcesso);
    campo('Usuário', a.usuario);
    if (senhas) campo('Senha', senhas.ativo.get(a.id) ?? null);
    campo('Observações / porta', a.observacoes);
    extras(a.extras, senhas?.extra ?? null);
    doc.moveDown(0.4);
  }

  doc.end();
  return pronto;
}
