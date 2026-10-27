import {
  CORPO_ARTIGO_MAX,
  TITULO_ARTIGO_MAX,
  type ArtigoDetalhe,
  type CriarArtigo,
} from '@glpi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto, Campo, Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { ErroDaApi, api, mensagemDeErro } from '@/lib/api';
import { tem, useSessao } from '@/lib/sessao';
import { formatarDataHora } from '@/lib/utils';
import { Cabecalho } from './placeholders';

/** The server's words for what is wrong ("Um artigo público não pode ter um IP..."), or the field messages. */
function textoDoErro(e: unknown): string {
  if (e instanceof ErroDaApi) {
    const campos = Object.values(e.campos);
    if (campos.length > 0) return campos.join(' ');
  }
  return mensagemDeErro(e);
}

/** A new article, or one that exists: write it, review it, publish it for the customers, archive it. */
export function Artigo() {
  const { id } = useParams();
  if (!id || id === 'novo') return <FormularioDoArtigo artigo={null} />;
  return <ArtigoExistente id={id} />;
}

function ArtigoExistente({ id }: { id: string }) {
  const q = useQuery({
    queryKey: ['artigo', id],
    queryFn: () => api<ArtigoDetalhe>(`/api/artigos/${id}`),
  });
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  // A new key when the server's copy changes: the form starts again from what was saved.
  return (
    <FormularioDoArtigo
      key={`${q.data.id}-${q.data.atualizadoEm}-${q.data.arquivado}`}
      artigo={q.data}
    />
  );
}

