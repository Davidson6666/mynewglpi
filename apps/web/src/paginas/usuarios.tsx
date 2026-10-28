import { DEFINICAO_PERFIS } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { BotaoConvidar } from '@/components/convidar';
import { ConvitesPendentes } from '@/components/convites-pendentes';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import type { UsuarioResumo } from '@/lib/tipos';
import { cn, formatarDataHora } from '@/lib/utils';
import { Cabecalho } from './placeholders';

export function Usuarios() {
  const q = useQuery({
    queryKey: ['usuarios'],
    queryFn: () => api<UsuarioResumo[]>('/api/usuarios'),
  });
  // Deactivated people are hidden unless asked for (the way back to reactivate one is the checkbox).
  const [desativados, setDesativados] = useState(false);
  const quantosDesativados = q.data?.filter((u) => !u.ativo).length ?? 0;
  const lista = q.data?.filter((u) => desativados || u.ativo) ?? [];

  return (
    <>
      <Cabecalho titulo="Usuários" acoes={<BotaoConvidar rota="/api/usuarios" />} />
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data?.length === 0 && (
        <Vazio titulo="Nenhum usuário ainda">Convide a equipe pelo botão acima.</Vazio>
      )}
      {quantosDesativados > 0 && (
        <label className="mb-3 flex min-h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={desativados}
            onChange={(e) => setDesativados(e.target.checked)}
          />
          Mostrar desativados ({quantosDesativados})
        </label>
      )}
      {q.data && q.data.length > 0 && lista.length === 0 && (
        <Vazio titulo="Nenhum usuário ativo">
          Marque "Mostrar desativados" para ver os demais.
        </Vazio>
      )}
      {lista.length > 0 && (
        // A list of rows (not a wide table): stacks on phones, aligns in columns on larger screens.
        <ul className="divide-y divide-border rounded-card border border-border">
          {lista.map((u) => (
            <li key={u.id}>
              <Link
                to={`/usuarios/${u.id}`}
                className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 no-underline hover:bg-surface md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_8rem_10rem_auto]"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{u.nome}</span>
                  <span className="block truncate text-xs text-muted-foreground">{u.email}</span>
                </span>
                <ChevronRight className="size-4 text-muted-foreground md:order-last" aria-hidden />
                <span className="col-span-2 truncate text-muted-foreground md:col-span-1">
                  {u.perfis.map((p) => DEFINICAO_PERFIS[p].nome).join(', ')}
                  {u.clientes.length > 0 && ` · ${u.clientes.join(', ')}`}
                </span>
                <span
                  className={cn(
                    'text-xs font-medium',
                    u.ativo ? 'text-success-text' : 'text-destructive',
                  )}
                >
                  {u.ativo ? 'Ativo' : 'Desativado'}
                </span>
                <span className="text-xs text-muted-foreground tabular">
                  Último acesso: {formatarDataHora(u.ultimoLoginEm)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <h2 className="mt-8 mb-2 font-semibold">Convites pendentes</h2>
      <ConvitesPendentes />
    </>
  );
}
