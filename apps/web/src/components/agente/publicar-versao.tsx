import { useState, type FormEvent } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';

/** Reads a file as base64 (without the "data:...;base64," prefix). */
function lerBase64(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).replace(/^data:[^,]*,/, ''));
    leitor.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    leitor.readAsDataURL(arquivo);
  });
}

const classeArquivo =
  'block w-full text-sm file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-control file:border file:border-border file:bg-surface file:px-3 file:text-sm sm:file:min-h-9';

/**
 * Publishing a release signed on the Cybertec computer (David, 2026-11-05): the three files that `pnpm agente:assinar` leaves. The
 * server checks the signature, the size and the hash before storing; publishing does not offer the version to the machines.
 */
export function PublicarVersao() {
  const [publicada, setPublicada] = useState<string | null>(null);
  const envio = useEnvio(
    (corpo: { manifesto: string; assinatura: string; arquivoBase64: string }) =>
      api<{ id: string; versao: string }>('/api/agente/versoes', { corpo }),
    [['agente-distribuicao']],
  );

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPublicada(null);
    const form = e.currentTarget;
    const dados = new FormData(form);
    const programa = dados.get('programa');
    const manifesto = dados.get('manifesto');
    const assinatura = dados.get('assinatura');
    if (
      !(programa instanceof File) ||
      !(manifesto instanceof File) ||
      !(assinatura instanceof File)
    )
      return;
    const corpo = {
      manifesto: await manifesto.text(),
      assinatura: (await assinatura.text()).trim(),
      arquivoBase64: await lerBase64(programa),
    };
    envio.mutate(corpo, {
      onSuccess: (r) => {
        setPublicada(r.versao);
        form.reset();
      },
    });
  };

  return (
    <section
      aria-labelledby="titulo-publicar"
      className="rounded-card border border-border bg-background p-4"
    >
      <h2 id="titulo-publicar" className="text-base font-semibold">
        Publicar versão
      </h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        Envie os três arquivos que o comando de assinar gerou no computador da Cybertec. O sistema
        confere a assinatura antes de guardar. Publicar não oferece a versão às máquinas: depois,
        escolha-a na lista abaixo.
      </p>
      {publicada && (
        <div className="mt-3">
          <Alerta tipo="sucesso">
            Versão {publicada} publicada. Ela ainda não é oferecida às máquinas.
          </Alerta>
        </div>
      )}
      {envio.erroGeral && (
        <div className="mt-3">
          <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>
        </div>
      )}
      <form className="mt-3 flex flex-col gap-3" onSubmit={(e) => void enviar(e)}>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Programa (agente.exe)
          <input name="programa" type="file" accept=".exe" required className={classeArquivo} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Manifesto (manifesto.json)
          <input name="manifesto" type="file" accept=".json" required className={classeArquivo} />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Assinatura (manifesto.sig)
          <input name="assinatura" type="file" accept=".sig" required className={classeArquivo} />
        </label>
        <div>
          <Button type="submit" carregando={envio.isPending}>
            Publicar versão
          </Button>
        </div>
      </form>
    </section>
  );
}
