import {
  ESTILOS_PAPEL,
  PAPEL_LIMITE_ENVIO_BYTES,
  ROTULO_ESTILO_PAPEL,
  type EstiloPapel,
  type ResultadoDoLote,
} from '@glpi/shared';
import { ImagePlus } from 'lucide-react';
import { useEffect, useState, type DragEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Selecao } from '@/components/ui/campo';
import { Dialogo } from '@/components/ui/dialogo';
import { api, mensagemDeErro } from '@/lib/api';
import { formatarTamanho } from '@/lib/anexos-portal';
import { useEnvio } from '@/lib/envio';
import { enviarPapelDeParede, previaDaImagem } from '@/lib/papel';
import { cn } from '@/lib/utils';

export interface MaquinaDoPapel {
  id: string;
  nome: string;
  clienteId: string;
}

const TIPOS_ACEITOS = ['image/jpeg', 'image/png'];

/** Why a chosen file cannot be used, in plain words; null when it can. The server checks everything again by the content. */
function recusaDoArquivo(f: File): string | null {
  if (!TIPOS_ACEITOS.includes(f.type)) return 'Escolha uma imagem JPG ou PNG.';
  if (f.size > PAPEL_LIMITE_ENVIO_BYTES) return 'A imagem passa de 10 MB.';
  if (f.size === 0) return 'O arquivo está vazio.';
  return null;
}

/**
 * The window "Trocar o papel de parede" (David, 2026-11-06): the picture (drag it here or click), how it fills the screen and the button
 * to apply to one machine or to the marked ones. The picture is sent once to the customer and the action is asked for each machine
 * through the same routes as every other action; what each machine did shows in its history. Render it only while it is open.
 */
