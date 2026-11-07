import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Campo } from '@/components/ui/campo';
import { novoExtra, type ExtraForm } from '@/lib/ficha';
import { CampoSenha } from './campo-senha';

/**
 * The free extra fields of the sheet, of a contact or of an asset (David, 2026-11-07): a name and a value, and a mark "secreto" to keep
 * the value like a password. "Adicionar campo" is how a company with three routers, or anything the form does not ask for, fits in.
 */
export function CamposExtras({
  lista,
  aoMudar,
  podeVerSenhas,
  somenteLeitura,
  clienteId,
  nomeDoDono,
}: {
  lista: ExtraForm[];
  aoMudar: (l: ExtraForm[]) => void;
  podeVerSenhas: boolean;
  somenteLeitura: boolean;
  clienteId: string;
  /** Names the owner for assistive technology ("do contato Ana"). */
  nomeDoDono: string;
}) {
  const trocar = (chave: string, mudou: Partial<ExtraForm>) =>
    aoMudar(lista.map((e) => (e.chave === chave ? { ...e, ...mudou } : e)));

  return (
    <div className="flex flex-col gap-3">
      {lista.map((e) => (
        <div
          key={e.chave}
          className="grid gap-3 rounded-control border border-border p-3 sm:grid-cols-2"
        >
          <Campo
            rotulo="Nome do campo"
            value={e.rotulo}
            maxLength={100}
            onChange={(ev) => trocar(e.chave, { rotulo: ev.target.value })}
          />
          {e.secreto ? (
            podeVerSenhas ? (
              <CampoSenha
                rotulo="Valor secreto"
                temSenha={e.temValor}
                valor={e.senha}
                aoMudar={(senha) => trocar(e.chave, { senha })}
                clienteId={clienteId}
                alvo="extra"
                itemId={e.id}
              />
            ) : (
              <div className="flex flex-col gap-1.5">
                <span className="font-medium">Valor secreto</span>
                <span className="text-muted-foreground">Guardado. Só o gestor vê.</span>
              </div>
            )
          ) : (
            <Campo
              rotulo="Valor"
              value={e.valor}
              maxLength={2000}
              onChange={(ev) => trocar(e.chave, { valor: ev.target.value })}
            />
          )}
          {!somenteLeitura && (
            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
              {podeVerSenhas ? (
                <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={e.secreto}
                    onChange={(ev) =>
                      trocar(e.chave, {
                        secreto: ev.target.checked,
                        // The text typed so far follows the field to its new kind, so nothing is lost.
                        valor: '',
                        senha:
                          ev.target.checked && e.valor !== ''
                            ? { modo: 'definir', texto: e.valor }
                            : { modo: 'manter' },
                      })
                    }
                  />
                  Guardar como senha (secreto)
                </label>
              ) : (
                <span />
              )}
              <Button
                type="button"
                variante="fantasma"
                tamanho="pequeno"
                onClick={() => aoMudar(lista.filter((x) => x.chave !== e.chave))}
                aria-label={`Remover o campo ${e.rotulo || 'sem nome'} ${nomeDoDono}`}
              >
                <Trash2 className="size-4" aria-hidden />
                Remover campo
              </Button>
            </div>
          )}
        </div>
      ))}
      {!somenteLeitura && (
        <Button
          type="button"
          variante="secundario"
          tamanho="pequeno"
          className="self-start"
          onClick={() => aoMudar([...lista, novoExtra()])}
          aria-label={`Adicionar campo ${nomeDoDono}`}
        >
          <Plus className="size-4" aria-hidden />
          Adicionar campo
        </Button>
      )}
    </div>
  );
}
