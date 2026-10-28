import {
  LIMITES_CHAMADO_PORTAL,
  URGENCIAS_PORTAL,
  type NovoChamadoPortalResposta,
  type Urgencia,
} from '@glpi/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto, Campo, Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import { guardarPessoa, lembrarPessoa, usePcEu } from '@/lib/pc';

const OUTRA = '__outra';

/**
 * Open a ticket about THIS computer: who is opening (a name of the list, or "outra pessoa"), a short title and what is happening. That
 * is all that is asked; the urgency starts at "Média" and the technician may change it. The name is told by the person, not proven.
 */
export function PcNovoChamado() {
  const eu = usePcEu();
  if (eu.isPending) return <Carregando />;
  if (eu.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(eu.error)} tentarDeNovo={() => void eu.refetch()} />
    );
  }
  return <Formulario pessoas={eu.data.pessoas} />;
}

function Formulario({
  pessoas,
}: {
  pessoas: { id: string; nome: string; setor: string | null }[];
}) {
  const qc = useQueryClient();
  const lembrada = lembrarPessoa();
  const lista = pessoas.map((p) => p.nome);
  // Nobody listed for this computer: only the name field. Otherwise the last pick is offered again.
  const [escolha, setEscolha] = useState(
    lista.length === 0 ? OUTRA : lista.includes(lembrada) ? lembrada : '',
  );
  const [outraPessoa, setOutraPessoa] = useState('');
  const [titulo, setTitulo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [urgencia, setUrgencia] = useState<Urgencia>('media');
  const [contato, setContato] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [aberto, setAberto] = useState<NovoChamadoPortalResposta | null>(null);
  // One key per attempt: a second tap (or a lost answer) returns the same ticket instead of making another.
  const chave = useRef<string>(crypto.randomUUID());

  const nomeFinal = escolha === OUTRA ? outraPessoa.trim() : escolha;
  const exemplo = URGENCIAS_PORTAL.find((u) => u.valor === urgencia);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setEnviando(true);
    setErro(null);
    setCampos({});
    try {
      const r = await api<NovoChamadoPortalResposta>('/api/portal/chamados', {
        corpo: {
          pessoaInformada: nomeFinal,
          titulo: titulo.trim(),
          descricao: descricao.trim(),
          urgencia,
          chaveEnvio: chave.current,
          ...(contato.trim() ? { contatoRetorno: contato.trim() } : {}),
        },
      });
      if (escolha && escolha !== OUTRA) guardarPessoa(escolha);
      await qc.invalidateQueries({ queryKey: ['pc'] });
      setAberto(r);
    } catch (err) {
      if (err instanceof ErroDaApi && Object.keys(err.campos).length > 0) setCampos(err.campos);
      else setErro(mensagemDeErro(err));
    } finally {
      setEnviando(false);
    }
  }

  if (aberto) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold">Chamado aberto</h1>
        <Alerta tipo="sucesso">
          O chamado <strong className="font-mono break-all">{aberto.numero}</strong> foi aberto e a
          equipe já foi avisada. O primeiro atendimento é {aberto.prazoPrimeiroAtendimento}.
        </Alerta>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/pc/chamados"
            className="inline-flex min-h-11 items-center rounded-control bg-accent px-4 font-medium text-accent-foreground no-underline"
          >
            Ver os chamados deste computador
          </Link>
          <button
            type="button"
            onClick={() => {
              chave.current = crypto.randomUUID();
              setAberto(null);
              setTitulo('');
              setDescricao('');
              setContato('');
              setUrgencia('media');
            }}
            className="inline-flex min-h-11 items-center rounded-control border border-border px-4 font-medium"
          >
            Abrir outro
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4" noValidate>
      <h1 className="text-xl font-semibold">Abrir chamado</h1>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}

      {lista.length > 0 && (
        <Selecao
          rotulo="Quem está abrindo o chamado?"
          value={escolha}
          onChange={(e) => setEscolha(e.target.value)}
          erro={escolha === '' ? campos.pessoaInformada : undefined}
          required
        >
          <option value="" disabled>
            Escolha o seu nome
          </option>
          {pessoas.map((p) => (
            <option key={p.id} value={p.nome}>
              {p.setor ? `${p.nome} (${p.setor})` : p.nome}
            </option>
          ))}
          <option value={OUTRA}>Outra pessoa</option>
        </Selecao>
      )}
      {escolha === OUTRA && (
        <Campo
          rotulo="Seu nome"
          value={outraPessoa}
          onChange={(e) => setOutraPessoa(e.target.value)}
          maxLength={80}
          autoComplete="off"
          erro={campos.pessoaInformada}
          required
        />
      )}

      <Campo
        rotulo="Título (poucas palavras)"
        value={titulo}
        onChange={(e) => setTitulo(e.target.value)}
        maxLength={LIMITES_CHAMADO_PORTAL.titulo}
        autoComplete="off"
        erro={campos.titulo}
        required
      />
      <AreaTexto
        rotulo="O que está acontecendo?"
        value={descricao}
        onChange={(e) => setDescricao(e.target.value)}
        rows={5}
        maxLength={LIMITES_CHAMADO_PORTAL.descricao}
        erro={campos.descricao}
        ajuda="Conte o que você viu e quando começou. Não escreva senhas."
        required
      />
      <Selecao
        rotulo="Quão urgente é?"
        value={urgencia}
        onChange={(e) => setUrgencia(e.target.value as Urgencia)}
        erro={campos.urgencia}
      >
        {URGENCIAS_PORTAL.map((u) => (
          <option key={u.valor} value={u.valor}>
            {u.rotulo}
          </option>
        ))}
      </Selecao>
      {exemplo && <p className="-mt-2 text-sm text-muted-foreground">{exemplo.exemplo}</p>}
      <Campo
        rotulo="Telefone ou ramal para retorno (opcional)"
        value={contato}
        onChange={(e) => setContato(e.target.value)}
        maxLength={LIMITES_CHAMADO_PORTAL.contato}
        autoComplete="off"
        inputMode="tel"
        erro={campos.contatoRetorno}
      />
      <Button type="submit" carregando={enviando} disabled={nomeFinal.length < 2}>
        Abrir chamado
      </Button>
    </form>
  );
}
