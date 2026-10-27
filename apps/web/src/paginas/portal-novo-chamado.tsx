import {
  abrirChamadoPortalSchema,
  formatarDataHoraCliente,
  URGENCIAS_PORTAL,
  type AbrirChamadoPortalInput,
  type ChamadoPortalResumo,
  type FormularioChamadoPortal,
  type NovoChamadoPortalResposta,
  type Urgencia,
} from '@glpi/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { SugestoesDeArtigos } from '@/components/portal/sugestoes-de-artigos';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto, Campo, Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import { enviarAnexoChamado, formatarTamanho } from '@/lib/anexos-portal';
import {
  apagarRascunho,
  armazemDoAparelho,
  CAMPOS_VAZIOS,
  chaveAoAlterar,
  EVENTO_SAIDA_RASCUNHO,
  gerarChaveEnvio,
  lerRascunhoGuardado,
  salvarRascunho,
  temRascunhoVivo,
  type CamposRascunho,
} from '@/lib/rascunho';
import { useSessao } from '@/lib/sessao';
import { Cabecalho } from './placeholders';

// "Abrir chamado" (docs/etapa-4.md, step 8). The API validates everything; the form checks the
// same rules first (shared schema) so the customer sees the message next to the field.

type CampoFormulario = keyof CamposRascunho | 'anexos';

/** Visual order: also the order in which focus moves to the first invalid field. */
const ORDEM_CAMPOS: CampoFormulario[] = [
  'maquinaId',
  'unidadeId',
  'urgencia',
  'titulo',
  'categoriaId',
  'descricao',
  'anexos',
  'contatoRetorno',
];

/** Element that receives focus for each field (the first radio for urgency). */
const ID_FOCO: Record<CampoFormulario, string> = {
  maquinaId: 'chamado-maquina',
  unidadeId: 'chamado-unidade',
  urgencia: 'chamado-urgencia-critica',
  titulo: 'chamado-titulo',
  categoriaId: 'chamado-categoria',
  descricao: 'chamado-descricao',
  anexos: 'chamado-anexos',
  contatoRetorno: 'chamado-contato',
};

const MSG_FALHA_CONEXAO = 'Não foi possível enviar. Verifique sua conexão e tente de novo.';
const TEMPO_RASCUNHO_MS = 500;

const classeBotaoPrimario =
  'inline-flex min-h-11 items-center justify-center rounded-control bg-accent px-4 font-medium text-accent-foreground no-underline hover:bg-accent-hover sm:min-h-9';
const classeBotaoSecundario =
  'inline-flex min-h-11 items-center justify-center rounded-control border border-border bg-background px-4 font-medium no-underline hover:bg-surface sm:min-h-9';

interface Falha {
  nome: string;
  mensagem: string;
}

interface Concluido {
  resposta: NovoChamadoPortalResposta;
  falhas: Falha[];
}

/** Customer's account and ticket form data. Shown only after the form data has loaded. */
export function PortalNovoChamado() {
  const q = useQuery({
    queryKey: ['portal', 'formulario-chamado'],
    queryFn: () => api<FormularioChamadoPortal>('/api/portal/formulario-chamado'),
  });
  const [concluido, setConcluido] = useState<Concluido | null>(null);

  if (concluido) return <Confirmacao concluido={concluido} />;

  return (
    <>
      <Cabecalho titulo="Abrir chamado" />
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && <FormularioChamado formulario={q.data} aoConcluir={setConcluido} />}
    </>
  );
}

/** Starting values: the draft when it is recent, otherwise the defaults (one machine preselected). */
function estadoInicial(
  f: FormularioChamadoPortal,
  rascunho: CamposRascunho | null,
  maquinaDoEndereco: string | null = null,
): CamposRascunho {
  const base = estadoDoRascunho(f, rascunho);
  // "Abrir chamado" on a machine (?maquina=): that machine, when the customer really has it (nothing else is trusted).
  if (maquinaDoEndereco && f.maquinas.some((m) => m.id === maquinaDoEndereco)) {
    return { ...base, maquinaId: maquinaDoEndereco };
  }
  return base;
}

