import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { mensagemDeErro } from '@/lib/api';
import { chaveEstadoBling, comecarConexaoComBling, estadoDoBling } from '@/lib/bling';
import { formatarData } from '@/lib/utils';
import { Cabecalho } from './placeholders';

/** "Bling" in the settings (gerenciar_configuracoes): connect the store's Bling account, read only. */
export function Bling() {
  const [params] = useSearchParams();
  const q = useQuery({ queryKey: chaveEstadoBling, queryFn: estadoDoBling });
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const conectar = async () => {
    setIndo(true);
    setErro(null);
    try {
      window.location.assign(await comecarConexaoComBling());
    } catch (e) {
      setErro(mensagemDeErro(e));
      setIndo(false);
    }
  };

  return (
    <>
      <Cabecalho titulo="Bling" />
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && (
        <div className="flex max-w-2xl flex-col gap-4">
          {params.get('ok') && <Alerta tipo="sucesso">Bling conectado.</Alerta>}
          {params.get('erro') && (
            <Alerta tipo="erro">
              Não foi possível concluir a conexão com o Bling. Tente conectar de novo.
            </Alerta>
          )}
          <p>
            Com o Bling conectado, a ficha de um cliente pode buscar o cadastro dele pelo CNPJ. O
            sistema só <strong>lê</strong> o cadastro do cliente: nunca grava nada no Bling e nunca
            traz pedido, nota fiscal ou valor.
          </p>
          {!q.data.ativo ? (
            <Alerta tipo="info">
              A integração está desligada neste ambiente. Para ligar, é preciso criar o aplicativo
              no Bling e configurar as chaves no servidor (veja o guia “Ligar o Bling”).
            </Alerta>
          ) : (
            <>
              {q.data.conectado ? (
                <Alerta tipo="sucesso">
                  Conectado desde {q.data.conectadoEm ? formatarData(q.data.conectadoEm) : 'agora'}.
                  A conexão se renova sozinha; se parar de funcionar, conecte de novo.
                </Alerta>
              ) : (
                <Alerta tipo="aviso">O Bling ainda não foi conectado.</Alerta>
              )}
              {erro && <Alerta tipo="erro">{erro}</Alerta>}
              {q.data.podeConectar && (
                <div>
                  <Button carregando={indo} onClick={() => void conectar()}>
                    {q.data.conectado ? 'Conectar de novo' : 'Conectar ao Bling'}
                  </Button>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Você vai para o Bling para autorizar e volta para esta página.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
