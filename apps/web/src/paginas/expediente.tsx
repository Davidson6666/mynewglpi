import { ROTULO_URGENCIA } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { Expediente as DadosExpediente } from '@/lib/tipos';
import { formatarData, valoresDoFormulario } from '@/lib/utils';
import { Cabecalho } from './placeholders';

const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '');

function duracaoLegivel(min: number, contagem?: string): string {
  const texto = min % 60 === 0 ? `${min / 60}h` : `${min} min`;
  return contagem === 'expediente' ? `${texto} de expediente` : texto;
}

/** Business hours, holidays and default SLA (gerenciar_expediente). */
export function Expediente() {
  const q = useQuery({
    queryKey: ['expediente'],
    queryFn: () => api<DadosExpediente>('/api/expediente'),
  });
  return (
    <>
      <Cabecalho titulo="Expediente, feriados e prazos" />
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && (
        <div className="flex flex-col gap-4">
          <Horarios dados={q.data} />
          <Feriados dados={q.data} />
          <Politicas dados={q.data} />
        </div>
      )}
    </>
  );
}

function Horarios({ dados }: { dados: DadosExpediente }) {
  const [salvo, setSalvo] = useState(false);
  const envio = useEnvio(
    (dias: unknown) => api('/api/expediente/horarios', { metodo: 'PUT', corpo: { dias } }),
    [['expediente']],
    () => setSalvo(true),
  );
  const enviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = valoresDoFormulario(e.currentTarget);
    const dias = DIAS.flatMap((_, d) =>
      v[`aberto-${d}`]
        ? [
            {
              diaSemana: d,
              inicio: v[`inicio-${d}`] ?? '',
              fim: v[`fim-${d}`] ?? '',
              pausaInicio: v[`pausaInicio-${d}`],
              pausaFim: v[`pausaFim-${d}`],
            },
          ]
        : [],
    );
    setSalvo(false);
    envio.mutate(dias);
  };
  return (
    <section className="rounded-card border border-border p-4">
      <h2 className="mb-1 font-semibold">Horário de atendimento</h2>
      <p className="mb-3 text-muted-foreground">
        Usado no prazo de resolução e no fechamento automático. O primeiro atendimento conta em
        tempo corrido.
      </p>
      <form onSubmit={enviar} className="flex flex-col gap-3">
        {DIAS.map((nome, d) => {
          const h = dados.horarios.find((x) => x.diaSemana === d);
          return (
            <fieldset
              key={d}
              className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[8rem_repeat(4,minmax(0,1fr))]"
            >
              <legend className="sr-only">{nome}</legend>
              <label className="col-span-2 flex min-h-9 items-center gap-2 sm:col-span-1">
                <input type="checkbox" name={`aberto-${d}`} defaultChecked={!!h} />
                {nome}
              </label>
              <Campo
                rotulo="Abre"
                type="time"
                name={`inicio-${d}`}
                defaultValue={hhmm(h?.inicio ?? '08:30')}
              />
              <Campo
                rotulo="Fecha"
                type="time"
                name={`fim-${d}`}
                defaultValue={hhmm(h?.fim ?? '18:00')}
              />
              <Campo
                rotulo="Almoço de"
                type="time"
                name={`pausaInicio-${d}`}
                defaultValue={hhmm(h?.pausaInicio ?? null)}
              />
              <Campo
                rotulo="até"
                type="time"
                name={`pausaFim-${d}`}
                defaultValue={hhmm(h?.pausaFim ?? null)}
              />
            </fieldset>
          );
        })}
        {envio.error && <Alerta tipo="erro">{mensagemDeErro(envio.error)}</Alerta>}
        {salvo && <Alerta tipo="sucesso">Horário salvo.</Alerta>}
        <Button type="submit" carregando={envio.isPending} className="self-start">
          Salvar horário
        </Button>
      </form>
    </section>
  );
}

