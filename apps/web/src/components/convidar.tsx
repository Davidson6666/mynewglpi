import { DEFINICAO_PERFIS, type Perfil } from '@glpi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, classeInput } from '@/components/ui/campo';
import { Copiar } from '@/components/ui/copiar';
import { Dialogo } from '@/components/ui/dialogo';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import { formatarDataHora } from '@/lib/utils';
import type { PerfilDisponivel } from '@/lib/tipos';

/** What the server answers to an invitation. `link` comes only when e-mail is off (CONVITE_LINK_NA_TELA): it is shown once, here. */
export interface ConviteCriado {
  email: string;
  expiraEm: string;
  link?: string;
}

/** "Convidar usuário" button + dialog. Admins post to /api/usuarios, managers to /api/convites. */
export function BotaoConvidar({ rota }: { rota: '/api/usuarios' | '/api/convites' }) {
  const [aberto, setAberto] = useState(false);
  const [criado, setCriado] = useState<ConviteCriado | null>(null);
  return (
    <>
      <Button onClick={() => setAberto(true)}>
        <UserPlus className="size-4" aria-hidden />
        Convidar usuário
      </Button>
      <AvisoDoConvite criado={criado} aoFechar={() => setCriado(null)} />
      <Dialogo aberto={aberto} aoFechar={() => setAberto(false)} titulo="Convidar usuário">
        <FormConvite
          rota={rota}
          aoEnviar={(r) => {
            setCriado(r);
            setAberto(false);
          }}
        />
      </Dialogo>
    </>
  );
}

/**
 * What happened to an invitation: "sent by e-mail", or, when e-mail is off, the link of the invitation shown once. Used by the invitation
 * form and by "Criar acesso ao portal" on the machine record.
 */
export function AvisoDoConvite({
  criado,
  aoFechar,
}: {
  criado: ConviteCriado | null;
  aoFechar: () => void;
}) {
  return (
    <>
      {criado && !criado.link && (
        <Alerta tipo="sucesso" className="w-full">
          Convite enviado para {criado.email}.
        </Alerta>
      )}
      {criado?.link && (
        <Dialogo aberto aoFechar={() => aoFechar()} titulo="Link do convite">
          <div className="flex flex-col gap-3">
            <p>
              O convite para <strong>{criado.email}</strong> foi criado, mas{' '}
              <strong>nenhum e-mail foi enviado</strong>. Copie o link abaixo e mande para a pessoa
              por um canal seguro (pessoalmente ou pelo WhatsApp dela).
            </p>
            <p className="break-all">
              <Copiar valor={criado.link} rotulo="Copiar o link do convite" mono />
            </p>
            <Alerta tipo="aviso">
              Este link aparece <strong>só agora</strong>: se fechar esta janela, será preciso
              convidar de novo (isso cancela este). Ele funciona uma única vez e vale até{' '}
              {formatarDataHora(criado.expiraEm)}. Quem tiver o link consegue criar a conta, então
              não o poste em grupo.
            </Alerta>
            <Button onClick={() => aoFechar()}>Já copiei, fechar</Button>
          </div>
        </Dialogo>
      )}
    </>
  );
}

function FormConvite({ rota, aoEnviar }: { rota: string; aoEnviar: (r: ConviteCriado) => void }) {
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
      api<ConviteCriado>(rota, { corpo }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['convites'] });
      aoEnviar(r);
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
        A pessoa cria a própria senha por um link de uso único, que vale por 72 horas. Você nunca vê
        nem escolhe a senha.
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
        Criar convite
      </Button>
    </form>
  );
}
