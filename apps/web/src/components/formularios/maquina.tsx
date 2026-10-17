import { MODOS_ACESSO, ROTULO_MODO_ACESSO } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, Selecao } from '@/components/ui/campo';
import { Carregando } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { useEnvio } from '@/lib/envio';
import type { ClienteDetalhe, MaquinaFicha } from '@/lib/tipos';
import { valoresDoFormulario } from '@/lib/utils';

/**
 * Create or edit a machine. `completo` = cadastrar_maquinas (every field); otherwise only
 * operational fields (user, AnyDesk, system, IP, sector within the same unit, tags).
 * The API and a database trigger enforce the same split.
 */
export function FormMaquina({
  clienteId,
  maquina,
  completo,
  aoConcluir,
}: {
  clienteId: string;
  maquina?: MaquinaFicha;
  completo: boolean;
  aoConcluir: () => void;
}) {
  const navegar = useNavigate();
  const idTags = useId();
  const cliente = useQuery({
    queryKey: ['cliente', clienteId],
    queryFn: () => api<ClienteDetalhe>(`/api/clientes/${clienteId}`),
  });
  const sugestoes = useQuery({
    queryKey: ['tags', clienteId],
    queryFn: () => api<string[]>(`/api/clientes/${clienteId}/tags`),
  });
  const [unidadeId, setUnidadeId] = useState(maquina?.unidadeId ?? '');

  const envio = useEnvio(
    (corpo: Record<string, unknown>) =>
      maquina
        ? api(`/api/maquinas/${maquina.id}`, { metodo: 'PATCH', corpo })
        : api<{ id: string }>('/api/maquinas', { corpo }).then((r) => {
            void navegar(`/maquinas/${r.id}`);
            return r;
          }),
    [
      ['maquina', maquina?.id],
      ['historico', maquina?.id],
      ['maquinas'],
      ['cliente', clienteId],
      ['busca'],
    ],
    aoConcluir,
  );

  if (cliente.isPending) return <Carregando />;
  if (cliente.isError) return <Alerta tipo="erro">{mensagemDeErro(cliente.error)}</Alerta>;

  const unidades = cliente.data.unidades.filter((u) => u.ativo || u.id === maquina?.unidadeId);
  const setores =
    unidades
      .find((u) => u.id === unidadeId)
      ?.setores.filter((s) => s.ativo || s.id === maquina?.setorId) ?? [];

  const enviar = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = valoresDoFormulario(e.currentTarget);
    const corpo: Record<string, unknown> = {
      ...v,
      tags: (v.tags ?? '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    };
    if (!maquina) corpo.clienteId = clienteId;
    // Editing: an empty AnyDesk field keeps the current ID (it is never sent to the form).
    const remover = corpo.removerAnydesk === 'on';
    delete corpo.removerAnydesk;
    if (maquina && !v.anydeskId) {
      if (remover) corpo.anydeskId = null;
      else delete corpo.anydeskId;
    }
    envio.mutate(corpo);
  };

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4">
      {envio.erroGeral && <Alerta tipo="erro">{mensagemDeErro(envio.erroGeral)}</Alerta>}
      {!completo && (
        <Alerta tipo="info">
          Você pode alterar os dados operacionais. Patrimônio, serial, nota fiscal, garantia, nome e
          unidade ficam com o gestor.
        </Alerta>
      )}
      {completo && (
        <>
          <Campo
            rotulo="Nome"
            name="nome"
            defaultValue={maquina?.nome}
            required
            erro={envio.campos.nome}
          />
          <Selecao
            rotulo="Unidade"
            name="unidadeId"
            required
            value={unidadeId}
            onChange={(e) => setUnidadeId(e.target.value)}
            erro={envio.campos.unidadeId}
          >
            <option value="" disabled>
              Escolha a unidade
            </option>
            {unidades.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nome}
              </option>
            ))}
          </Selecao>
        </>
      )}
      <Selecao
        rotulo="Setor"
        name="setorId"
        defaultValue={maquina?.setorId ?? ''}
        key={unidadeId}
        erro={envio.campos.setorId}
      >
        <option value="">Sem setor</option>
        {setores.map((s) => (
          <option key={s.id} value={s.id}>
            {s.nome}
          </option>
        ))}
      </Selecao>
      <Campo
        rotulo="Usuário atual"
        name="usuarioAtual"
        defaultValue={maquina?.usuarioAtual ?? ''}
        autoComplete="off"
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo
          rotulo="Sistema operacional"
          name="sistemaOperacional"
          defaultValue={maquina?.sistemaOperacional ?? ''}
          placeholder="Windows 11 Pro"
        />
        <Campo
          rotulo="IP interno"
          name="ipInterno"
          inputMode="decimal"
          defaultValue={maquina?.ipInterno ?? ''}
          placeholder="192.168.0.10"
          erro={envio.campos.ipInterno}
        />
      </div>
      <Campo
        rotulo="ID do AnyDesk"
        name="anydeskId"
        inputMode="numeric"
        autoComplete="off"
        className="font-mono"
        defaultValue=""
        placeholder={maquina?.temAnydesk ? 'Já cadastrado (preencha só para trocar)' : ''}
        erro={envio.campos.anydeskId}
        ajuda="Só o ID. Nunca guarde a senha de acesso remoto."
      />
      {maquina?.temAnydesk && (
        <label className="flex min-h-9 items-center gap-2">
          <input type="checkbox" name="removerAnydesk" />
          Remover o ID do AnyDesk desta máquina
        </label>
      )}
      <Selecao
        rotulo="Modo de acesso padrão"
        name="modoAcessoPadrao"
        defaultValue={maquina?.modoAcessoPadrao ?? 'com_confirmacao'}
      >
        {MODOS_ACESSO.map((m) => (
          <option key={m} value={m}>
            {ROTULO_MODO_ACESSO[m]}
          </option>
        ))}
      </Selecao>
      {completo && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo
            rotulo="Patrimônio"
            name="patrimonio"
            defaultValue={maquina?.patrimonio ?? ''}
            erro={envio.campos.patrimonio}
          />
          <Campo
            rotulo="Serial"
            name="serial"
            defaultValue={maquina?.serial ?? ''}
            erro={envio.campos.serial}
          />
          <Campo rotulo="Nota fiscal" name="notaFiscal" defaultValue={maquina?.notaFiscal ?? ''} />
          <Campo
            rotulo="Garantia até"
            name="garantiaAte"
            type="date"
            defaultValue={maquina?.garantiaAte ?? ''}
            erro={envio.campos.garantiaAte}
          />
        </div>
      )}
      <Campo
        rotulo="Tags"
        name="tags"
        list={idTags}
        autoComplete="off"
        defaultValue={maquina?.tags.join(', ') ?? ''}
        ajuda="Separe por vírgula. Tags novas são criadas na hora."
        erro={envio.campos.tags}
      />
      <datalist id={idTags}>
        {sugestoes.data?.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <Button type="submit" carregando={envio.isPending} className="self-start">
        {maquina ? 'Salvar alterações' : 'Cadastrar máquina'}
      </Button>
    </form>
  );
}
