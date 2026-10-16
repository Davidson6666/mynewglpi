import { TIPOS_IMPORTACAO, type TipoImportacao } from '@glpi/shared';
import { useMutation } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Selecao, classeInput } from '@/components/ui/campo';
import { api, mensagemDeErro } from '@/lib/api';
import type { PreviaImportacao } from '@/lib/tipos';
import { lerComoBase64 } from '@/lib/utils';
import { Cabecalho } from './placeholders';

const ROTULO_TIPO: Record<TipoImportacao, string> = {
  clientes: 'Clientes',
  unidades: 'Unidades',
  setores: 'Setores',
  maquinas: 'Máquinas',
};

const TAMANHO_MAXIMO = 5 * 1024 * 1024;

interface Envio {
  tipo: TipoImportacao;
  nomeArquivo: string;
  conteudoBase64: string;
}

/** Three steps: send the file, review the preview (errors per row), confirm. */
export function Importar() {
  const [tipo, setTipo] = useState<TipoImportacao>('clientes');
  const [envio, setEnvio] = useState<Envio | null>(null);
  const [erroArquivo, setErroArquivo] = useState<string | null>(null);
  const idArquivo = useId();

  const previa = useMutation({
    mutationFn: (e: Envio) => api<PreviaImportacao>('/api/importacao/previa', { corpo: e }),
  });
  const confirmacao = useMutation({
    mutationFn: (e: Envio) =>
      api<{ importadas: number; comErro: number }>('/api/importacao/confirmar', { corpo: e }),
  });

  const recomecar = () => {
    setEnvio(null);
    previa.reset();
    confirmacao.reset();
  };

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErroArquivo(null);
    const arquivo = (new FormData(e.currentTarget).get('arquivo') as File | null) ?? null;
    if (!arquivo || arquivo.size === 0) return setErroArquivo('Escolha um arquivo.');
    if (!/\.csv$/i.test(arquivo.name)) {
      return setErroArquivo(
        /\.xlsx$/i.test(arquivo.name)
          ? 'Arquivos do Excel (.xlsx) ainda não são aceitos. No Excel, use "Salvar como" e escolha "CSV".'
          : 'Envie um arquivo CSV (.csv).',
      );
    }
    if (arquivo.size > TAMANHO_MAXIMO)
      return setErroArquivo('O arquivo passa de 5 MB. Divida a planilha.');
    const novo = { tipo, nomeArquivo: arquivo.name, conteudoBase64: await lerComoBase64(arquivo) };
    setEnvio(novo);
    previa.mutate(novo);
  };

  const etapa = confirmacao.isSuccess ? 3 : previa.isSuccess ? 2 : 1;

  return (
    <>
      <Cabecalho titulo="Importar planilha" />
      <ol className="mb-6 flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label="Etapas">
        {['Enviar arquivo', 'Revisar prévia', 'Concluído'].map((rotulo, i) => (
          <li
            key={rotulo}
            aria-current={etapa === i + 1 ? 'step' : undefined}
            className={etapa === i + 1 ? 'font-semibold' : 'text-muted-foreground'}
          >
            {i + 1}. {rotulo}
          </li>
        ))}
      </ol>

      {etapa === 1 && (
        <form onSubmit={(e) => void enviar(e)} className="flex max-w-xl flex-col gap-4">
          <Selecao
            rotulo="O que você vai importar?"
            value={tipo}
            onChange={(e) => setTipo(e.target.value as TipoImportacao)}
          >
            {TIPOS_IMPORTACAO.map((t) => (
              <option key={t} value={t}>
                {ROTULO_TIPO[t]}
              </option>
            ))}
          </Selecao>
          <p className="text-muted-foreground">
            Use o modelo: a primeira linha precisa ter os nomes das colunas. Clientes são
            identificados pelo código do cliente; unidades e setores, pelo nome. Até 5.000 linhas e
            5 MB por arquivo.
          </p>
          <a
            href={`/api/importacao/modelos/${tipo}`}
            download
            className="inline-flex items-center gap-2 self-start"
          >
            <Download className="size-4" aria-hidden />
            Baixar modelo de {ROTULO_TIPO[tipo].toLowerCase()} (CSV)
          </a>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={idArquivo} className="font-medium">
              Arquivo CSV
            </label>
            <input
              id={idArquivo}
              name="arquivo"
              type="file"
              accept=".csv,text/csv"
              required
              className={`${classeInput} py-1.5`}
            />
          </div>
          {erroArquivo && <Alerta tipo="erro">{erroArquivo}</Alerta>}
          {previa.isError && <Alerta tipo="erro">{mensagemDeErro(previa.error)}</Alerta>}
          <Button type="submit" carregando={previa.isPending} className="self-start">
            Ver prévia
          </Button>
        </form>
      )}

      {etapa === 2 && previa.data && envio && (
        <div className="flex flex-col gap-4">
          <Alerta tipo={previa.data.comErro ? 'info' : 'sucesso'}>
            <p>
              <strong>{envio.nomeArquivo}</strong>: {previa.data.total}{' '}
              {previa.data.total === 1 ? 'linha' : 'linhas'}. {previa.data.validas} prontas para
              importar
              {previa.data.comErro > 0 &&
                `, ${previa.data.comErro} com erro (não serão importadas)`}
              .
            </p>
            <p>Nada foi gravado ainda.</p>
          </Alerta>
          {previa.data.erros.length > 0 && (
            <section>
              <h2 className="mb-2 font-semibold">Linhas com erro</h2>
              <ul className="divide-y divide-border rounded-card border border-border">
                {previa.data.erros.map((e) => (
                  <li key={e.linha} className="px-4 py-2">
                    <span className="font-medium tabular">Linha {e.linha}</span>
                    {e.resumo && <span className="text-muted-foreground"> · {e.resumo}</span>}
                    <ul className="mt-1 list-disc pl-5 text-destructive">
                      {e.mensagens.map((m) => (
                        <li key={m} className="break-words">
                          {m}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {previa.data.amostra.length > 0 && (
            <section>
              <h2 className="mb-2 font-semibold">
                Linhas válidas{' '}
                {previa.data.validas > previa.data.amostra.length &&
                  `(primeiras ${previa.data.amostra.length})`}
              </h2>
              <ul className="divide-y divide-border rounded-card border border-border">
                {previa.data.amostra.map((l) => (
                  <li key={l.linha} className="px-4 py-2 break-words">
                    <span className="tabular text-muted-foreground">Linha {l.linha} · </span>
                    {l.resumo}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {confirmacao.isError && <Alerta tipo="erro">{mensagemDeErro(confirmacao.error)}</Alerta>}
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => confirmacao.mutate(envio)}
              carregando={confirmacao.isPending}
              disabled={previa.data.validas === 0}
            >
              Importar {previa.data.validas} {previa.data.validas === 1 ? 'linha' : 'linhas'}
            </Button>
            <Button variante="secundario" onClick={recomecar}>
              Escolher outro arquivo
            </Button>
          </div>
        </div>
      )}

      {etapa === 3 && confirmacao.data && (
        <div className="flex flex-col gap-4">
          <Alerta tipo="sucesso">
            {confirmacao.data.importadas}{' '}
            {confirmacao.data.importadas === 1 ? 'linha importada' : 'linhas importadas'}
            {confirmacao.data.comErro > 0 &&
              `; ${confirmacao.data.comErro} com erro ficaram de fora`}
            .
          </Alerta>
          <div className="flex flex-wrap gap-2">
            <Button onClick={recomecar}>Importar outro arquivo</Button>
            <Link to="/clientes" className="inline-flex min-h-11 items-center px-2 sm:min-h-9">
              Ver clientes
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
