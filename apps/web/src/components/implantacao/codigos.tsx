import {
  DIAS_MAXIMOS_IMPLANTACAO,
  DIAS_PADRAO_IMPLANTACAO,
  LIMITE_MAXIMO_IMPLANTACAO,
  LIMITE_PADRAO_IMPLANTACAO,
  ROTULO_ESTADO_CODIGO_IMPLANTACAO,
  type CodigoImplantacaoDoCliente,
  type CodigoImplantacaoGerado,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, Selecao } from '@/components/ui/campo';
import { Copiar } from '@/components/ui/copiar';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import type { ClienteDetalhe } from '@/lib/tipos';
import { formatarDataHora, valoresDoFormulario } from '@/lib/utils';

/**
 * "Implantação pelo instalador" on the customer page: the secret code that makes the installer register the machines of this
 * customer by itself (they wait for approval). The code is shown once, right after it is generated.
 */
export function CodigosDeImplantacao({ cliente }: { cliente: ClienteDetalhe }) {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'cadastrar_maquinas') : false;
  const [gerando, setGerando] = useState(false);
  const [revogando, setRevogando] = useState<CodigoImplantacaoDoCliente | null>(null);
  const q = useQuery({
    queryKey: ['implantacao', cliente.id],
    queryFn: () => api<CodigoImplantacaoDoCliente[]>(`/api/clientes/${cliente.id}/implantacao`),
    enabled: pode,
  });
  const atualizar = [
    ['implantacao', cliente.id],
    ['cliente', cliente.id],
  ];
  const gerar = useEnvio(
    (corpo: { unidadeId: string | null; dias: number; limite: number }) =>
      api<CodigoImplantacaoGerado>(`/api/clientes/${cliente.id}/implantacao`, { corpo }),
    atualizar,
    () => setGerando(false),
  );
  const revogar = useEnvio(
    (id: string) => api(`/api/implantacao/${id}`, { metodo: 'DELETE' }),
    atualizar,
    () => setRevogando(null),
  );
  if (!pode || !cliente.ativo) return null;

  const enviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = valoresDoFormulario(e.currentTarget);
    gerar.mutate({
      unidadeId: v.unidadeId ? v.unidadeId : null,
      dias: Number(v.dias),
      limite: Number(v.limite),
    });
  };
  const unidadesAtivas = cliente.unidades.filter((u) => u.ativo);

  return (
    <section className="rounded-card border border-border p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Implantação pelo instalador</h2>
        <Button tamanho="pequeno" onClick={() => setGerando(true)}>
          <Plus className="size-4" aria-hidden />
          Gerar código de implantação
        </Button>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        Quem digita este código no instalador do agente cadastra a máquina sozinha neste cliente. A
        máquina fica aguardando a sua aprovação.
      </p>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && <p className="text-muted-foreground">Nenhum código gerado ainda.</p>}
      {q.data && q.data.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {q.data.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <span className="block font-medium break-words">
                  {c.unidadeNome}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {ROTULO_ESTADO_CODIGO_IMPLANTACAO[c.estado]}
                  </span>
                </span>
                <span className="block text-xs text-muted-foreground tabular">
                  {c.usadas} de {c.limite} {c.limite === 1 ? 'máquina' : 'máquinas'} · criado em{' '}
                  {formatarDataHora(c.criadoEm)} · vale até {formatarDataHora(c.expiraEm)}
                </span>
              </span>
              {c.estado === 'ativo' && (
                <Button
                  variante="fantasma"
                  tamanho="pequeno"
                  onClick={() => setRevogando(c)}
                  aria-label={`Revogar o código da unidade ${c.unidadeNome}, criado em ${formatarDataHora(c.criadoEm)}`}
                >
                  Revogar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialogo
        aberto={gerando}
        aoFechar={() => setGerando(false)}
        titulo="Gerar código de implantação"
      >
        <form onSubmit={enviar} className="flex flex-col gap-4">
          {gerar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(gerar.erroGeral)}</Alerta>}
          <Selecao
            rotulo="Unidade onde as máquinas entram"
            name="unidadeId"
            defaultValue=""
            erro={gerar.campos.unidadeId}
          >
            <option value="">
              {unidadesAtivas.length === 0
                ? 'Criar a unidade "Principal" automaticamente'
                : `A primeira unidade (${unidadesAtivas[0]?.nome ?? ''})`}
            </option>
            {unidadesAtivas.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nome}
              </option>
            ))}
          </Selecao>
          <Campo
            rotulo="Validade (dias)"
            name="dias"
            type="number"
            inputMode="numeric"
            min={1}
            max={DIAS_MAXIMOS_IMPLANTACAO}
            defaultValue={DIAS_PADRAO_IMPLANTACAO}
            required
            erro={gerar.campos.dias}
            ajuda={`De 1 a ${DIAS_MAXIMOS_IMPLANTACAO} dias. Depois disso o código para de funcionar.`}
          />
          <Campo
            rotulo="Quantas máquinas podem usar"
            name="limite"
            type="number"
            inputMode="numeric"
            min={1}
            max={LIMITE_MAXIMO_IMPLANTACAO}
            defaultValue={LIMITE_PADRAO_IMPLANTACAO}
            required
            erro={gerar.campos.limite}
            ajuda={`De 1 a ${LIMITE_MAXIMO_IMPLANTACAO}. Quando chegar no limite o código para de cadastrar.`}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variante="secundario" type="button" onClick={() => setGerando(false)}>
              Cancelar
            </Button>
            <Button type="submit" carregando={gerar.isPending}>
              Gerar código
            </Button>
          </div>
        </form>
      </Dialogo>

      <Dialogo
        aberto={gerar.data !== undefined}
        aoFechar={() => gerar.reset()}
        titulo="Código de implantação"
      >
        {gerar.data && (
          <div className="flex flex-col gap-4">
            <p>
              <Copiar valor={gerar.data.codigo} rotulo="Copiar código de implantação" mono grande />
            </p>
            <Alerta tipo="info">
              O código aparece só agora. Copie ou anote antes de fechar. Ele cadastra até{' '}
              {gerar.data.limite} {gerar.data.limite === 1 ? 'máquina' : 'máquinas'} na unidade{' '}
              {gerar.data.unidadeNome} e vale até {formatarDataHora(gerar.data.expiraEm)}. Cada
              máquina nova fica aguardando a sua aprovação.
            </Alerta>
            <p className="text-xs text-muted-foreground">
              Quem tem o código cadastra máquinas neste cliente: passe só para quem vai instalar e
              não mande em grupos nem por foto. Se for parar na mão errada, revogue na lista.
            </p>
            <div className="flex justify-end">
              <Button onClick={() => gerar.reset()}>Fechar</Button>
            </div>
          </div>
        )}
      </Dialogo>

      <Dialogo
        aberto={revogando !== null}
        aoFechar={() => setRevogando(null)}
        titulo="Revogar este código?"
      >
        <p className="mb-4">
          O código da unidade <strong className="break-words">{revogando?.unidadeNome}</strong> para
          de funcionar na hora. As máquinas que já se cadastraram com ele continuam como estão.
        </p>
        {revogar.erroGeral && (
          <Alerta tipo="erro" className="mb-4">
            {mensagemDeErro(revogar.erroGeral)}
          </Alerta>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variante="secundario" onClick={() => setRevogando(null)}>
            Cancelar
          </Button>
          <Button
            variante="destrutivo"
            carregando={revogar.isPending}
            onClick={() => revogando && revogar.mutate(revogando.id)}
          >
            Revogar código
          </Button>
        </div>
      </Dialogo>
    </section>
  );
}