export function TrocarPapel({
  maquinas,
  aoFechar,
}: {
  maquinas: MaquinaDoPapel[];
  aoFechar: () => void;
}) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [previa, setPrevia] = useState<{ de: File; url: string } | null>(null);
  const [erroLocal, setErroLocal] = useState<string | null>(null);
  const [estilo, setEstilo] = useState<EstiloPapel>('preencher');
  const [arrastando, setArrastando] = useState(false);
  const [feito, setFeito] = useState<{ lote: ResultadoDoLote | null } | null>(null);
  const n = maquinas.length;
  const clienteId = maquinas[0]?.clienteId ?? '';

  // The preview is made again for each picture chosen; it belongs to the file it was made for, so an old one is never shown for a new file.
  useEffect(() => {
    if (!arquivo) return;
    let vivo = true;
    void previaDaImagem(arquivo).then((p) => {
      if (!vivo) return;
      if (p === null) {
        setErroLocal('Não foi possível abrir a imagem. Escolha outra.');
        setArquivo(null);
      } else {
        setPrevia({ de: arquivo, url: p });
      }
    });
    return () => {
      vivo = false;
    };
  }, [arquivo]);
  const previaAtual = arquivo && previa?.de === arquivo ? previa.url : null;

  const escolher = (f: File | undefined) => {
    if (!f) return;
    const recusa = recusaDoArquivo(f);
    setErroLocal(recusa);
    setArquivo(recusa ? null : f);
  };

  const aplicar = useEnvio(
    async () => {
      if (!arquivo) throw new Error('sem imagem');
      const papel = await enviarPapelDeParede(clienteId, arquivo);
      const unica = maquinas[0];
      if (n === 1 && unica) {
        await api<{ id: string }>(`/api/maquinas/${unica.id}/acoes`, {
          corpo: { acao: 'papel_de_parede_aplicar', imagemId: papel.id, estilo },
        });
        return null;
      }
      return api<ResultadoDoLote>('/api/acoes-remotas/lote', {
        corpo: {
          acao: 'papel_de_parede_aplicar',
          maquinaIds: maquinas.map((m) => m.id),
          imagemId: papel.id,
          estilo,
        },
      });
    },
    [
      ['maquinas'],
      ...maquinas.flatMap((m) => [
        ['acoes', m.id],
        ['historico', m.id],
      ]),
    ],
    undefined,
  );

  const soltar = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setArrastando(false);
    escolher(e.dataTransfer.files[0]);
  };

  const recusadas = feito?.lote?.itens.filter((i) => !i.ok) ?? [];
  const aceitas = feito?.lote ? feito.lote.itens.filter((i) => i.ok).length : 0;
  const nomes = new Map(maquinas.map((m) => [m.id, m.nome]));

  return (
    <Dialogo aberto aoFechar={aoFechar} titulo="Trocar o papel de parede">
      {feito ? (
        <div className="flex flex-col gap-4">
          {feito.lote ? (
            <>
              <Alerta tipo={recusadas.length === 0 ? 'sucesso' : 'aviso'}>
                {aceitas} {aceitas === 1 ? 'máquina recebeu' : 'máquinas receberam'} o pedido
                {recusadas.length > 0 && ` e ${recusadas.length} não`}.
              </Alerta>
              {recusadas.length > 0 && (
                <ul className="flex flex-col divide-y divide-border">
                  {recusadas.map((i) => (
                    <li key={i.maquinaId} className="py-2">
                      <span className="block font-medium break-words">
                        {nomes.get(i.maquinaId) ?? 'Máquina'}
                      </span>
                      <span className="block text-xs text-muted-foreground break-words">
                        {i.texto}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <Alerta tipo="sucesso">Pedido enviado.</Alerta>
          )}
          <p className="text-xs text-muted-foreground">
            Cada máquina troca em instantes. O resultado de cada uma (trocado, ninguém logado...)
            aparece na aba “Ações” dela.
          </p>
          <div className="flex justify-end">
            <Button onClick={aoFechar}>Fechar</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p>
            Vai trocar o papel de parede{' '}
            {n === 1 ? (
              <>
                da máquina <strong className="break-words">{maquinas[0]?.nome}</strong>
              </>
            ) : (
              <>
                de <strong>{n} máquinas</strong>
              </>
            )}
            . Quem usa o computador pode trocar de volta quando quiser. Se ninguém estiver logado na
            hora, a troca falha e você tenta de novo depois.
          </p>

          <div
            data-testid="area-do-papel"
            onDragOver={(e) => {
              e.preventDefault();
              setArrastando(true);
            }}
            onDragLeave={() => setArrastando(false)}
            onDrop={soltar}
            className={cn(
              'flex flex-col items-center gap-2 rounded-card border-2 border-dashed p-4 text-center',
              arrastando ? 'border-primary bg-surface' : 'border-border',
            )}
          >
            <input
              id="papel-de-parede-arquivo"
              type="file"
              accept="image/jpeg,image/png"
              aria-label="Imagem do papel de parede"
              className="sr-only"
              onChange={(e) => {
                escolher(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {previaAtual && (
              <img
                src={previaAtual}
                alt="Prévia do papel de parede"
                className="max-h-48 max-w-full rounded-control border border-border object-contain"
              />
            )}
            <label
              htmlFor="papel-de-parede-arquivo"
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control px-3 py-2 font-medium text-primary underline-offset-2 hover:underline"
            >
              <ImagePlus className="size-5" aria-hidden />
              {arquivo ? 'Escolher outra imagem' : 'Arraste a imagem aqui ou clique para escolher'}
            </label>
            {arquivo ? (
              <p className="text-sm break-all">
                {arquivo.name}{' '}
                <span className="text-muted-foreground">({formatarTamanho(arquivo.size)})</span>
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">JPG ou PNG, até 10 MB.</p>
            )}
          </div>
          {erroLocal && <Alerta tipo="erro">{erroLocal}</Alerta>}

          <Selecao
            rotulo="Como a imagem ocupa a tela"
            value={estilo}
            onChange={(e) => setEstilo(e.target.value as EstiloPapel)}
          >
            {ESTILOS_PAPEL.map((e) => (
              <option key={e} value={e}>
                {ROTULO_ESTILO_PAPEL[e]}
              </option>
            ))}
          </Selecao>

          {aplicar.erroGeral && <Alerta tipo="erro">{mensagemDeErro(aplicar.erroGeral)}</Alerta>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variante="secundario" onClick={aoFechar}>
              Cancelar
            </Button>
            <Button
              carregando={aplicar.isPending}
              disabled={!arquivo || !previaAtual || clienteId === ''}
              onClick={() => aplicar.mutate(undefined, { onSuccess: (lote) => setFeito({ lote }) })}
            >
              Aplicar
            </Button>
          </div>
        </div>
      )}
    </Dialogo>
  );
}