function FormularioDoArtigo({ artigo }: { artigo: ArtigoDetalhe | null }) {
  const { data: eu } = useSessao();
  const navegar = useNavigate();
  const qc = useQueryClient();
  const podePublicar = eu ? tem(eu, 'publicar_artigos') : false;
  const publico = artigo?.visibilidade === 'publico';
  // A public article is changed only by who may publish (the database says the same).
  const podeEditar = !publico || podePublicar;

  const [titulo, setTitulo] = useState(artigo?.titulo ?? '');
  const [corpo, setCorpo] = useState(artigo?.corpo ?? '');
  const [clienteId, setClienteId] = useState(artigo?.clienteId ?? '');
  const [modelo, setModelo] = useState(artigo?.modeloEquipamento ?? '');
  // Edits not saved yet: the actions below (review, publish, archive) wait for the save, so nothing typed is lost or published unseen.
  const sujo =
    artigo !== null &&
    (titulo !== artigo.titulo ||
      corpo !== artigo.corpo ||
      clienteId !== (artigo.clienteId ?? '') ||
      modelo !== (artigo.modeloEquipamento ?? ''));

  const clientes = useQuery({
    queryKey: ['clientes', 'para-artigo'],
    queryFn: () => api<{ id: string; nome: string }[]>('/api/clientes'),
  });

  const atualizar = (novo: ArtigoDetalhe) => {
    qc.setQueryData(['artigo', novo.id], novo);
    void qc.invalidateQueries({ queryKey: ['artigos'] });
    void qc.invalidateQueries({ queryKey: ['painel-gestor'] });
  };

  const salvar = useMutation({
    mutationFn: () => {
      const dados = {
        titulo,
        corpo,
        clienteId: clienteId || null,
        modeloEquipamento: modelo.trim() || null,
      };
      return artigo
        ? api<ArtigoDetalhe>(`/api/artigos/${artigo.id}`, { metodo: 'PATCH', corpo: dados })
        : api<ArtigoDetalhe>('/api/artigos', { corpo: dados satisfies CriarArtigo });
    },
    onSuccess: (novo) => {
      atualizar(novo);
      if (!artigo) navegar(`/artigos/${novo.id}`, { replace: true });
    },
  });
  const acao = useMutation({
    mutationFn: (nome: 'revisar' | 'publicar' | 'despublicar' | 'arquivar' | 'restaurar') =>
      api<ArtigoDetalhe>(`/api/artigos/${artigo?.id}/${nome}`, { metodo: 'POST', corpo: {} }),
    onSuccess: atualizar,
  });
  const erro = salvar.error ?? acao.error;

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (podeEditar && !salvar.isPending) salvar.mutate();
  }

  return (
    <>
      <Link
        to="/artigos"
        className="mb-3 inline-flex items-center gap-1 text-sm no-underline hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Base de conhecimento
      </Link>
      <Cabecalho titulo={artigo ? artigo.titulo : 'Novo artigo'} />

      {artigo && (
        <dl className="mb-4 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <Dado rotulo="Visibilidade">
            {publico ? 'Público: o cliente lê no portal' : 'Interno: só a equipe'}
            {artigo.arquivado ? ' (arquivado)' : ''}
          </Dado>
          <Dado rotulo="Responsável">{artigo.responsavel}</Dado>
          <Dado rotulo="Última revisão">
            {artigo.revisadoEm
              ? `${formatarDataHora(artigo.revisadoEm)} por ${artigo.revisadoPor ?? '—'}`
              : 'Nunca revisado'}
          </Dado>
          <Dado rotulo="Atualizado em">{formatarDataHora(artigo.atualizadoEm)}</Dado>
          {artigo.chamadoOrigemId && (
            <Dado rotulo="Veio do chamado">
              <Link to={`/chamados/${artigo.chamadoOrigemId}`}>
                {artigo.chamadoOrigemNumero ?? 'ver chamado'}
              </Link>
            </Dado>
          )}
        </dl>
      )}

      {artigo?.paraRevisar && (
        <Alerta tipo="aviso" className="mb-4">
          <p className="flex items-center gap-1 font-medium">
            <AlertTriangle className="size-4" aria-hidden />
            Este artigo não é revisado há mais de seis meses.
          </p>
          <p className="mt-1 text-xs">
            Leia e, se ainda estiver certo, use &quot;Marcar como revisado&quot;.
          </p>
        </Alerta>
      )}
      {publico && !podePublicar && (
        <Alerta tipo="info" className="mb-4">
          Este artigo é público. Só quem tem permissão para publicar altera ou tira do portal.
        </Alerta>
      )}
      {erro && (
        <Alerta tipo="erro" className="mb-4">
          {textoDoErro(erro)}
        </Alerta>
      )}

      <form
        onSubmit={enviar}
        className="mb-6 flex flex-col gap-4 rounded-card border border-border p-4"
      >
        <Campo
          rotulo="Título"
          value={titulo}
          onChange={(e) => setTitulo(e.target.value)}
          maxLength={TITULO_ARTIGO_MAX}
          required
          disabled={!podeEditar}
        />
        <AreaTexto
          rotulo="Texto"
          ajuda="Texto simples, uma ideia por linha. Para o cliente ler, escreva em passos curtos, sem nome de cliente, endereço, IP, ID do AnyDesk ou senha."
          value={corpo}
          onChange={(e) => setCorpo(e.target.value)}
          maxLength={CORPO_ARTIGO_MAX}
          rows={12}
          disabled={!podeEditar}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Selecao
            rotulo="De qual cliente é"
            value={clienteId}
            onChange={(e) => setClienteId(e.target.value)}
            disabled={!podeEditar || publico}
          >
            <option value="">Geral (serve para todos)</option>
            {(clientes.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </Selecao>
          <Campo
            rotulo="Modelo do equipamento (opcional)"
            value={modelo}
            onChange={(e) => setModelo(e.target.value)}
            maxLength={80}
            disabled={!podeEditar}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" carregando={salvar.isPending} disabled={!podeEditar}>
            {artigo ? 'Salvar' : 'Criar artigo'}
          </Button>
        </div>
      </form>

      {artigo && (
        <section aria-label="Ações do artigo" className="mb-6 flex flex-col gap-2">
          <h2 className="font-semibold">Revisão e publicação</h2>
          {sujo && (
            <p className="text-xs text-muted-foreground">
              Salve as mudanças antes de revisar, publicar ou arquivar.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variante="secundario"
              carregando={acao.isPending && acao.variables === 'revisar'}
              onClick={() => acao.mutate('revisar')}
              disabled={sujo}
            >
              Marcar como revisado
            </Button>
            {podePublicar && !publico && (
              <Button
                carregando={acao.isPending && acao.variables === 'publicar'}
                onClick={() => acao.mutate('publicar')}
                disabled={sujo}
              >
                Publicar para os clientes
              </Button>
            )}
            {podePublicar && publico && (
              <Button
                variante="secundario"
                carregando={acao.isPending && acao.variables === 'despublicar'}
                onClick={() => acao.mutate('despublicar')}
                disabled={sujo}
              >
                Tirar do portal
              </Button>
            )}
            <Button
              variante="secundario"
              carregando={
                acao.isPending && (acao.variables === 'arquivar' || acao.variables === 'restaurar')
              }
              onClick={() => acao.mutate(artigo.arquivado ? 'restaurar' : 'arquivar')}
              disabled={sujo || (publico && !podePublicar)}
            >
              {artigo.arquivado ? 'Restaurar' : 'Arquivar'}
            </Button>
          </div>
          {!publico && (
            <p className="text-xs text-muted-foreground">
              {podePublicar
                ? 'Ao publicar, o artigo deixa de ser de um cliente e o sistema confere o título e o texto: não pode ter nome de cliente, endereço, IP, ID do AnyDesk nem senha.'
                : 'Para o cliente ler este artigo, peça a quem pode publicar (gestor) para revisar e publicar.'}
            </p>
          )}
        </section>
      )}

      {artigo && artigo.versoes.length > 0 && (
        <section aria-label="Versões anteriores" className="flex flex-col gap-2">
          <h2 className="font-semibold">Versões anteriores</h2>
          <ul className="flex flex-col divide-y divide-border rounded-card border border-border text-sm">
            {artigo.versoes.map((v) => (
              <li key={v.versao} className="flex flex-wrap justify-between gap-x-3 p-3">
                <span className="break-words">
                  Versão {v.versao}: {v.titulo}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatarDataHora(v.criadoEm)} · {v.autor ?? 'Sistema'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <dt className="text-muted-foreground">{rotulo}:</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
