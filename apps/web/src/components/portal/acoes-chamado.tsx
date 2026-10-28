import {
  comentarioPortalSchema,
  LIMITES_COMENTARIO_PORTAL,
  reabrirPortalSchema,
  type ComentarioPortal,
  type ReaberturaPortalResposta,
} from '@glpi/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { AreaTexto } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { api, mensagemDeErro } from '@/lib/api';
import { useBaseDosChamados } from '@/lib/pc';

// Customer actions on a ticket (docs/etapa-4.md, step 9). What the customer may do comes from
// the server (`acoes`): this file only draws the controls. Every text from the API is plain
// text in React, never HTML.

const LIMITE_REABERTURA = LIMITES_COMENTARIO_PORTAL.descricaoReabertura;
const LIMITE_MENSAGEM = LIMITES_COMENTARIO_PORTAL.texto;
const ID_CAMPO_REABRIR = 'reabrir-descricao';
const ID_CAMPO_MENSAGEM = 'mensagem-texto';

/** Message of the first schema problem, or undefined when the text is valid. */
function erroDaDescricao(descricao: string): string | undefined {
  return reabrirPortalSchema.safeParse({ descricao }).error?.issues[0]?.message;
}

/** "Está funcionando?": confirm the solution, or say that the problem continues. */
export function BlocoConfirmar({
  chamadoId,
  aoAbrirReabrir,
  aoConfirmado,
}: {
  chamadoId: string;
  aoAbrirReabrir: () => void;
  aoConfirmado: () => void;
}) {
  const qc = useQueryClient();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const confirmar = async () => {
    setEnviando(true);
    setErro(null);
    try {
      await api(`/api/portal/chamados/${chamadoId}/confirmar`, { corpo: {} });
      // The refresh ends with the block gone; only then the thank-you message appears.
      await qc.invalidateQueries({ queryKey: ['portal'] });
      aoConfirmado();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <section
      aria-labelledby="portal-confirmar"
      className="mb-6 rounded-card border border-border bg-surface p-4"
    >
      <h2 id="portal-confirmar" className="mb-1 text-lg font-semibold">
        Está funcionando?
      </h2>
      <p className="mb-4 text-sm break-words">
        {'Confira a solução acima. Se o problema continua, use "O problema continua".'}
      </p>
      {erro && (
        <Alerta tipo="erro" className="mb-4">
          {erro}
        </Alerta>
      )}
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button
          type="button"
          className="min-h-12 w-full sm:min-h-9 sm:w-auto"
          carregando={enviando}
          onClick={() => void confirmar()}
        >
          {enviando ? 'Enviando…' : 'Confirmar'}
        </Button>
        <Button
          type="button"
          variante="secundario"
          className="min-h-12 w-full sm:min-h-9 sm:w-auto"
          disabled={enviando}
          onClick={aoAbrirReabrir}
        >
          O problema continua
        </Button>
      </div>
    </section>
  );
}

/** Closed ticket that can still be reopened: a small block with the same action. */
export function BlocoEncerrado({ aoAbrirReabrir }: { aoAbrirReabrir: () => void }) {
  return (
    <section
      aria-labelledby="portal-encerrado"
      className="mb-6 flex flex-col gap-3 rounded-card border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0">
        <h2 id="portal-encerrado" className="text-lg font-semibold">
          Chamado encerrado
        </h2>
        <p className="text-sm break-words">Se o problema voltou, conte o que está acontecendo.</p>
      </div>
      <Button
        type="button"
        variante="secundario"
        className="min-h-12 w-full shrink-0 sm:min-h-9 sm:w-auto"
        onClick={aoAbrirReabrir}
      >
        O problema continua
      </Button>
    </section>
  );
}

/** "O problema continua": a description is required; the API decides whether the same ticket returns. */
export function DialogoReabrir({
  chamadoId,
  reabrir,
  aberto,
  aoFechar,
}: {
  chamadoId: string;
  reabrir: 'mesmo' | 'novo';
  aberto: boolean;
  aoFechar: () => void;
}) {
  return (
    <Dialogo aberto={aberto} aoFechar={aoFechar} titulo="O problema continua">
      <FormularioReabrir chamadoId={chamadoId} reabrir={reabrir} aoFechar={aoFechar} />
    </Dialogo>
  );
}

function FormularioReabrir({
  chamadoId,
  reabrir,
  aoFechar,
}: {
  chamadoId: string;
  reabrir: 'mesmo' | 'novo';
  aoFechar: () => void;
}) {
  const qc = useQueryClient();
  const navegar = useNavigate();
  const base = useBaseDosChamados();
  const [descricao, setDescricao] = useState('');
  const [tentou, setTentou] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // Focus goes to the field once the native dialog is open. Dialogo calls showModal() in its
  // own effect, which runs after this one, hence the timer.
  useEffect(() => {
    const t = setTimeout(() => document.getElementById(ID_CAMPO_REABRIR)?.focus(), 0);
    return () => clearTimeout(t);
  }, []);

  // Shown once the user typed something (or tried to send) and the text is still too short.
  const erroCampo = tentou || descricao.trim() !== '' ? erroDaDescricao(descricao) : undefined;

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (enviando) return;
    setTentou(true);
    setErro(null);
    const valida = reabrirPortalSchema.safeParse({ descricao });
    if (!valida.success) {
      document.getElementById(ID_CAMPO_REABRIR)?.focus();
      return;
    }
    setEnviando(true);
    try {
      const r = await api<ReaberturaPortalResposta>(`/api/portal/chamados/${chamadoId}/reabrir`, {
        corpo: { descricao: valida.data.descricao },
      });
      if (r.novo) {
        void qc.invalidateQueries({ queryKey: ['portal'] });
        aoFechar();
        navegar(`${base}/${r.id}`);
        return;
      }
      aoFechar();
      await qc.invalidateQueries({ queryKey: ['portal'] });
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <form noValidate onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
      <p className="text-sm break-words">
        {reabrir === 'novo'
          ? 'Como já se passaram mais de 7 dias desde o encerramento, vamos abrir um novo chamado ligado a este.'
          : 'Este mesmo chamado volta para o atendimento.'}
      </p>

      {erro && <Alerta tipo="erro">{erro}</Alerta>}

      <AreaTexto
        id={ID_CAMPO_REABRIR}
        rotulo="O que continua acontecendo?"
        rows={4}
        maxLength={LIMITE_REABERTURA}
        value={descricao}
        onChange={(e) => setDescricao(e.target.value)}
        erro={erroCampo}
        aria-required="true"
        ajuda={
          <span className="tabular-nums">
            {descricao.length}/{LIMITE_REABERTURA}
          </span>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variante="secundario"
          className="min-h-12 w-full sm:min-h-9 sm:w-auto"
          onClick={aoFechar}
        >
          Cancelar
        </Button>
        <Button
          type="submit"
          className="min-h-12 w-full sm:min-h-9 sm:w-auto"
          carregando={enviando}
        >
          {enviando ? 'Enviando…' : 'Enviar'}
        </Button>
      </div>
    </form>
  );
}

/** Conversation form: a plain-text message, always public. */
export function FormularioMensagem({ chamadoId }: { chamadoId: string }) {
  const qc = useQueryClient();
  const [texto, setTexto] = useState('');
  const [tentou, setTentou] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const vazio = texto.trim() === '';
  const erroCampo = tentou && vazio ? 'Escreva a mensagem.' : undefined;

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (enviando) return;
    setTentou(true);
    setErro(null);
    const valida = comentarioPortalSchema.safeParse({ texto });
    if (!valida.success) {
      document.getElementById(ID_CAMPO_MENSAGEM)?.focus();
      return;
    }
    setEnviando(true);
    try {
      await api<ComentarioPortal>(`/api/portal/chamados/${chamadoId}/comentarios`, {
        corpo: { texto: valida.data.texto },
      });
      setTexto('');
      setTentou(false);
      await qc.invalidateQueries({ queryKey: ['portal'] });
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setEnviando(false);
      // The button is disabled while sending and loses focus: keep the field ready.
      document.getElementById(ID_CAMPO_MENSAGEM)?.focus();
    }
  };

  return (
    <form noValidate onSubmit={(e) => void enviar(e)} className="mt-4 flex flex-col gap-3">
      <AreaTexto
        id={ID_CAMPO_MENSAGEM}
        rotulo="Escreva uma mensagem"
        rows={3}
        maxLength={LIMITE_MENSAGEM}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        erro={erroCampo}
        ajuda={
          <span className="tabular-nums">
            {texto.length}/{LIMITE_MENSAGEM}
          </span>
        }
      />
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
      <div>
        <Button
          type="submit"
          className="min-h-12 w-full sm:min-h-9 sm:w-auto"
          disabled={vazio}
          carregando={enviando}
        >
          {enviando ? 'Enviando…' : 'Enviar mensagem'}
        </Button>
      </div>
    </form>
  );
}
