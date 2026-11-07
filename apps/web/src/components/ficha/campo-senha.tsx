import type { VerSenhaDaFicha } from '@glpi/shared';
import { useState } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo } from '@/components/ui/campo';
import { Copiar } from '@/components/ui/copiar';
import { mensagemDeErro } from '@/lib/api';
import { senhaDaFicha, type SenhaForm } from '@/lib/ficha';

/**
 * A password of the sheet (David, 2026-11-07). It is never in the page until "Mostrar" is used (audited by the server), and the form
 * only says what to do with it: keep, set the typed text, or erase. Only who may see passwords gets this field.
 */
export function CampoSenha({
  rotulo,
  temSenha,
  valor,
  aoMudar,
  clienteId,
  alvo,
  itemId,
}: {
  rotulo: string;
  /** One is already kept for this item. */
  temSenha: boolean;
  valor: SenhaForm;
  aoMudar: (v: SenhaForm) => void;
  clienteId: string;
  alvo: VerSenhaDaFicha['alvo'];
  /** The id of the saved item; absent while the item is new (nothing to show yet). */
  itemId: string | undefined;
}) {
  const [mostrada, setMostrada] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const mostrar = async () => {
    if (!itemId) return;
    setCarregando(true);
    setErro(null);
    try {
      setMostrada(await senhaDaFicha(clienteId, alvo, itemId));
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setCarregando(false);
    }
  };

  if (valor.modo === 'apagar') {
    return (
      <div className="flex flex-col gap-1.5">
        <span className="font-medium">{rotulo}</span>
        <Alerta tipo="aviso">
          <span className="block">A senha será apagada quando você salvar a ficha.</span>
          <Button
            type="button"
            variante="secundario"
            tamanho="pequeno"
            className="mt-2"
            onClick={() => aoMudar({ modo: 'manter' })}
          >
            Desfazer
          </Button>
        </Alerta>
      </div>
    );
  }

  if (valor.modo === 'definir' || !temSenha) {
    return (
      <div className="flex flex-col gap-1.5">
        <Campo
          rotulo={rotulo}
          type="password"
          autoComplete="new-password"
          value={valor.modo === 'definir' ? valor.texto : ''}
          onChange={(e) =>
            aoMudar(
              e.target.value === ''
                ? { modo: 'manter' }
                : { modo: 'definir', texto: e.target.value },
            )
          }
          ajuda={temSenha ? 'Vai trocar a senha guardada quando você salvar.' : undefined}
        />
        {valor.modo === 'definir' && temSenha && (
          <Button
            type="button"
            variante="secundario"
            tamanho="pequeno"
            className="self-start"
            onClick={() => aoMudar({ modo: 'manter' })}
          >
            Manter a senha guardada
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium">{rotulo}</span>
      {mostrada !== null ? (
        <span className="flex flex-wrap items-center gap-2">
          <Copiar valor={mostrada} rotulo={`Copiar ${rotulo.toLowerCase()}`} mono />
          <Button
            type="button"
            variante="secundario"
            tamanho="pequeno"
            onClick={() => setMostrada(null)}
          >
            Esconder
          </Button>
        </span>
      ) : (
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">•••••••• guardada</span>
          {itemId && (
            <Button
              type="button"
              variante="secundario"
              tamanho="pequeno"
              carregando={carregando}
              onClick={() => void mostrar()}
              aria-label={`Mostrar ${rotulo.toLowerCase()}`}
            >
              Mostrar
            </Button>
          )}
        </span>
      )}
      <span className="flex flex-wrap gap-2">
        <Button
          type="button"
          variante="fantasma"
          tamanho="pequeno"
          onClick={() => aoMudar({ modo: 'definir', texto: '' })}
        >
          Trocar
        </Button>
        <Button
          type="button"
          variante="fantasma"
          tamanho="pequeno"
          onClick={() => aoMudar({ modo: 'apagar' })}
        >
          Apagar
        </Button>
      </span>
      {erro && <Alerta tipo="erro">{erro}</Alerta>}
    </div>
  );
}
