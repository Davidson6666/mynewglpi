import { DEFINICAO_PERFIS, type Perfil } from '@glpi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, classeInput } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import type { PerfilDisponivel } from '@/lib/tipos';

/** "Convidar usuário" button + dialog. Admins post to /api/usuarios, managers to /api/convites. */
export function BotaoConvidar({ rota }: { rota: '/api/usuarios' | '/api/convites' }) {
  const [aberto, setAberto] = useState(false);
  const [enviadoPara, setEnviadoPara] = useState<string | null>(null);
  return (
    <>
      <Button onClick={() => setAberto(true)}>
        <UserPlus className="size-4" aria-hidden />
        Convidar usuário
      </Button>
      {enviadoPara && (
        <Alerta tipo="sucesso" className="w-full">
          Convite enviado para {enviadoPara}.
        </Alerta>
      )}
      <Dialogo aberto={aberto} aoFechar={() => setAberto(false)} titulo="Convidar usuário">
        <FormConvite
          rota={rota}
          aoEnviar={(email) => {
            setEnviadoPara(email);
            setAberto(false);
          }}
        />
      </Dialogo>
    </>
  );
}

function FormConvite({ rota, aoEnviar }: { rota: string; aoEnviar: (email: string) => void }) {
  const queryClient = useQueryClient();
  const [perfil, setPerfil] = useState<Perfil | ''>('');
  const perfis = useQuery({
    queryKey: ['perfis'],
    queryFn: () => api<PerfilDisponivel[]>('/api/perfis'),
  });
  const precisaCliente = perfil !== '' && DEFINICAO_PERFIS[perfil].tipo === 'cliente';
  const clientes = useQuery({
    queryKey: ['clientes'],
    queryFn: () => api<{ id: string; nome: string }[]>('/api/clientes'),
    enabled: precisaCliente,
  });

  const enviar = useMutation({
    mutationFn: (corpo: { email: string; perfil: string; clienteId: string | null }) =>
      api<{ email: string }>(rota, { corpo }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['convites'] });
      aoEnviar(r.email);
    },
  });
  const campos = enviar.error instanceof ErroDaApi ? enviar.error.campos : {};

  const aoSubmeter = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    enviar.mutate({
      email: String(d.get('email') ?? ''),
      perfil: String(d.get('perfil') ?? ''),
      clienteId: precisaCliente ? String(d.get('cliente') ?? '') : null,
    });
  };

  return (
    <form onSubmit={aoSubmeter} className="flex flex-col gap-4">
      <p className="text-muted-foreground">
        A pessoa recebe um e-mail com um link para criar a própria senha. O link vale por 72 horas.
      </p>
      {enviar.error && Object.keys(campos).length === 0 && (
        <Alerta tipo="erro">{mensagemDeErro(enviar.error)}</Alerta>
      )}
      <Campo
        rotulo="E-mail"
        name="email"
        type="email"
        autoComplete="off"
        spellCheck={false}
        required
        autoFocus
        erro={campos.email}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="convite-perfil" className="font-medium">
          Perfil
        </label>
        <select
          id="convite-perfil"
          name="perfil"
          required
          value={perfil}
          onChange={(e) => setPerfil(e.target.value as Perfil)}
          className={classeInput}
        >
          <option value="" disabled>
            {perfis.isPending ? 'Carregando…' : 'Escolha o perfil'}
          </option>
          {perfis.data
            ?.filter((p) => p.podeConceder)
            .map((p) => (
              <option key={p.codigo} value={p.codigo}>
                {p.nome}
              </option>
            ))}
        </select>
        {perfis.isError && (
          <p className="text-xs text-destructive">{mensagemDeErro(perfis.error)}</p>
        )}
      </div>
      {precisaCliente && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="convite-cliente" className="font-medium">
            Cliente
          </label>
          <select
            id="convite-cliente"
            name="cliente"
            required
            defaultValue=""
            className={classeInput}
          >
            <option value="" disabled>
              {clientes.isPending ? 'Carregando…' : 'Escolha o cliente'}
            </option>
            {clientes.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
          {clientes.data?.length === 0 && (
            <p className="text-xs text-muted-foreground">Nenhum cliente cadastrado ainda.</p>
          )}
          {clientes.isError && (
            <p className="text-xs text-destructive">{mensagemDeErro(clientes.error)}</p>
          )}
        </div>
      )}
      <Button type="submit" carregando={enviar.isPending}>
        Enviar convite
      </Button>
    </form>
  );
}
