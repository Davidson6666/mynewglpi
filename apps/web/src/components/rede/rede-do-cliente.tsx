import {
  ROTULO_TIPO_ATIVO,
  type EquipamentoNaRede,
  type MaquinaNaRede,
  type RedeDoCliente,
  type TipoAtivoFicha,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { EstadoDaMaquina } from '@/components/maquinas/estado';
import { Alerta } from '@/components/ui/alerta';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';

// The tab "Rede" of a customer (David, 2026-11-14; docs/superpowers/specs/2026-11-14-mapa-de-rede-design.md): an organized list by unit and
// sector with the machines and the network equipment, and the warnings at the top. Only shows; the place of the equipment is set in the
// customer sheet.

const ROTULO_CONEXAO: Record<NonNullable<MaquinaNaRede['conexao']>, string> = {
  cabo: 'Cabo',
  wifi: 'Wi-Fi',
  outro: 'Outra conexão',
};

const rotuloDoTipo = (tipo: string) => ROTULO_TIPO_ATIVO[tipo as TipoAtivoFicha] ?? tipo;

function LinhaDaMaquina({ m }: { m: MaquinaNaRede }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
      <Link to={`/maquinas/${m.id}`} className="min-w-0 flex-1 basis-40 break-words font-medium">
        {m.nome}
      </Link>
      <span className="w-36 font-mono text-sm">{m.ip ?? '—'}</span>
      <span className="w-28 text-sm text-muted-foreground">
        {m.conexao ? ROTULO_CONEXAO[m.conexao] : '—'}
      </span>
      <EstadoDaMaquina
        statusAgente={m.statusAgente}
        ultimoContatoEm={m.ultimoContatoEm}
        aguardandoAprovacao={false}
      />
    </li>
  );
}

function LinhaDoEquipamento({ e }: { e: EquipamentoNaRede }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
      <span className="min-w-0 flex-1 basis-40 break-words">
        <span className="font-medium">{e.nome || rotuloDoTipo(e.tipo)}</span>
        <span className="ml-2 text-xs text-muted-foreground">
          {rotuloDoTipo(e.tipo)}
          {e.marcaModelo ? ` · ${e.marcaModelo}` : ''}
        </span>
      </span>
      <span className="w-36 break-words font-mono text-sm">{e.ipAcesso ?? '—'}</span>
    </li>
  );
}

function ListaDeEquipamentos({ lista }: { lista: EquipamentoNaRede[] }) {
  return (
    <ul className="flex flex-col divide-y divide-border rounded-control border border-border bg-surface">
      {lista.map((e) => (
        <LinhaDoEquipamento key={e.id} e={e} />
      ))}
    </ul>
  );
}

export function RedeDoClienteTab({ clienteId }: { clienteId: string }) {
  const q = useQuery({
    queryKey: ['rede', clienteId],
    queryFn: () => api<RedeDoCliente>(`/api/clientes/${clienteId}/rede`),
  });
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const { unidades, semLocal, avisos } = q.data;
  const temAlgo = unidades.some((u) => u.setores.length > 0) || semLocal.length > 0;
  if (!temAlgo) {
    return (
      <Vazio titulo="Nenhuma máquina nem equipamento de rede ainda">
        As máquinas aparecem aqui quando o agente é instalado. Os equipamentos (roteador, switch,
        access point) vêm da aba Ficha do cliente.
      </Vazio>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {avisos.length === 0 ? (
        <Alerta tipo="sucesso">Nenhum problema de IP encontrado.</Alerta>
      ) : (
        avisos.map((a) => (
          <Alerta key={a.tipo} tipo="aviso">
            <span className="block font-medium">{a.titulo}</span>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {a.itens.map((i) => (
                <li key={i.texto} className="break-words">
                  {i.texto}
                </li>
              ))}
            </ul>
          </Alerta>
        ))
      )}

      {unidades
        .filter((u) => u.setores.length > 0)
        .map((u) => {
          const maquinas = u.setores.reduce((n, s) => n + s.maquinas.length, 0);
          const equipamentos = u.setores.reduce((n, s) => n + s.equipamentos.length, 0);
          return (
            <details key={u.id} open className="rounded-card border border-border">
              <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2 marker:text-muted-foreground">
                <span className="font-medium">
                  {u.nome}
                  {!u.ativa && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      (desativada)
                    </span>
                  )}
                </span>
                <span className="text-xs text-muted-foreground">
                  {maquinas} {maquinas === 1 ? 'máquina' : 'máquinas'} · {equipamentos}{' '}
                  {equipamentos === 1 ? 'equipamento' : 'equipamentos'}
                </span>
              </summary>
              <div className="flex flex-col gap-4 border-t border-border p-3">
                {u.setores.map((s) => (
                  <section key={s.id ?? 'sem-setor'} aria-label={`${u.nome}: ${s.nome}`}>
                    <h3 className="mb-2 text-sm font-semibold">{s.nome}</h3>
                    {s.equipamentos.length > 0 && <ListaDeEquipamentos lista={s.equipamentos} />}
                    {s.maquinas.length > 0 && (
                      <ul
                        className={`flex flex-col divide-y divide-border rounded-control border border-border ${s.equipamentos.length > 0 ? 'mt-2' : ''}`}
                      >
                        {s.maquinas.map((m) => (
                          <LinhaDaMaquina key={m.id} m={m} />
                        ))}
                      </ul>
                    )}
                  </section>
                ))}
              </div>
            </details>
          );
        })}

      {semLocal.length > 0 && (
        <section
          aria-label="Equipamentos sem local definido"
          className="rounded-card border border-border p-3"
        >
          <h3 className="mb-1 text-sm font-semibold">Sem local definido</h3>
          <p className="mb-2 text-xs text-muted-foreground">
            Na aba “Ficha do cliente”, escolha a unidade e o setor de cada equipamento para ele
            aparecer no lugar certo.
          </p>
          <ListaDeEquipamentos lista={semLocal} />
        </section>
      )}
    </div>
  );
}
