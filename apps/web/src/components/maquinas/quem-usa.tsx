import type { ContaDoCliente, PessoasDaMaquina } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AvisoDoConvite, type ConviteCriado } from '@/components/convidar';
import { Campo, Selecao } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';

/**
 * "Quem usa este computador": the names the installer asked (or the team typed) and the portal account each one is. The portal uses
 * the link to show a person their own computers first and to warn when they open a ticket on someone else's. Team only; changing it
 * needs the permission to register machines.
 */
export function QuemUsa({ maquinaId, titulo = true }: { maquinaId: string; titulo?: boolean }) {
  const { data: eu } = useSessao();
  const pode = eu ? tem(eu, 'cadastrar_maquinas') : false;
  const podeConvidar = eu ? tem(eu, 'convidar_usuarios') : false;
  const chave = ['pessoas-da-maquina', maquinaId];
  const q = useQuery({
    queryKey: chave,
    queryFn: () => api<PessoasDaMaquina>(`/api/maquinas/${maquinaId}/pessoas`),
  });
  const [nome, setNome] = useState('');
  const [setor, setSetor] = useState('');
  const [email, setEmail] = useState('');
  // "Criar acesso ao portal": the name being turned into an invitation, and what came back.
  const [acessoDe, setAcessoDe] = useState<{ id: string; nome: string; email: string } | null>(
    null,
  );
  const [emailDoAcesso, setEmailDoAcesso] = useState('');
  const [criado, setCriado] = useState<ConviteCriado | null>(null);

  const adicionar = useEnvio(
    (corpo: { nome: string; setor?: string; email?: string }) =>
      api(`/api/maquinas/${maquinaId}/pessoas`, { metodo: 'POST', corpo }),
    [chave],
    () => {
      setNome('');
      setSetor('');
      setEmail('');
    },
  );
  const criarAcesso = useEnvio(
    (v: { pessoaId: string; email: string }) =>
      api<ConviteCriado>(`/api/maquinas/${maquinaId}/pessoas/${v.pessoaId}/acesso`, {
        metodo: 'POST',
        corpo: { email: v.email },
      }),
    [['convites'], ['usuarios']],
  );
  const ligar = useEnvio(
    (v: { pessoaId: string; usuarioId: string | null }) =>
      api(`/api/maquinas/${maquinaId}/pessoas/${v.pessoaId}`, {
        metodo: 'PATCH',
        corpo: { usuarioId: v.usuarioId },
      }),
    [chave],
  );
  const remover = useEnvio(
    (pessoaId: string) =>
      api(`/api/maquinas/${maquinaId}/pessoas/${pessoaId}`, { metodo: 'DELETE' }),
    [chave],
  );

  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  const { pessoas, contas } = q.data;
  const erro = adicionar.erroGeral ?? ligar.erroGeral ?? remover.erroGeral;

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (adicionar.isPending || nome.trim().length < 2) return;
    adicionar.mutate({
      nome: nome.trim(),
      ...(setor.trim() ? { setor: setor.trim() } : {}),
      ...(email.trim() ? { email: email.trim() } : {}),
    });
  }

  return (
    <section aria-label="Pessoas deste computador" className="flex flex-col gap-3">
      {titulo && <h3 className="font-semibold">Quem usa este computador</h3>}
      <p className="text-xs text-muted-foreground">
        Ligue cada nome à conta da pessoa no portal. O portal mostra para ela os computadores dela
        primeiro e avisa, sem impedir, quando ela abrir um chamado em outro computador. Os outros
        usuários não veem os nomes.
      </p>
      {erro && <Alerta tipo="erro">{mensagemDeErro(erro)}</Alerta>}
      {pessoas.length === 0 ? (
        <p className="text-muted-foreground">
          Ninguém informado ainda.
          {pode ? ' Adicione abaixo quem usa este computador.' : ''}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
          {pessoas.map((p) => {
            const conta = sugerida(p.email, contas);
            return (
              <li key={p.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-end">
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">{p.nome}</p>
                  <p className="text-xs text-muted-foreground break-words">
                    {[
                      p.setor,
                      p.email,
                      p.informadoPor === 'instalador'
                        ? 'informado na instalação'
                        : 'cadastrado pela equipe',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {pode ? (
                  <>
                    <Selecao
                      rotulo={`Conta de ${p.nome} no portal`}
                      value={p.usuarioId ?? ''}
                      disabled={ligar.isPending}
                      onChange={(e) =>
                        ligar.mutate({ pessoaId: p.id, usuarioId: e.target.value || null })
                      }
                      className="sm:w-64"
                    >
                      <option value="">Sem conta ligada</option>
                      {contas.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nome} ({c.email})
                        </option>
                      ))}
                    </Selecao>
                    {!p.usuarioId && conta && (
                      <Button
                        variante="secundario"
                        tamanho="pequeno"
                        carregando={ligar.isPending}
                        onClick={() => ligar.mutate({ pessoaId: p.id, usuarioId: conta.id })}
                        aria-label={`Ligar ${p.nome} à conta ${conta.email}`}
                      >
                        Ligar à conta do mesmo e-mail
                      </Button>
                    )}
                    {!p.usuarioId && !conta && podeConvidar && (
                      <Button
                        variante="secundario"
                        tamanho="pequeno"
                        onClick={() => {
                          setEmailDoAcesso(p.email ?? '');
                          setAcessoDe({ id: p.id, nome: p.nome, email: p.email ?? '' });
                        }}
                        aria-label={`Criar acesso ao portal para ${p.nome}`}
                      >
                        Criar acesso ao portal
                      </Button>
                    )}
                    <Button
                      variante="secundario"
                      tamanho="pequeno"
                      carregando={remover.isPending && remover.variables === p.id}
                      onClick={() => remover.mutate(p.id)}
                      aria-label={`Remover ${p.nome} da lista`}
                    >
                      Remover
                    </Button>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {p.usuarioNome ? `Conta: ${p.usuarioNome}` : 'Sem conta ligada'}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {pode && contas.length === 0 && pessoas.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Este cliente ainda não tem usuário no portal. Quando a equipe do cliente tiver contas,
          elas aparecem aqui para ligar.
        </p>
      )}
      {pode && (
        <form
          onSubmit={enviar}
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          aria-label="Adicionar pessoa a este computador"
        >
          <Campo
            rotulo="Nome completo"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            maxLength={80}
            autoComplete="off"
            erro={adicionar.campos.nome}
            className="sm:flex-1"
          />
          <Campo
            rotulo="E-mail (opcional)"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
            erro={adicionar.campos.email}
            className="sm:w-64"
          />
          <Campo
            rotulo="Setor (opcional)"
            value={setor}
            onChange={(e) => setSetor(e.target.value)}
            maxLength={60}
            autoComplete="off"
            erro={adicionar.campos.setor}
            className="sm:w-52"
          />
          <Button type="submit" carregando={adicionar.isPending} disabled={nome.trim().length < 2}>
            Adicionar
          </Button>
        </form>
      )}
      <AvisoDoConvite criado={criado} aoFechar={() => setCriado(null)} />
      <Dialogo
        aberto={acessoDe !== null}
        aoFechar={() => setAcessoDe(null)}
        titulo={`Criar acesso ao portal para ${acessoDe?.nome ?? ''}`}
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!acessoDe || criarAcesso.isPending) return;
            criarAcesso.mutate(
              { pessoaId: acessoDe.id, email: emailDoAcesso.trim() },
              {
                onSuccess: (r) => {
                  setAcessoDe(null);
                  setCriado(r);
                },
              },
            );
          }}
        >
          <p className="text-muted-foreground">
            A pessoa poderá abrir chamados e ver os computadores da unidade deste computador. Ela
            mesma escolhe a senha, por um link de uso único.
          </p>
          {criarAcesso.erroGeral && (
            <Alerta tipo="erro">{mensagemDeErro(criarAcesso.erroGeral)}</Alerta>
          )}
          <Campo
            rotulo="E-mail da pessoa"
            type="email"
            value={emailDoAcesso}
            onChange={(e) => setEmailDoAcesso(e.target.value)}
            maxLength={120}
            autoComplete="off"
            spellCheck={false}
            required
            autoFocus
            erro={criarAcesso.campos.email}
          />
          <Button type="submit" carregando={criarAcesso.isPending}>
            Criar convite
          </Button>
        </form>
      </Dialogo>
    </section>
  );
}

/** The portal account of the customer that has exactly the e-mail typed for the name (the team still confirms with one click). */
function sugerida(email: string | null, contas: ContaDoCliente[]): ContaDoCliente | undefined {
  if (!email) return undefined;
  return contas.find((c) => c.email.toLowerCase() === email.toLowerCase());
}
