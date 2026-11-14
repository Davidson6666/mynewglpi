import {
  DIAS_MAXIMOS_DO_BACKUP,
  DIAS_PADRAO_DO_BACKUP,
  ESTADOS_DO_BACKUP,
  OPCOES_DE_BACKUP,
  ROTULO_ESTADO_BACKUP,
  ROTULO_OPCAO_DE_BACKUP,
  type BackupDoCliente,
  type EstadoDoBackup,
  type MaquinaNoBackup,
  type OpcaoDeBackup,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleOff,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import { cn, formatarDataHora } from '@/lib/utils';

// The tab "Backup" of a customer (David, 2026-11-14; docs/superpowers/specs/2026-11-14-status-de-backup-design.md): what each customer and
// each machine must have, and the state of every machine. Metadata only. The state is read from the inventory the agent already sends.

const ESTILO: Record<EstadoDoBackup, { classe: string; Icone: typeof CircleCheck }> = {
  em_dia: {
    classe: 'bg-[var(--status-resolvido-bg)] text-[var(--status-resolvido-fg)]',
    Icone: CircleCheck,
  },
  atrasado: { classe: 'bg-destructive-surface text-destructive-text', Icone: CircleAlert },
  parado: { classe: 'bg-destructive-surface text-destructive-text', Icone: CircleOff },
  nao_encontrado: { classe: 'bg-destructive-surface text-destructive-text', Icone: CircleAlert },
  sem_informacao: {
    classe: 'bg-[var(--status-aguardando-bg)] text-[var(--status-aguardando-fg)]',
    Icone: CircleHelp,
  },
  sem_backup: {
    classe: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
    Icone: CircleDashed,
  },
  nao_definido: {
    classe: 'bg-[var(--status-fechado-bg)] text-[var(--status-fechado-fg)]',
    Icone: Wrench,
  },
};

function EstadoDoBackupEtiqueta({ estado }: { estado: EstadoDoBackup }) {
  const { classe, Icone } = ESTILO[estado];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-control px-2 py-0.5 text-xs font-medium',
        classe,
      )}
    >
      <Icone className="size-3.5" aria-hidden />
      {ROTULO_ESTADO_BACKUP[estado]}
    </span>
  );
}

