import { formatarDataHoraCliente, type ChamadoDoPc } from '@glpi/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { usePcChamados } from '@/lib/pc';

/**
 * "Chamados deste computador": every ticket about this machine, whoever opened it. The ones this computer opened can be opened in full;
 * the others are only a line (title, situation, date). When the technician says it is solved, the first thing on the page asks if it is.
 */
export function PcChamados() {
  const q = usePcChamados();
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const aguardando = q.data.filter((c) => c.aguardandoConfirmacao);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Chamados deste computador</h1>
        <Link
          to="/pc/novo"
          className="inline-flex min-h-11 items-center rounded-control bg-accent px-4 font-medium text-accent-foreground no-underline"
        >
          Abrir chamado
        </Link>
      </div>

      {aguardando.map((c) => (
        <ConfirmarResolvido key={c.id} chamado={c} />
      ))}

      {q.data.length === 0 ? (
        <Vazio titulo="Nenhum chamado ainda">Quando você abrir um, ele aparece aqui.</Vazio>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
          {q.data.map((c) => (
            <Linha key={c.id} c={c} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Linha({ c }: { c: ChamadoDoPc }) {
  const conteudo = (
    <>
      <span className="block font-mono text-xs text-muted-foreground break-all">{c.numero}</span>
      <span className="block font-medium break-words">{c.titulo}</span>
      <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>{c.status}</span>
        <time dateTime={c.abertoEm}>{formatarDataHoraCliente(new Date(c.abertoEm))}</time>
        {!c.minha && <span>Aberto por outra pessoa ou pela equipe</span>}
      </span>
    </>
  );
  return (
    <li>
      {c.minha ? (
        <Link
          to={`/pc/chamados/${c.id}`}
          className="block min-h-11 px-4 py-3 text-foreground no-underline hover:bg-surface"
        >
          {conteudo}
        </Link>
      ) : (
        <div className="px-4 py-3">{conteudo}</div>
      )}
    </li>
  );
}

/** "A equipe disse que resolveu. Funcionou?": one tap to confirm, or to say that the problem goes on (that opens the ticket). */
function ConfirmarResolvido({ chamado }: { chamado: ChamadoDoPc }) {
  const qc = useQueryClient();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const prazo = chamado.prazoConfirmacao
    ? formatarDataHoraCliente(new Date(chamado.prazoConfirmacao))
    : null;

  async function confirmar() {
    setEnviando(true);
    setErro(null);
    try {
      await api(`/api/portal/chamados/${chamado.id}/confirmar`, { corpo: {} });
      await qc.invalidateQueries({ queryKey: ['pc'] });
      await qc.invalidateQueries({ queryKey: ['portal'] });
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section
      aria-label={`Confirmar o chamado ${chamado.numero}`}
      className="rounded-card border-2 border-foreground bg-surface p-4"
    >
      <p className="flex items-start gap-2 font-semibold">
        <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
        <span className="min-w-0 break-words">A equipe disse que resolveu: {chamado.titulo}</span>
      </p>
      <p className="mt-1 text-sm">
        Funcionou direitinho?
        {prazo ? ` Responda até ${prazo}; depois disso ele é encerrado sozinho.` : ''}
      </p>
      {erro && (
        <Alerta tipo="erro" className="mt-3">
          {erro}
        </Alerta>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => void confirmar()} carregando={enviando}>
          Sim, está funcionando
        </Button>
        <Link
          to={`/pc/chamados/${chamado.id}`}
          className="inline-flex min-h-11 items-center rounded-control border border-border px-4 font-medium text-foreground no-underline hover:bg-background"
        >
          O problema continua
        </Link>
      </div>
    </section>
  );
}