function Feriados({ dados }: { dados: DadosExpediente }) {
  const [tipo, setTipo] = useState<'fechado' | 'horario_reduzido'>('fechado');
  const [chave, setChave] = useState(0);
  const incluir = useEnvio(
    (corpo: unknown) => api('/api/feriados', { corpo }),
    [['expediente']],
    () => setChave((k) => k + 1),
  );
  const remover = useEnvio(
    (id: string) => api(`/api/feriados/${id}`, { metodo: 'DELETE' }),
    [['expediente']],
  );
  return (
    <section className="rounded-card border border-border p-4">
      <h2 className="mb-1 font-semibold">Feriados</h2>
      <p className="mb-3 text-muted-foreground">
        Nacionais já cadastrados. Os municipais de Campo Mourão entram aqui depois da confirmação
        pelo decreto.
      </p>
      {dados.feriados.length === 0 ? (
        <Vazio titulo="Nenhum feriado futuro" />
      ) : (
        <ul className="mb-4 flex flex-col divide-y divide-border">
          {dados.feriados.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <span className="tabular">{formatarData(f.data)}</span> · {f.descricao}
                <span className="block text-xs text-muted-foreground">
                  {f.tipo === 'fechado'
                    ? 'Fechado'
                    : `Horário reduzido: ${hhmm(f.horarioInicio)} às ${hhmm(f.horarioFim)}`}
                </span>
              </span>
              <Button
                variante="fantasma"
                tamanho="pequeno"
                carregando={remover.isPending && remover.variables === f.id}
                onClick={() => remover.mutate(f.id)}
              >
                Remover
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        key={chave}
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          incluir.mutate(valoresDoFormulario(e.currentTarget));
        }}
        className="grid gap-3 sm:grid-cols-2"
      >
        <Campo rotulo="Data" name="data" type="date" required erro={incluir.campos.data} />
        <Campo rotulo="Descrição" name="descricao" required erro={incluir.campos.descricao} />
        <Selecao
          rotulo="Tipo"
          name="tipo"
          value={tipo}
          onChange={(e) => setTipo(e.target.value as typeof tipo)}
        >
          <option value="fechado">Fechado</option>
          <option value="horario_reduzido">Horário reduzido</option>
        </Selecao>
        {tipo === 'horario_reduzido' && (
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo="Das" name="horarioInicio" type="time" required />
            <Campo
              rotulo="Às"
              name="horarioFim"
              type="time"
              required
              erro={incluir.campos.horarioFim}
            />
          </div>
        )}
        {incluir.erroGeral && (
          <Alerta tipo="erro" className="sm:col-span-2">
            {mensagemDeErro(incluir.erroGeral)}
          </Alerta>
        )}
        <Button type="submit" carregando={incluir.isPending} className="self-start sm:col-span-2">
          Incluir feriado
        </Button>
      </form>
    </section>
  );
}

function Politicas({ dados }: { dados: DadosExpediente }) {
  return (
    <section className="rounded-card border border-border p-4">
      <h2 className="mb-1 font-semibold">Prazos padrão (SLA)</h2>
      <p className="mb-3 text-muted-foreground">
        Valem para chamados novos. O primeiro atendimento é o compromisso publicado no site.
      </p>
      <ul className="flex flex-col divide-y divide-border">
        {dados.politicas
          .sort((a, b) => a.prazoRespostaMin - b.prazoRespostaMin)
          .map((p) => (
            <li key={p.id} className="py-2">
              <span className="font-medium">{ROTULO_URGENCIA[p.urgencia]}</span>
              <span className="block text-sm text-muted-foreground">
                1º atendimento: {duracaoLegivel(p.prazoRespostaMin)} · Resolução:{' '}
                {duracaoLegivel(p.prazoResolucaoMin, p.resolucaoContagem)} · alerta em{' '}
                {p.alertaPercentual}%
                {p.escalarSemResponsavelMin &&
                  ` · sem responsável: escala em ${p.escalarSemResponsavelMin} min`}
              </span>
            </li>
          ))}
      </ul>
    </section>
  );
}
