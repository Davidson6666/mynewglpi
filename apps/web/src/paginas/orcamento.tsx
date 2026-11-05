import {
  ROTULO_STATUS_ORCAMENTO,
  formatarCentavos,
  type Orcamento,
  type StatusOrcamento,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto, Campo } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { formatarDataHora } from '@/lib/utils';
import { Cabecalho } from './placeholders';

// The upgrade quote (2026-11-05; docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md): edited while it is a draft, then sent,
// approved or refused. Money is typed in reais and kept in cents.

interface ItemEditado {
  maquinaId: string | null;
  maquinaNome: string | null;
  descricao: string;
  quantidade: string;
  valor: string;
}

/** "199,90" or "1.234,5" or "80" → cents; null when it is not a value. */
export function centavosDoTexto(texto: string): number | null {
  const limpo = texto.trim().replace(/\s|R\$/g, '');
  if (!limpo) return 0;
  const normal = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;
  if (!/^\d+(\.\d{1,2})?$/.test(normal)) return null;
  return Math.round(Number(normal) * 100);
}
const textoDosCentavos = (c: number) => (c / 100).toFixed(2).replace('.', ',');

const ESTILO_STATUS: Record<StatusOrcamento, string> = {
  rascunho: 'bg-[var(--status-aberto-bg)] text-[var(--status-aberto-fg)]',
  enviado: 'bg-[var(--status-atendimento-bg)] text-[var(--status-atendimento-fg)]',
  aprovado: 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]',
  recusado: 'bg-[var(--status-atrasado-bg)] text-[var(--status-atrasado-fg)]',
};

export function OrcamentoPagina() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['orcamento', id],
    queryFn: () => api<Orcamento>(`/api/orcamentos/${id}`),
  });
  const [salvo, setSalvo] = useState(false);
  if (q.isPending) return <Carregando />;
  if (q.isError)
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  return <EditorDoOrcamento key={q.data.alteradoEm} o={q.data} salvo={salvo} setSalvo={setSalvo} />;
}

