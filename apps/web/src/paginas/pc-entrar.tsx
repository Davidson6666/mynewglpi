import type { SessaoUsuario } from '@glpi/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Carregando } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { CHAVE_SESSAO, queryClient } from '@/lib/sessao';
import { useTokenDaUrl } from '@/lib/token-da-url';

/**
 * What the shortcut "Abrir chamado" opens (`/pc#token=...`): the link made by the agent is swapped for the short session of this
 * computer, and the person lands on the list of tickets. Nothing is typed. A link that was used or that expired is told in plain words.
 */
export function PcEntrar() {
  const token = useTokenDaUrl();
  const navegar = useNavigate();
  const [erro, setErro] = useState<string | null>(null);
  const feito = useRef(false);

  useEffect(() => {
    if (feito.current) return;
    feito.current = true;
    if (!token) return;
    api('/api/pc/entrar', { corpo: { token } })
      .then(async () => {
        await queryClient.invalidateQueries({ queryKey: CHAVE_SESSAO });
        navegar('/pc/novo', { replace: true });
      })
      .catch(async (e: unknown) => {
        // The link is no longer good, but this browser may still hold the session of this computer (a second click on the shortcut).
        try {
          const sessao = await api<SessaoUsuario>('/api/auth/sessao');
          if (sessao.maquina) {
            await queryClient.invalidateQueries({ queryKey: CHAVE_SESSAO });
            navegar('/pc/novo', { replace: true });
            return;
          }
        } catch {
          // No session: the message below says what to do.
        }
        setErro(mensagemDeErro(e));
      });
  }, [token, navegar]);

  const aviso =
    erro ??
    (token
      ? null
      : 'O atalho ainda está sendo preparado neste computador. Espere um ou dois minutos e clique de novo em "Abrir chamado".');
  if (!aviso) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold">Abrindo…</h1>
        <Carregando />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Não foi possível abrir</h1>
      <Alerta tipo="erro">{aviso}</Alerta>
      <Link to="/emergencia" className="text-sm underline">
        Sem internet ou sem atalho? Veja como falar com a equipe
      </Link>
    </div>
  );
}
