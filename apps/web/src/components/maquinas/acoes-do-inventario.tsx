import {
  EXPLICACAO_ACAO_REMOTA,
  FRASE_DE_CONFIRMACAO_DESINSTALAR,
  PROGRAMA_ALVO_MAX,
  PROGRAMA_ALVO_REGEX,
  SERVICO_ALVO_REGEX,
  confirmouADesinstalacao,
  estadoDoAgente,
  motivoDeAlvoProtegido,
  type AcaoComAlvo,
} from '@glpi/shared';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import { tem, useSessao } from '@/lib/sessao';
import type { MaquinaFicha } from '@/lib/tipos';

// Service control and uninstall (David, 2026-11-05): Parar / Iniciar / Reiniciar on the services list and Desinstalar on the programs
// list of the agent tab. The server only receives the NAME that is on the list, and checks it again against the machine's last
// inventory and against the protected lists; here the buttons are simply not shown for what can never be touched.

// The tweak actions (2026-11-19) also carry a target, but they have their own tab (ajustes.tsx), not these list buttons.
type Acao = Exclude<AcaoComAlvo, 'ajuste_aplicar' | 'ajuste_desfazer'>;

const VERBO: Record<Acao, string> = {
  servico_parar: 'parar o serviço',
  servico_iniciar: 'iniciar o serviço',
  servico_reiniciar: 'reiniciar o serviço',
  programa_desinstalar: 'desinstalar',
};
const TITULO: Record<Acao, string> = {
  servico_parar: 'Parar o serviço',
  servico_iniciar: 'Iniciar o serviço',
  servico_reiniciar: 'Reiniciar o serviço',
  programa_desinstalar: 'Desinstalar',
};

/** What the technician may do on this machine right now: has the permission and the machine answers. */
export function usePodeMexer(
  m: Pick<MaquinaFicha, 'ativo' | 'pendenteAprovacao' | 'statusAgente' | 'ultimoContatoEm'>,
) {
  const { data: eu } = useSessao();
  const permissao = eu ? tem(eu, 'executar_acoes_remotas') : false;
  const online = estadoDoAgente(m.statusAgente, m.ultimoContatoEm) === 'online';
  return {
    permissao,
    online,
    pode: permissao && online && m.ativo && !m.pendenteAprovacao,
  };
}

/** Asks for one action with a target and tells the caller what was asked, in a sentence. */
function usePedido(
  m: Pick<MaquinaFicha, 'id'>,
  aoPedir: (texto: string) => void,
  aoFechar: () => void,
) {
  return useEnvio(
    ({ acao, alvo }: { acao: Acao; alvo: string }) =>
      api<{ id: string }>(`/api/maquinas/${m.id}/acoes`, { corpo: { acao, alvo } }).then((r) => {
        aoPedir(`Pedido enviado: ${VERBO[acao]} ${alvo}. Acompanhe na aba Ações.`);
        return r;
      }),
    [
      ['acoes', m.id],
      ['historico', m.id],
    ],
    aoFechar,
  );
}

/** The buttons of one service of the list. */
export function BotoesDoServico({
  m,
  nome,
  estado,
  aoPedir,
}: {
  m: MaquinaFicha;
  nome: string;
  estado: 'rodando' | 'parado';
  aoPedir: (texto: string) => void;
}) {
  const { pode } = usePodeMexer(m);
  const [escolhida, setEscolhida] = useState<Acao | null>(null);
  const pedido = usePedido(m, aoPedir, () => setEscolhida(null));
  if (!SERVICO_ALVO_REGEX.test(nome)) return null;
  const acoes = (
    estado === 'rodando' ? ['servico_parar', 'servico_reiniciar'] : ['servico_iniciar']
  ).filter((a): a is Acao => motivoDeAlvoProtegido(a, nome) === null);
  if (acoes.length === 0) return null;
  return (
    <>
      <span className="ml-2 inline-flex flex-wrap gap-1.5 align-middle">
        {acoes.map((a) => (
          <Button
            key={a}
            variante="secundario"
            tamanho="pequeno"
            disabled={!pode}
            aria-label={`${TITULO[a]} ${nome}`}
            onClick={() => {
              pedido.reset();
              setEscolhida(a);
            }}
          >
            {TITULO[a].replace(' o serviço', '')}
          </Button>
        ))}
      </span>
      {escolhida && (
        <Dialogo
          aberto
          aoFechar={() => setEscolhida(null)}
          titulo={`${TITULO[escolhida]} ${nome}?`}
        >
          <div className="flex flex-col gap-4">
            <p>
              Máquina <strong className="break-words">{m.nome}</strong>, serviço{' '}
              <strong className="break-all">{nome}</strong>.
            </p>
            <p>{EXPLICACAO_ACAO_REMOTA[escolhida]}</p>
            {pedido.erroGeral && <Alerta tipo="erro">{mensagemDeErro(pedido.erroGeral)}</Alerta>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variante="secundario" onClick={() => setEscolhida(null)}>
                Cancelar
              </Button>
              <Button
                carregando={pedido.isPending}
                onClick={() => pedido.mutate({ acao: escolhida, alvo: nome })}
              >
                Confirmar
              </Button>
            </div>
          </div>
        </Dialogo>
      )}
    </>
  );
}

/** The uninstall button of one program of the list: the technician types the program's name to confirm. */
export function BotaoDesinstalar({
  m,
  nome,
  aoPedir,
}: {
  m: MaquinaFicha;
  nome: string;
  aoPedir: (texto: string) => void;
}) {
  const { pode } = usePodeMexer(m);
  const [aberto, setAberto] = useState(false);
  const [digitado, setDigitado] = useState('');
  const pedido = usePedido(m, aoPedir, () => setAberto(false));
  const alvo = nome.trim();
  if (
    !alvo ||
    alvo.length > PROGRAMA_ALVO_MAX ||
    !PROGRAMA_ALVO_REGEX.test(alvo) ||
    motivoDeAlvoProtegido('programa_desinstalar', alvo) !== null
  ) {
    return null;
  }
  return (
    <>
      <Button
        variante="secundario"
        tamanho="pequeno"
        className="ml-2 align-middle"
        disabled={!pode}
        aria-label={`Desinstalar ${nome}`}
        onClick={() => {
          pedido.reset();
          setDigitado('');
          setAberto(true);
        }}
      >
        Desinstalar
      </Button>
      {aberto && (
        <Dialogo aberto aoFechar={() => setAberto(false)} titulo={`Desinstalar ${nome}?`}>
          <div className="flex flex-col gap-4">
            <p>
              Máquina <strong className="break-words">{m.nome}</strong>, programa{' '}
              <strong className="break-words">{nome}</strong>.
            </p>
            <p>{EXPLICACAO_ACAO_REMOTA.programa_desinstalar}</p>
            <Campo
              rotulo={`Digite "${FRASE_DE_CONFIRMACAO_DESINSTALAR}" para confirmar`}
              value={digitado}
              onChange={(e) => setDigitado(e.target.value)}
              autoComplete="off"
              ajuda="Maiúsculas e espaços a mais não importam."
            />
            {pedido.erroGeral && <Alerta tipo="erro">{mensagemDeErro(pedido.erroGeral)}</Alerta>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variante="secundario" onClick={() => setAberto(false)}>
                Cancelar
              </Button>
              <Button
                variante="destrutivo"
                carregando={pedido.isPending}
                disabled={!confirmouADesinstalacao(digitado)}
                onClick={() => pedido.mutate({ acao: 'programa_desinstalar', alvo })}
              >
                Desinstalar
              </Button>
            </div>
          </div>
        </Dialogo>
      )}
    </>
  );
}