function EditorDoOrcamento({
  o,
  salvo,
  setSalvo,
}: {
  o: Orcamento;
  salvo: boolean;
  setSalvo: (v: boolean) => void;
}) {
  const id = o.id;
  const [itens, setItens] = useState<ItemEditado[]>(() =>
    o.itens.map((i) => ({
      maquinaId: i.maquinaId,
      maquinaNome: i.maquinaNome,
      descricao: i.descricao,
      quantidade: String(i.quantidade),
      valor: textoDosCentavos(i.valorUnitarioCentavos),
    })),
  );
  const [observacoes, setObservacoes] = useState(o.observacoes ?? '');
  const [validadeDias, setValidadeDias] = useState('');
  const [erroLocal, setErroLocal] = useState<string | null>(null);

  const salvar = useEnvio(
    (corpo: object) => api<Orcamento>(`/api/orcamentos/${id}`, { metodo: 'PUT', corpo }),
    [['orcamento', id]],
    () => setSalvo(true),
  );
  const status = useEnvio(
    (novo: StatusOrcamento) =>
      api<Orcamento>(`/api/orcamentos/${id}/status`, { corpo: { status: novo } }),
    [['orcamento', id]],
  );

  const rascunho = o.status === 'rascunho';
  const mudar = (i: number, campo: keyof ItemEditado, valor: string) => {
    setSalvo(false);
    setItens((antes) => antes.map((it, j) => (j === i ? { ...it, [campo]: valor } : it)));
  };

  const enviarEdicao = () => {
    setErroLocal(null);
    const corpo = [];
    for (const [i, it] of itens.entries()) {
      const centavos = centavosDoTexto(it.valor);
      const quantidade = Number(it.quantidade);
      if (centavos === null)
        return setErroLocal(`Valor do item ${i + 1}: use um número como 199,90.`);
      if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 999)
        return setErroLocal(`Quantidade do item ${i + 1}: use um número inteiro de 1 a 999.`);
      if (!it.descricao.trim()) return setErroLocal(`Descreva o item ${i + 1}.`);
      corpo.push({
        maquinaId: it.maquinaId,
        descricao: it.descricao.trim(),
        quantidade,
        valorUnitarioCentavos: centavos,
      });
    }
    const dias = validadeDias.trim() ? Number(validadeDias) : undefined;
    if (dias !== undefined && (!Number.isInteger(dias) || dias < 1 || dias > 90))
      return setErroLocal('Validade: de 1 a 90 dias.');
    salvar.mutate({
      itens: corpo,
      observacoes: observacoes.trim() || null,
      ...(dias ? { validadeDias: dias } : {}),
    });
  };

  const totalNaTela = itens.reduce(
    (s, it) => s + (centavosDoTexto(it.valor) ?? 0) * (Number(it.quantidade) || 0),
    0,
  );

  return (
    <div className="flex flex-col gap-4">
      <Link to={`/clientes/${o.clienteId}`}>← {o.clienteNome}</Link>
      <Cabecalho
        titulo={`Orçamento nº ${o.numero}`}
        acoes={
          <a
            className="inline-flex min-h-11 items-center rounded-control border border-border px-3 text-sm font-medium no-underline sm:min-h-9"
            href={`/api/orcamentos/${o.id}/pdf`}
            rel="noreferrer"
            download
          >
            Baixar PDF
          </a>
        }
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span
          className={`rounded-control px-1.5 py-0.5 text-xs font-medium ${ESTILO_STATUS[o.status]}`}
        >
          {ROTULO_STATUS_ORCAMENTO[o.status]}
        </span>
        <span className="text-muted-foreground">
          Feito {o.criadoPor ? `por ${o.criadoPor} ` : ''}em {formatarDataHora(o.criadoEm)} · válido
          até {o.validadeAte.split('-').reverse().join('/')}
        </span>
      </div>

      {!rascunho && (
        <Alerta tipo="info">
          Este orçamento não está mais em rascunho: para mudar itens ou valores, volte-o para
          rascunho.
        </Alerta>
      )}
      {salvo && <Alerta tipo="sucesso">Orçamento salvo.</Alerta>}
      {erroLocal && <Alerta tipo="erro">{erroLocal}</Alerta>}
      {salvar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(salvar.erroGeral)}</Alerta>}
      {status.erroGeral && <Alerta tipo="erro">{mensagemDeErro(status.erroGeral)}</Alerta>}

      <section aria-labelledby="titulo-itens" className="rounded-card border border-border p-4">
        <h2 id="titulo-itens" className="mb-3 text-base font-semibold">
          Itens
        </h2>
        <ul aria-label="Itens do orçamento" className="flex flex-col gap-3">
          {itens.map((it, i) => (
            <li key={i} className="flex flex-col gap-2 rounded-control border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 text-xs text-muted-foreground break-words">
                  {it.maquinaNome ?? 'Sem máquina'}
                </span>
                {rascunho && (
                  <Button
                    variante="secundario"
                    tamanho="pequeno"
                    aria-label={`Remover o item ${i + 1}`}
                    onClick={() => setItens((antes) => antes.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </div>
              <Campo
                rotulo={`Descrição do item ${i + 1}`}
                value={it.descricao}
                maxLength={300}
                disabled={!rascunho}
                onChange={(e) => mudar(i, 'descricao', e.target.value)}
              />
              <div className="grid grid-cols-2 gap-2">
                <Campo
                  rotulo={`Quantidade do item ${i + 1}`}
                  inputMode="numeric"
                  value={it.quantidade}
                  disabled={!rascunho}
                  onChange={(e) => mudar(i, 'quantidade', e.target.value)}
                />
                <Campo
                  rotulo={`Valor unitário do item ${i + 1} (R$)`}
                  inputMode="decimal"
                  value={it.valor}
                  disabled={!rascunho}
                  onChange={(e) => mudar(i, 'valor', e.target.value)}
                />
              </div>
            </li>
          ))}
        </ul>
        {itens.length === 0 && <p className="text-muted-foreground">Nenhum item.</p>}
        {rascunho && (
          <div className="mt-3">
            <Button
              variante="secundario"
              tamanho="pequeno"
              onClick={() => {
                setSalvo(false);
                setItens((antes) => [
                  ...antes,
                  {
                    maquinaId: null,
                    maquinaNome: null,
                    descricao: '',
                    quantidade: '1',
                    valor: '0,00',
                  },
                ]);
              }}
            >
              <Plus className="size-4" aria-hidden />
              Adicionar item
            </Button>
          </div>
        )}
        <p className="mt-4 text-right text-lg font-semibold">
          Total: {formatarCentavos(rascunho ? totalNaTela : o.totalCentavos)}
        </p>
      </section>

      <section
        aria-labelledby="titulo-dados"
        className="flex flex-col gap-3 rounded-card border border-border p-4"
      >
        <h2 id="titulo-dados" className="text-base font-semibold">
          Observações e validade
        </h2>
        <AreaTexto
          rotulo="Observações (saem no PDF)"
          value={observacoes}
          maxLength={2000}
          disabled={!rascunho}
          onChange={(e) => {
            setSalvo(false);
            setObservacoes(e.target.value);
          }}
        />
        {rascunho && (
          <Campo
            rotulo="Nova validade, em dias a partir de hoje (deixe em branco para manter)"
            inputMode="numeric"
            value={validadeDias}
            onChange={(e) => setValidadeDias(e.target.value)}
          />
        )}
      </section>

      <div className="flex flex-wrap gap-2">
        {rascunho && (
          <Button carregando={salvar.isPending} onClick={enviarEdicao}>
            Salvar orçamento
          </Button>
        )}
        {rascunho && (
          <Button
            variante="secundario"
            carregando={status.isPending}
            onClick={() => status.mutate('enviado')}
          >
            Marcar como enviado ao cliente
          </Button>
        )}
        {o.status === 'enviado' && (
          <>
            <Button carregando={status.isPending} onClick={() => status.mutate('aprovado')}>
              Cliente aprovou
            </Button>
            <Button
              variante="secundario"
              carregando={status.isPending}
              onClick={() => status.mutate('recusado')}
            >
              Cliente recusou
            </Button>
          </>
        )}
        {!rascunho && (
          <Button
            variante="secundario"
            carregando={status.isPending}
            onClick={() => status.mutate('rascunho')}
          >
            Voltar para rascunho
          </Button>
        )}
      </div>
    </div>
  );
}