function estadoDoRascunho(
  f: FormularioChamadoPortal,
  rascunho: CamposRascunho | null,
): CamposRascunho {
  if (!rascunho) {
    // One machine in the company, or exactly one the team linked to this person: that one is chosen to start with.
    const minhas = f.maquinas.filter((m) => m.minha);
    const unicaMaquina =
      f.maquinas.length === 1 ? f.maquinas[0] : minhas.length === 1 ? minhas[0] : undefined;
    return { ...CAMPOS_VAZIOS, maquinaId: unicaMaquina?.id ?? '' };
  }
  const urgencia = URGENCIAS_PORTAL.some((u) => u.valor === rascunho.urgencia)
    ? rascunho.urgencia
    : '';
  return {
    maquinaId: f.maquinas.some((m) => m.id === rascunho.maquinaId) ? rascunho.maquinaId : '',
    unidadeId: f.unidades.some((u) => u.id === rascunho.unidadeId) ? rascunho.unidadeId : '',
    urgencia,
    titulo: rascunho.titulo.slice(0, 80),
    categoriaId: f.categorias.some((c) => c.id === rascunho.categoriaId)
      ? rascunho.categoriaId
      : '',
    descricao: rascunho.descricao.slice(0, 5000),
    contatoRetorno: rascunho.contatoRetorno.slice(0, 60),
  };
}

/**
 * Only what the form shows, trimmed; the schema is the one the API uses. The send key goes with
 * it, so the API answers a retry of this same send with the ticket it already created.
 */
function montarCorpo(
  c: CamposRascunho,
  mostrarUnidade: boolean,
  chaveEnvio: string,
): AbrirChamadoPortalInput {
  const corpo: AbrirChamadoPortalInput = {
    urgencia: c.urgencia as Urgencia,
    titulo: c.titulo.trim(),
    descricao: c.descricao.trim(),
    chaveEnvio,
  };
  if (c.maquinaId) corpo.maquinaId = c.maquinaId;
  if (mostrarUnidade && c.unidadeId) corpo.unidadeId = c.unidadeId;
  if (c.categoriaId) corpo.categoriaId = c.categoriaId;
  if (c.contatoRetorno.trim()) corpo.contatoRetorno = c.contatoRetorno.trim();
  return corpo;
}

