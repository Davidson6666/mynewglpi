import {
  linkWhatsappLoja,
  type EmergenciaPublica,
  type HorarioAtendimentoPublico,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api } from '@/lib/api';
import { formatarData } from '@/lib/utils';

// "Contato de emergência" (step 12): public, no login. It shows only how to reach the store, its
// opening hours and the next closed days. It never calls the session or any customer API, and
// it holds no customer data. The server answers with the same content for everyone.

const MSG_ERRO = 'Não foi possível carregar as informações agora. Tente de novo.';
const MSG_NAO_INFORMADO = 'Ainda não informado';

/** Monday first, the way the store is open in Brazil; index = diaSemana (0 = Sunday). */
const ORDEM_DIAS = [1, 2, 3, 4, 5, 6, 0] as const;
const NOMES_DIAS = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
] as const;

const classeBotao =
  'inline-flex min-h-11 w-full items-center justify-center rounded-control px-4 font-medium no-underline';

/** "(11) 4000-1234" -> "+1140001234" style digits for tel: (only digits and a leading +). */
export function hrefTelefone(telefone: string): string {
  const sinal = telefone.trim().startsWith('+') ? '+' : '';
  return `tel:${sinal}${telefone.replace(/\D/g, '')}`;
}

/** One line per day of the week: the hours, the lunch break, or "Fechado". */
export function linhaDoHorario(
  diaSemana: number,
  horarios: HorarioAtendimentoPublico[],
): { dia: string; texto: string } {
  const dia = NOMES_DIAS[diaSemana] ?? '';
  const linha = horarios.find((h) => h.diaSemana === diaSemana);
  if (!linha) return { dia, texto: 'Fechado' };
  const pausa =
    linha.pausaInicio && linha.pausaFim ? ` (pausa ${linha.pausaInicio} às ${linha.pausaFim})` : '';
  return { dia, texto: `${linha.inicio} às ${linha.fim}${pausa}` };
}

/** "17/10/2026 14:05" in Brasília time, for the "Informações de" line. */
export function dataHoraBrasilia(iso: string): string {
  const data = new Date(iso);
  const dia = data.toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const hora = data.toLocaleTimeString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return `${dia} ${hora}`;
}

/** The emergency page, reached without a login (from the login screen or by its link). */
export function Emergencia() {
  const q = useQuery({
    queryKey: ['publico', 'emergencia'],
    queryFn: () => api<EmergenciaPublica>('/api/publico/emergencia'),
    retry: 1,
  });

  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold">Contato de emergência</h1>
      <p className="text-sm break-words">
        Se a internet da sua empresa estiver fora, use os dados móveis do seu celular para abrir o
        chamado pelo portal, se for possível. Se não der, fale com a gente por aqui.
      </p>

      {q.isPending && <Carregando />}
      {q.isError && <ErroAoCarregar mensagem={MSG_ERRO} tentarDeNovo={() => void q.refetch()} />}

      {q.data && <Conteudo dados={q.data} />}
    </section>
  );
}

function Conteudo({ dados }: { dados: EmergenciaPublica }) {
  return (
    <>
      <section aria-labelledby="emergencia-telefone" className="flex flex-col gap-3">
        <h2 id="emergencia-telefone" className="text-lg font-semibold">
          Telefone
        </h2>
        {dados.telefone ? (
          <a
            href={hrefTelefone(dados.telefone)}
            className="text-lg font-semibold break-words no-underline hover:underline"
          >
            {dados.telefone}
          </a>
        ) : (
          <p className="text-muted-foreground">Telefone: {MSG_NAO_INFORMADO}</p>
        )}
        {!dados.whatsapp && <p className="text-muted-foreground">WhatsApp: {MSG_NAO_INFORMADO}</p>}
        {dados.whatsapp && (
          <a
            href={linkWhatsappLoja(dados.whatsapp)}
            target="_blank"
            rel="noopener noreferrer"
            className={`${classeBotao} bg-accent text-accent-foreground hover:bg-accent-hover`}
          >
            Chamar no WhatsApp
          </a>
        )}
      </section>

      <section aria-labelledby="emergencia-horario" className="flex flex-col gap-3">
        <h2 id="emergencia-horario" className="text-lg font-semibold">
          Horário de atendimento
        </h2>
        <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
          {ORDEM_DIAS.map((dia) => {
            const { dia: nome, texto } = linhaDoHorario(dia, dados.horarios);
            return (
              <li
                key={dia}
                className="flex flex-col gap-0.5 px-3 py-2 text-sm sm:flex-row sm:justify-between sm:gap-3"
              >
                <span className="font-medium">{nome}:</span>
                <span className="break-words tabular-nums">{texto}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="emergencia-feriados" className="flex flex-col gap-3">
        <h2 id="emergencia-feriados" className="text-lg font-semibold">
          Próximos dias em que a loja fecha
        </h2>
        {dados.feriados.length === 0 ? (
          <p className="text-muted-foreground">Nenhum feriado fechado nos próximos dias.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-card border border-border">
            {dados.feriados.map((f) => (
              <li key={f.data} className="flex flex-col gap-0.5 px-3 py-2 text-sm">
                <span className="font-medium tabular-nums">{formatarData(f.data)}</span>
                <span className="break-words">{f.descricao}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-xs break-words text-muted-foreground">
        Informações de {dataHoraBrasilia(dados.geradoEm)}
      </p>
    </>
  );
}
