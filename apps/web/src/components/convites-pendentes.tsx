import { DEFINICAO_PERFIS } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import type { ConvitePendente } from '@/lib/tipos';
import { formatarDataHora } from '@/lib/utils';

export function ConvitesPendentes() {
  const q = useQuery({
    queryKey: ['convites'],
    queryFn: () => api<ConvitePendente[]>('/api/convites'),
  });
  if (q.isPending) return <Carregando />;
  if (q.isError)
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  if (q.data.length === 0) return <Vazio titulo="Nenhum convite pendente" />;
  return (
    <ul className="divide-y divide-border rounded-card border border-border">
      {q.data.map((c) => (
        <li
          key={c.id}
          className="flex flex-col gap-0.5 px-4 py-3 sm:flex-row sm:items-center sm:gap-4"
        >
          <span className="min-w-0 flex-1 truncate font-medium">{c.email}</span>
          <span className="text-muted-foreground">
            {DEFINICAO_PERFIS[c.perfil].nome}
            {c.cliente ? ` · ${c.cliente}` : ''}
          </span>
          <span className="text-xs text-muted-foreground tabular">
            Expira em {formatarDataHora(c.expiraEm)}
          </span>
        </li>
      ))}
    </ul>
  );
}
