import type { FichaCliente } from '@glpi/shared';
import { Button } from '@/components/ui/button';
import type { ContatoDoBling } from '@/lib/bling';

/**
 * What Bling has for this customer, next to what the system has (David, 2026-11-07). A proposal only: the registration fields (name,
 * CNPJ, address) are changed in "Editar" of the customer; the two fields of the sheet can be taken into the form with one button, and
 * the person still has to save the sheet.
 */
export function PainelBling({
  contato,
  cadastro,
  geral,
  aoUsar,
  aoFechar,
}: {
  contato: ContatoDoBling;
  cadastro: FichaCliente['cadastro'];
  geral: { inscricaoEstadual: string; telefonePrincipal: string };
  aoUsar: (campos: { inscricaoEstadual?: string; telefonePrincipal?: string }) => void;
  aoFechar: () => void;
}) {
  const linhas: { rotulo: string; bling: string | null; aqui: string | null }[] = [
    { rotulo: 'Razão social', bling: contato.razaoSocial, aqui: cadastro.razaoSocial },
    { rotulo: 'Nome fantasia', bling: contato.nomeFantasia, aqui: cadastro.nomeFantasia },
    { rotulo: 'CNPJ', bling: contato.cnpj, aqui: cadastro.cnpj },
    { rotulo: 'Endereço', bling: contato.endereco, aqui: cadastro.endereco },
    {
      rotulo: 'Inscrição estadual',
      bling: contato.inscricaoEstadual,
      aqui: geral.inscricaoEstadual || null,
    },
    { rotulo: 'Telefone', bling: contato.telefone, aqui: geral.telefonePrincipal || null },
    { rotulo: 'E-mail', bling: contato.email, aqui: null },
  ];
  const novos = {
    ...(contato.inscricaoEstadual && contato.inscricaoEstadual !== geral.inscricaoEstadual
      ? { inscricaoEstadual: contato.inscricaoEstadual }
      : {}),
    ...(contato.telefone && contato.telefone !== geral.telefonePrincipal
      ? { telefonePrincipal: contato.telefone }
      : {}),
  };
  return (
    <section aria-label="Dados do Bling" className="rounded-card border border-border p-4">
      <h3 className="mb-1 font-semibold">Dados do Bling</h3>
      <p className="mb-3 text-xs text-muted-foreground">
        Só uma consulta: nada foi gravado, nem aqui nem no Bling. Razão social, nome fantasia, CNPJ
        e endereço mudam em “Editar”, no alto da página.
      </p>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
        {linhas.map((l) => (
          <div key={l.rotulo} className="min-w-0">
            <dt className="text-muted-foreground">{l.rotulo}</dt>
            <dd className="break-words">{l.bling ?? '—'}</dd>
            {l.aqui !== null && l.bling !== null && l.aqui !== l.bling && (
              <dd className="break-words text-xs text-muted-foreground">Aqui está: {l.aqui}</dd>
            )}
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button type="button" variante="secundario" tamanho="pequeno" onClick={aoFechar}>
          Fechar
        </Button>
        {Object.keys(novos).length > 0 && (
          <Button type="button" tamanho="pequeno" onClick={() => aoUsar(novos)}>
            Usar inscrição estadual e telefone do Bling
          </Button>
        )}
      </div>
    </section>
  );
}