function FormularioChamado({
  formulario: f,
  aoConcluir,
}: {
  formulario: FormularioChamadoPortal;
  aoConcluir: (c: Concluido) => void;
}) {
  const sessao = useSessao().data;
  const usuarioId = sessao?.id ?? '';
  const qc = useQueryClient();

  // Restored once, when the form opens (a draft older than 24 h is deleted by the read).
  const [restaurado] = useState(() => (usuarioId ? lerRascunhoGuardado(usuarioId) : null));
  const [parametros] = useSearchParams();
  const maquinaDoEndereco = parametros.get('maquina');
  // The machine the shortcut of the desktop (or "Abrir chamado" on a machine) chose, when the customer really has it.
  const maquinaDoAtalho = f.maquinas.find((m) => m.id === maquinaDoEndereco) ?? null;
  const [campos, setCampos] = useState<CamposRascunho>(() =>
    estadoInicial(f, restaurado?.campos ?? null, maquinaDoEndereco),
  );
  const camposRef = useRef(campos);
  // The send key of this form: created at the first change, kept for every retry, dropped when
  // the ticket is sent. A restored draft brings back the key it was saved with.
  const chaveRef = useRef<string | null>(restaurado?.chaveEnvio ?? null);
  // The key the saved draft holds (null until a save works). If the draft runs out while the form
  // stays open, the next send gets a new key, as after a restart.
  const chaveNoRascunho = useRef<string | null>(restaurado?.chaveEnvio ?? null);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [erros, setErros] = useState<Partial<Record<CampoFormulario, string>>>({});
  const [erroGeral, setErroGeral] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [rascunhoSalvo, setRascunhoSalvo] = useState(false);
  const alterou = useRef(false);
  const encerrado = useRef(false);
  const temporizador = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Step 13: a send refused with 409 means this send key already went with other text, so the
  // first send may have created the ticket. The key stays; the form stays blocked until the
  // person checks "Meus chamados" and confirms that nothing was registered.
  const [conflito, setConflito] = useState(false);
  const recentes = useQuery({
    queryKey: ['portal', 'chamados', 'recentes-do-envio'],
    queryFn: () => api<ChamadoPortalResumo[]>('/api/portal/chamados?encerrados=true'),
    enabled: conflito,
    staleTime: 0,
    select: (lista) => lista.slice(0, 3),
  });

  const mostrarUnidade = f.unidades.length > 1 && campos.maquinaId === '';
  // "Your" computers (the team linked them to this account) and the warning for the choice of another one.
  const minhasMaquinas = f.maquinas.filter((m) => m.minha);
  const escolhida = f.maquinas.find((m) => m.id === campos.maquinaId);
  const escolhidaDeOutro =
    minhasMaquinas.length > 0 && escolhida && !escolhida.minha ? escolhida : null;

  const gravar = () => {
    clearTimeout(temporizador.current);
    if (encerrado.current || !alterou.current || !usuarioId) return;
    // The draft ran out (24 h after its first save) while the form stayed open: a new envio.
    if (chaveNoRascunho.current && !temRascunhoVivo(usuarioId)) {
      chaveRef.current = gerarChaveEnvio();
      chaveNoRascunho.current = null;
    }
    const salvou = salvarRascunho(
      usuarioId,
      camposRef.current,
      Date.now(),
      armazemDoAparelho(),
      chaveRef.current ?? undefined,
    );
    if (salvou && chaveRef.current) chaveNoRascunho.current = chaveRef.current;
    setRascunhoSalvo(salvou);
  };

  // Stop any pending save when the form leaves the screen (also on logout).
  // A reload or closing the tab must not lose the last 500 ms of typing: save right away.
  useEffect(() => {
    encerrado.current = false;
    const aoSairDaPagina = () => {
      if (!encerrado.current && alterou.current && usuarioId) {
        salvarRascunho(usuarioId, camposRef.current);
      }
    };
    // Logout while a save is pending: drop it, the draft is being deleted.
    const aoSair = () => {
      encerrado.current = true;
      clearTimeout(temporizador.current);
    };
    window.addEventListener('pagehide', aoSairDaPagina);
    window.addEventListener(EVENTO_SAIDA_RASCUNHO, aoSair);
    return () => {
      window.removeEventListener('pagehide', aoSairDaPagina);
      window.removeEventListener(EVENTO_SAIDA_RASCUNHO, aoSair);
      encerrado.current = true;
      clearTimeout(temporizador.current);
    };
  }, [usuarioId]);

  const alterar = (parcial: Partial<CamposRascunho>) => {
    alterou.current = true;
    // First change of any field: this form's send key is created (and kept until it is sent).
    chaveRef.current = chaveAoAlterar(chaveRef.current);
    const novo = { ...camposRef.current, ...parcial };
    camposRef.current = novo;
    setCampos(novo);
    clearTimeout(temporizador.current);
    temporizador.current = setTimeout(gravar, TEMPO_RASCUNHO_MS);
  };

  const focarPrimeiroComErro = (errosNovos: Partial<Record<CampoFormulario, string>>) => {
    const primeiro = ORDEM_CAMPOS.find((c) => errosNovos[c]);
    if (primeiro) document.getElementById(ID_FOCO[primeiro])?.focus();
  };

  const validarAnexos = (): string | null => {
    if (!f.anexos.ativo || arquivos.length === 0) return null;
    if (arquivos.length > f.anexos.arquivos) {
      return `Escolha até ${f.anexos.arquivos} arquivos.`;
    }
    const grande = arquivos.find((a) => a.size > f.anexos.bytesPorArquivo);
    if (grande) {
      return `O arquivo ${grande.name} passa de ${formatarTamanho(f.anexos.bytesPorArquivo)}.`;
    }
    const total = arquivos.reduce((soma, a) => soma + a.size, 0);
    if (total > f.anexos.bytesTotal) {
      return `Os arquivos juntos passam de ${formatarTamanho(f.anexos.bytesTotal)}.`;
    }
    return null;
  };

  /**
   * The person checked "Meus chamados" and the ticket is not there. Only this action makes a new
   * send key (the draft stores it at once); the next send is then a new attempt.
   */
  const conferiNaoRegistrado = () => {
    chaveRef.current = gerarChaveEnvio();
    chaveNoRascunho.current = null;
    if (
      usuarioId &&
      salvarRascunho(
        usuarioId,
        camposRef.current,
        Date.now(),
        armazemDoAparelho(),
        chaveRef.current,
      )
    ) {
      chaveNoRascunho.current = chaveRef.current;
    }
    setConflito(false);
  };

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (enviando || conflito) return;

    // A form restored without a key (saved before step 12) gets one here.
    chaveRef.current = chaveAoAlterar(chaveRef.current);
    const corpo = montarCorpo(campos, mostrarUnidade, chaveRef.current);
    const errosNovos: Partial<Record<CampoFormulario, string>> = {};
    const valida = abrirChamadoPortalSchema.safeParse(corpo);
    if (!valida.success) {
      for (const problema of valida.error.issues) {
        const campo = String(problema.path[0] ?? '') as CampoFormulario;
        errosNovos[campo] ??= problema.message;
      }
    }
    const erroAnexo = validarAnexos();
    if (erroAnexo) errosNovos.anexos = erroAnexo;

    setErroGeral(null);
    setErros(errosNovos);
    if (Object.keys(errosNovos).length > 0) {
      focarPrimeiroComErro(errosNovos);
      return;
    }

    setEnviando(true);
    try {
      const resposta = await api<NovoChamadoPortalResposta>('/api/portal/chamados', {
        corpo,
      });
      // The ticket exists: the draft and the send key go, and no more saves from this form.
      encerrado.current = true;
      clearTimeout(temporizador.current);
      chaveRef.current = null;
      chaveNoRascunho.current = null;
      if (usuarioId) apagarRascunho(usuarioId);
      void qc.invalidateQueries({ queryKey: ['portal'] });

      // One file per request. A failed file does not undo the ticket.
      const falhas: Falha[] = [];
      for (const arquivo of arquivos) {
        try {
          await enviarAnexoChamado(resposta.id, arquivo);
        } catch (err) {
          falhas.push({ nome: arquivo.name, mensagem: mensagemDeErro(err) });
        }
      }
      aoConcluir({ resposta, falhas });
    } catch (err) {
      // 409: this key already went with other text, so the first send may have created the
      // ticket. The key is KEPT (never rotated here): only "Conferi: o chamado não foi
      // registrado" makes a new one. The draft holds the same key, and the form is blocked.
      if (err instanceof ErroDaApi && err.status === 409) {
        if (usuarioId) {
          const salvou = salvarRascunho(
            usuarioId,
            camposRef.current,
            Date.now(),
            armazemDoAparelho(),
            chaveRef.current ?? undefined,
          );
          if (salvou && chaveRef.current) chaveNoRascunho.current = chaveRef.current;
        }
        setErros({});
        setErroGeral(null);
        setConflito(true);
        return;
      }
      // A failed send (network, 5xx) keeps the same key on purpose: the retry reuses it.
      const conexao = err instanceof ErroDaApi && err.status === 0;
      const campoDaApi: Partial<Record<CampoFormulario, string>> = {};
      let geral: string | null = null;
      if (err instanceof ErroDaApi) {
        for (const [chave, mensagem] of Object.entries(err.campos)) {
          if ((ORDEM_CAMPOS as string[]).includes(chave)) {
            campoDaApi[chave as CampoFormulario] = mensagem;
          } else {
            geral ??= mensagem;
          }
        }
        if (Object.keys(campoDaApi).length === 0) geral = err.mensagem;
      }
      if (conexao) geral = MSG_FALHA_CONEXAO;
      else if (!(err instanceof ErroDaApi)) geral = mensagemDeErro(err);
      setErros(campoDaApi);
      setErroGeral(geral);
      focarPrimeiroComErro(campoDaApi);
    } finally {
      setEnviando(false);
    }
  };

  const tamanhoTitulo = campos.titulo.length;
  const tamanhoDescricao = campos.descricao.length;

  return (
    <form
      noValidate
      onSubmit={(e) => void enviar(e)}
      onBlur={gravar}
      className="flex max-w-2xl flex-col gap-6"
    >
      {rascunhoSalvo && (
        <p role="status" className="text-sm text-muted-foreground">
          Rascunho salvo neste aparelho
        </p>
      )}

      {conflito && (
        <AvisoEnvioAnterior
          recentes={recentes.data}
          carregando={recentes.isPending}
          falhou={recentes.isError}
          aoConferir={conferiNaoRegistrado}
        />
      )}

      {erroGeral && (
        <div id="chamado-erro-geral">
          <Alerta tipo="erro">{erroGeral}</Alerta>
        </div>
      )}

      {maquinaDoAtalho && campos.maquinaId === maquinaDoAtalho.id && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface p-3"
        >
          <p className="min-w-0 break-words">
            Você está abrindo um chamado para o computador <strong>{maquinaDoAtalho.nome}</strong>
            {maquinaDoAtalho.setor ? ` (${maquinaDoAtalho.setor})` : ''}.
          </p>
          <Button
            variante="secundario"
            tamanho="pequeno"
            type="button"
            onClick={() => {
              alterar({ maquinaId: '' });
              document.getElementById('chamado-maquina')?.focus();
            }}
          >
            Não é este? Trocar
          </Button>
        </div>
      )}

      {f.maquinas.length > 0 && (
        <Selecao
          id="chamado-maquina"
          rotulo="Máquina (opcional)"
          value={campos.maquinaId}
          onChange={(e) => alterar({ maquinaId: e.target.value })}
          erro={erros.maquinaId}
          className="min-w-0"
        >
          <option value="">Sem máquina específica</option>
          {minhasMaquinas.length > 0 ? (
            <>
              <optgroup
                label={minhasMaquinas.length === 1 ? 'Seu computador' : 'Seus computadores'}
              >
                {minhasMaquinas.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.setor ? `${m.nome} (${m.setor})` : m.nome}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Outros computadores da empresa">
                {f.maquinas
                  .filter((m) => !m.minha)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.setor ? `${m.nome} (${m.setor})` : m.nome}
                    </option>
                  ))}
              </optgroup>
            </>
          ) : (
            f.maquinas.map((m) => (
              <option key={m.id} value={m.id}>
                {m.setor ? `${m.nome} (${m.setor})` : m.nome}
              </option>
            ))
          )}
        </Selecao>
      )}

      {/* Never blocks: the person may know better (a colleague's computer, a shared one). It only makes them look twice. */}
      {escolhidaDeOutro && (
        <div role="status">
          <Alerta tipo="aviso">
            <p>
              Você costuma usar {minhasMaquinas.length === 1 ? 'o computador' : 'os computadores'}{' '}
              <strong className="break-words">
                {minhasMaquinas.map((m) => m.nome).join(', ')}
              </strong>
              . O computador escolhido,{' '}
              <strong className="break-words">{escolhidaDeOutro.nome}</strong>, não é um deles. Tem
              certeza de que o problema é nele? Se for, é só continuar.
            </p>
          </Alerta>
        </div>
      )}

      {mostrarUnidade && (
        <Selecao
          id="chamado-unidade"
          rotulo="Unidade"
          value={campos.unidadeId}
          onChange={(e) => alterar({ unidadeId: e.target.value })}
          erro={erros.unidadeId}
        >
          <option value="">Escolha uma unidade</option>
          {f.unidades.map((u) => (
            <option key={u.id} value={u.id}>
              {u.nome}
            </option>
          ))}
        </Selecao>
      )}

      <fieldset
        className="grid gap-2 md:grid-cols-2"
        aria-describedby={erros.urgencia ? 'chamado-urgencia-erro' : undefined}
      >
        <legend className="mb-1 font-medium">Urgência</legend>
        {URGENCIAS_PORTAL.map((u) => (
          <label
            key={u.valor}
            className="flex min-h-11 cursor-pointer gap-3 rounded-card border border-border p-3 has-[:checked]:border-accent has-[:checked]:bg-surface"
          >
            <input
              id={`chamado-urgencia-${u.valor}`}
              type="radio"
              name="urgencia"
              value={u.valor}
              checked={campos.urgencia === u.valor}
              onChange={() => alterar({ urgencia: u.valor })}
              aria-invalid={erros.urgencia ? true : undefined}
              className="mt-1 size-5 shrink-0 accent-accent"
            />
            <span className="min-w-0">
              <span className="block font-medium">{u.rotulo}</span>
              <span className="block text-sm text-muted-foreground">{u.exemplo}</span>
              <span className="block text-sm">Primeiro atendimento em até {u.prazo}</span>
            </span>
          </label>
        ))}
        {erros.urgencia && (
          <p id="chamado-urgencia-erro" className="text-xs text-destructive md:col-span-2">
            {erros.urgencia}
          </p>
        )}
      </fieldset>

      <Campo
        id="chamado-titulo"
        rotulo="Título curto"
        type="text"
        maxLength={80}
        placeholder="Ex.: Sem internet no financeiro"
        value={campos.titulo}
        onChange={(e) => alterar({ titulo: e.target.value })}
        erro={erros.titulo}
        ajuda={<span className="tabular-nums">{tamanhoTitulo}/80</span>}
      />

      <SugestoesDeArtigos titulo={campos.titulo} />

      <Selecao
        id="chamado-categoria"
        rotulo="Categoria (opcional)"
        value={campos.categoriaId}
        onChange={(e) => alterar({ categoriaId: e.target.value })}
        erro={erros.categoriaId}
      >
        <option value="">Sem categoria</option>
        {f.categorias.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
          </option>
        ))}
      </Selecao>

      <AreaTexto
        id="chamado-descricao"
        rotulo="Descrição"
        maxLength={5000}
        rows={5}
        value={campos.descricao}
        onChange={(e) => alterar({ descricao: e.target.value })}
        erro={erros.descricao}
        ajuda={
          <>
            Conte quando começou e o que você já tentou.{' '}
            <span className="block tabular-nums">{tamanhoDescricao}/5000</span>
          </>
        }
      />

      <div className="flex flex-col gap-2">
        <label htmlFor="chamado-anexos" className="font-medium">
          Anexos (opcional)
        </label>
        {f.anexos.ativo ? (
          <>
            <p id="chamado-anexos-ajuda" className="text-xs text-muted-foreground">
              Fotos (JPEG, PNG ou WEBP) ou PDF. Até {f.anexos.arquivos} arquivos, de{' '}
              {formatarTamanho(f.anexos.bytesPorArquivo)} cada, e{' '}
              {formatarTamanho(f.anexos.bytesTotal)} no total.
            </p>
            <input
              id="chamado-anexos"
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,application/pdf"
              aria-describedby={
                erros.anexos ? 'chamado-anexos-ajuda chamado-anexos-erro' : 'chamado-anexos-ajuda'
              }
              aria-invalid={erros.anexos ? true : undefined}
              onChange={(e) => {
                const novos = Array.from(e.target.files ?? []);
                if (novos.length > 0) setArquivos((atuais) => [...atuais, ...novos]);
                e.target.value = '';
              }}
              className="block w-full min-w-0 text-sm file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-control file:border file:border-border file:bg-background file:px-3 file:font-medium sm:file:min-h-9"
            />
            {arquivos.length > 0 && (
              <ul aria-label="Arquivos escolhidos" className="flex flex-col gap-2">
                {arquivos.map((a, i) => (
                  <li
                    key={`${a.name}-${i}`}
                    className="flex min-w-0 items-center justify-between gap-3 rounded-card border border-border px-3 py-2"
                  >
                    <span className="min-w-0 text-sm break-all">
                      {a.name}{' '}
                      <span className="text-muted-foreground">({formatarTamanho(a.size)})</span>
                    </span>
                    <Button
                      type="button"
                      variante="fantasma"
                      className="shrink-0 px-2"
                      aria-label={`Remover ${a.name}`}
                      onClick={() => setArquivos((atuais) => atuais.filter((_, j) => j !== i))}
                    >
                      Remover
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {erros.anexos && (
              <p id="chamado-anexos-erro" className="text-xs text-destructive">
                {erros.anexos}
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            O envio de arquivos ainda não está disponível. Descreva o problema com o máximo de
            detalhes.
          </p>
        )}
      </div>

      <section aria-labelledby="chamado-contato-titulo" className="flex flex-col gap-3">
        <h2 id="chamado-contato-titulo" className="text-lg font-semibold">
          Contato para retorno
        </h2>
        <p className="text-sm break-words">
          Vamos responder para {f.conta.nome} ({f.conta.email}).
        </p>
        <Campo
          id="chamado-contato"
          rotulo="Outro telefone ou ramal"
          type="text"
          maxLength={60}
          value={campos.contatoRetorno}
          onChange={(e) => alterar({ contatoRetorno: e.target.value })}
          erro={erros.contatoRetorno}
          ajuda="Opcional. Use só se o retorno deve ir para outro número."
        />
      </section>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button
          type="submit"
          carregando={enviando}
          disabled={conflito}
          aria-describedby={conflito ? 'chamado-envio-bloqueado' : undefined}
          className="w-full sm:w-auto"
        >
          {enviando ? 'Enviando…' : 'Enviar chamado'}
        </Button>
        {conflito && (
          <p id="chamado-envio-bloqueado" className="text-sm break-words text-muted-foreground">
            Enviar agora pode criar um chamado repetido. Confira em Meus chamados antes.
          </p>
        )}
      </div>
    </form>
  );
}

/**
 * Warning after a 409 on the send: the text the person sees, a way to check "Meus chamados" (the
 * draft is kept there), the three most recent tickets, and the only action that frees the form.
 */
function AvisoEnvioAnterior({
  recentes,
  carregando,
  falhou,
  aoConferir,
}: {
  recentes: ChamadoPortalResumo[] | undefined;
  carregando: boolean;
  falhou: boolean;
  aoConferir: () => void;
}) {
  const titulo = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    titulo.current?.focus();
  }, []);

  return (
    <Alerta tipo="aviso">
      <p ref={titulo} tabIndex={-1} className="font-medium break-words outline-none">
        Seu envio anterior pode já ter sido registrado. Confira Meus chamados antes de enviar de
        novo.
      </p>
      <Link
        to="/meus-chamados/todos"
        className="mt-2 inline-flex min-h-11 items-center font-medium underline sm:min-h-9"
      >
        Ver Meus chamados
      </Link>
      <div className="mt-2">
        <p className="text-sm font-medium">Seus chamados mais recentes:</p>
        {carregando && (
          <p role="status" className="text-sm">
            Carregando…
          </p>
        )}
        {falhou && <p className="text-sm">Não foi possível carregar a lista. Use o link acima.</p>}
        {recentes && recentes.length === 0 && (
          <p className="text-sm">Nenhum chamado seu aparece.</p>
        )}
        {recentes && recentes.length > 0 && (
          <ul className="mt-1 flex flex-col gap-1.5 text-sm">
            {recentes.map((c) => (
              <li key={c.id} className="min-w-0 break-words">
                <span className="font-mono text-xs">{c.numero}</span> · {c.titulo} · Aberto em{' '}
                {formatarDataHoraCliente(new Date(c.abertoEm))}
              </li>
            ))}
          </ul>
        )}
      </div>
      <Button
        type="button"
        variante="secundario"
        className="mt-3 w-full bg-background sm:w-auto"
        onClick={aoConferir}
      >
        Conferi: o chamado não foi registrado
      </Button>
    </Alerta>
  );
}

/** Confirmation on the same route: the number and the first-response time from the API. */
function Confirmacao({ concluido }: { concluido: Concluido }) {
  const { resposta, falhas } = concluido;
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titulo.current?.focus();
  }, []);

  return (
    <section className="flex max-w-2xl flex-col gap-6">
      <div>
        <h1 ref={titulo} tabIndex={-1} className="mb-2 text-xl font-semibold outline-none">
          Recebemos o seu chamado
        </h1>
        <p className="text-muted-foreground">Guarde o número para acompanhar o atendimento.</p>
      </div>

      <div className="rounded-card border border-border p-4">
        <p className="text-sm text-muted-foreground">Número do chamado</p>
        <p className="font-mono text-2xl font-semibold break-all">{resposta.numero}</p>
        <p className="mt-2 font-medium">
          Primeiro atendimento em até {resposta.prazoPrimeiroAtendimento}
        </p>
      </div>

      {falhas.map((f) => (
        <Alerta key={f.nome} tipo="erro">
          O chamado foi aberto, mas o arquivo {f.nome} não foi enviado: {f.mensagem}
        </Alerta>
      ))}

      <div className="flex flex-col gap-3 sm:flex-row">
        <Link to={`/meus-chamados/${resposta.id}`} className={classeBotaoPrimario}>
          Ver o chamado
        </Link>
        <Link to="/meus-chamados" className={classeBotaoSecundario}>
          Voltar ao início
        </Link>
      </div>
    </section>
  );
}