function PadraoDoCliente({
  clienteId,
  padrao,
  pode,
}: {
  clienteId: string;
  padrao: BackupDoCliente['padrao'];
  pode: boolean;
}) {
  const [programa, setPrograma] = useState<OpcaoDeBackup | ''>(padrao?.programa ?? '');
  const [dias, setDias] = useState(String(padrao?.diasMaximos ?? DIAS_PADRAO_DO_BACKUP));
  const salvar = useEnvio(
    () =>
      api(`/api/clientes/${clienteId}/backup`, {
        metodo: 'PUT',
        corpo: { programa: programa || null, diasMaximos: Number(dias) },
      }),
    [['backup', clienteId]],
  );
  return (
    <section
      className="rounded-card border border-border p-4"
      aria-labelledby="backup-padrao-titulo"
    >
      <h2 id="backup-padrao-titulo" className="mb-2 font-semibold">
        O que este cliente espera
      </h2>
      <div className="flex flex-wrap items-end gap-3">
        <Selecao
          rotulo="Backup de todas as máquinas"
          className="min-w-52 flex-1"
          value={programa}
          disabled={!pode}
          onChange={(e) => setPrograma(e.target.value as OpcaoDeBackup | '')}
        >
          <option value="">Nada definido</option>
          {OPCOES_DE_BACKUP.map((o) => (
            <option key={o} value={o}>
              {ROTULO_OPCAO_DE_BACKUP[o]}
            </option>
          ))}
        </Selecao>
        <Campo
          rotulo="Dias sem backup até atrasar"
          type="number"
          min={1}
          max={DIAS_MAXIMOS_DO_BACKUP}
          className="w-44"
          value={dias}
          disabled={!pode}
          onChange={(e) => setDias(e.target.value)}
          erro={salvar.campos.diasMaximos}
        />
        {pode && (
          <Button carregando={salvar.isPending} onClick={() => salvar.mutate(undefined)}>
            Salvar
          </Button>
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Vale para todas as máquinas do cliente. Cada máquina pode ter a sua escolha, na lista
        abaixo.
      </p>
      {salvar.erroGeral && (
        <p className="mt-2 text-destructive">{mensagemDeErro(salvar.erroGeral)}</p>
      )}
    </section>
  );
}

function LinhaDaMaquina({
  m,
  clienteId,
  padrao,
  pode,
}: {
  m: MaquinaNoBackup;
  clienteId: string;
  padrao: BackupDoCliente['padrao'];
  pode: boolean;
}) {
  const mudar = useEnvio(
    (programa: OpcaoDeBackup | '') =>
      api(`/api/maquinas/${m.id}/backup`, {
        metodo: 'PUT',
        corpo: {
          programa: programa || null,
          diasMaximos: m.proprio?.diasMaximos ?? padrao?.diasMaximos ?? DIAS_PADRAO_DO_BACKUP,
        },
      }),
    [['backup', clienteId]],
  );
  return (
    <li className="flex flex-col gap-2 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to={`/maquinas/${m.id}`} className="min-w-0 break-words font-medium">
          {m.nome}
          <span className="ml-2 text-xs font-normal text-muted-foreground">{m.unidade}</span>
        </Link>
        <EstadoDoBackupEtiqueta estado={m.estado} />
      </div>
      <p className="text-sm text-muted-foreground">
        {m.motivo}
        {m.ultimoBackupEm && ` Último backup do Windows: ${formatarDataHora(m.ultimoBackupEm)}.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-muted-foreground" htmlFor={`backup-${m.id}`}>
          Backup desta máquina
        </label>
        <select
          id={`backup-${m.id}`}
          className="min-h-9 rounded-control border border-border bg-background px-2 text-sm"
          value={m.proprio?.programa ?? ''}
          disabled={!pode || mudar.isPending}
          onChange={(e) => mudar.mutate(e.target.value as OpcaoDeBackup | '')}
        >
          <option value="">
            {padrao
              ? `Igual ao do cliente (${ROTULO_OPCAO_DE_BACKUP[padrao.programa]})`
              : 'Nada definido'}
          </option>
          {OPCOES_DE_BACKUP.map((o) => (
            <option key={o} value={o}>
              {ROTULO_OPCAO_DE_BACKUP[o]}
            </option>
          ))}
        </select>
      </div>
      {mudar.erroGeral && <p className="text-destructive">{mensagemDeErro(mudar.erroGeral)}</p>}
    </li>
  );
}

export function BackupDoClienteTab({ clienteId }: { clienteId: string }) {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'editar_maquinas') : false;
  const q = useQuery({
    queryKey: ['backup', clienteId],
    queryFn: () => api<BackupDoCliente>(`/api/clientes/${clienteId}/backup`),
  });
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const { padrao, resumo, maquinas } = q.data;

  return (
    <div className="flex flex-col gap-4">
      <PadraoDoCliente
        key={JSON.stringify(padrao)}
        clienteId={clienteId}
        padrao={padrao}
        pode={pode}
      />
      <Alerta tipo="info">
        O sistema só olha dados que o agente já manda (programas, serviços e datas), nunca o
        conteúdo do backup. Backup do Windows: o agente 0.22.0 ou mais novo lê a data do último
        backup do "Backup e Restauração" e do Windows Server Backup. O Histórico de Arquivos e o
        backup do OneDrive não entram. Programas de terceiros: "Em dia" quer dizer instalado e com o
        serviço rodando; a data do último backup deles ainda não é lida.
      </Alerta>
      {maquinas.length === 0 ? (
        <Vazio titulo="Nenhuma máquina ativa neste cliente" />
      ) : (
        <>
          <ul className="flex flex-wrap gap-2" aria-label="Resumo do backup">
            {ESTADOS_DO_BACKUP.filter((e) => resumo[e] > 0).map((e) => (
              <li key={e} className="flex items-center gap-1.5">
                <EstadoDoBackupEtiqueta estado={e} />
                <span className="text-sm font-medium">{resumo[e]}</span>
              </li>
            ))}
          </ul>
          <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
            {maquinas.map((m) => (
              <LinhaDaMaquina key={m.id} m={m} clienteId={clienteId} padrao={padrao} pode={pode} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
