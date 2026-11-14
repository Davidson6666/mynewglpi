import { ROTULO_TIPO_CONTRATO, formatarCnpj } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Plus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { FichaDoCliente } from '@/components/ficha/ficha-do-cliente';
import { BackupDoClienteTab } from '@/components/backup/backup-do-cliente';
import { RedeDoClienteTab } from '@/components/rede/rede-do-cliente';
import { FormCliente } from '@/components/formularios/cliente';
import {
  BotaoAtivo,
  FormContrato,
  FormSetor,
  FormUnidade,
  FormUnidadesUsuario,
} from '@/components/formularios/estrutura';
import { FormMaquina } from '@/components/formularios/maquina';
import { AcoesRemotasDoCliente } from '@/components/implantacao/acoes-do-cliente';
import { AgendamentosDoCliente } from '@/components/implantacao/agendamentos';
import { CodigosDeImplantacao } from '@/components/implantacao/codigos';
import { MaquinasPendentes } from '@/components/implantacao/aprovacao';
import { ArquivosNfoDoCliente } from '@/components/maquinas/arquivos-nfo-cliente';
import { OrcamentosDoCliente } from '@/components/orcamentos/lista-cliente';
import { MaquinasAgrupadas } from '@/components/maquinas/lista-agrupada';
import { Abas } from '@/components/ui/abas';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/dialogo';
import { Carregando, ErroAoCarregar, Vazio } from '@/components/ui/estados';
import { api, mensagemDeErro } from '@/lib/api';
import { tem, useSessao } from '@/lib/sessao';
import type { ClienteDetalhe } from '@/lib/tipos';
import { formatarData } from '@/lib/utils';

type Edicao =
  | { tipo: 'cliente' }
  | { tipo: 'unidade'; id?: string }
  | { tipo: 'setor'; unidadeId: string; id?: string }
  | { tipo: 'contrato'; id?: string }
  | { tipo: 'maquina' }
  | { tipo: 'unidadesUsuario'; usuarioId: string }
  | null;

export function Cliente() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['cliente', id],
    queryFn: () => api<ClienteDetalhe>(`/api/clientes/${id}`),
  });
  return (
    <>
      <Link
        to="/clientes"
        className="mb-4 inline-flex items-center gap-1 no-underline hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Clientes
      </Link>
      {q.isPending && <Carregando />}
      {q.isError && (
        <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
      )}
      {q.data && <Ficha c={q.data} />}
    </>
  );
}

function Secao({
  titulo,
  acao,
  children,
}: {
  titulo: string;
  acao?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-card border border-border p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{titulo}</h2>
        {acao}
      </div>
      {children}
    </section>
  );
}

function Ficha({ c }: { c: ClienteDetalhe }) {
  const { data: eu } = useSessao();
  const [edicao, setEdicao] = useState<Edicao>(null);
  const [aba, setAba] = useState('maquinas');
  const fechar = () => setEdicao(null);
  if (!eu) return null;
  const cadastra = tem(eu, 'cadastrar_clientes');
  const atualizar = [['cliente', c.id], ['clientes']];

  const unidadeEditada =
    edicao?.tipo === 'unidade' ? c.unidades.find((u) => u.id === edicao.id) : undefined;
  const setorEditado =
    edicao?.tipo === 'setor'
      ? c.unidades.flatMap((u) => u.setores).find((s) => s.id === edicao.id)
      : undefined;
  const contratoEditado =
    edicao?.tipo === 'contrato' ? c.contratos.find((x) => x.id === edicao.id) : undefined;
  const usuarioEditado =
    edicao?.tipo === 'unidadesUsuario'
      ? c.usuariosCliente.find((u) => u.id === edicao.usuarioId)
      : undefined;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold break-words">
            {c.razaoSocial}
            {!c.ativo && (
              <span className="ml-2 rounded-control bg-surface px-1.5 py-0.5 align-middle text-xs font-normal text-muted-foreground">
                Desativado
              </span>
            )}
          </h1>
          <p className="text-muted-foreground break-words">
            <span className="font-mono">{c.codigoCliente}</span>
            {c.nomeFantasia ? ` · ${c.nomeFantasia}` : ''}
            {c.cnpj ? ` · CNPJ ${formatarCnpj(c.cnpj)}` : ''}
          </p>
          {c.endereco && <p className="text-muted-foreground break-words">{c.endereco}</p>}
        </div>
        {cadastra && (
          <div className="flex flex-wrap gap-2">
            <Button variante="secundario" onClick={() => setEdicao({ tipo: 'cliente' })}>
              <Pencil className="size-4" aria-hidden />
              Editar
            </Button>
            <BotaoAtivo
              url={`/api/clientes/${c.id}`}
              ativo={c.ativo}
              nome="cliente"
              tamanho="normal"
              atualizar={atualizar}
              aviso={
                c.ativo
                  ? 'O cliente sai da lista padrão e da busca. Máquinas, histórico e vínculos continuam guardados.'
                  : undefined
              }
            />
          </div>
        )}
      </header>

      {c.observacoesInternas && (
        <div className="rounded-card bg-surface p-3">
          <p className="text-xs font-medium text-muted-foreground">Observações internas</p>
          <p className="whitespace-pre-line break-words">{c.observacoesInternas}</p>
        </div>
      )}

      <Abas
        rotulo="Dados do cliente"
        ativa={aba}
        aoMudar={setAba}
        abas={[
          {
            id: 'maquinas',
            rotulo: 'Máquinas',
            conteudo: (
              <div className="flex flex-col gap-4">
                <MaquinasPendentes clienteId={c.id} />

                <MaquinasAgrupadas
                  cliente={c}
                  podeCadastrar={tem(eu, 'cadastrar_maquinas') && c.unidades.some((u) => u.ativo)}
                  podePedirLote={tem(eu, 'executar_acoes_remotas')}
                  podeDesativar={tem(eu, 'cadastrar_maquinas')}
                  podeOrcar={tem(eu, 'fazer_orcamentos')}
                  aoNova={() => setEdicao({ tipo: 'maquina' })}
                />
              </div>
            ),
          },
          {
            id: 'ficha',
            rotulo: 'Ficha do cliente',
            conteudo: <FichaDoCliente clienteId={c.id} />,
          },
          {
            id: 'rede',
            rotulo: 'Rede',
            conteudo: <RedeDoClienteTab clienteId={c.id} />,
          },
          {
            id: 'backup',
            rotulo: 'Backup',
            conteudo: <BackupDoClienteTab clienteId={c.id} />,
          },
          {
            id: 'unidades',
            rotulo: 'Unidades e setores',
            conteudo: (
              <Secao
                titulo="Unidades e setores"
                acao={
                  cadastra && (
                    <Button tamanho="pequeno" onClick={() => setEdicao({ tipo: 'unidade' })}>
                      <Plus className="size-4" aria-hidden />
                      Nova unidade
                    </Button>
                  )
                }
              >
                {c.unidades.length === 0 ? (
                  <Vazio titulo="Nenhuma unidade cadastrada" />
                ) : (
                  <ul className="flex flex-col gap-3">
                    {c.unidades.map((u) => (
                      <li key={u.id} className="rounded-card border border-border p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium break-words">
                              {u.nome}
                              {!u.ativo && (
                                <span className="ml-2 text-xs text-muted-foreground">
                                  (desativada)
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-muted-foreground break-words">
                              {[
                                u.endereco,
                                u.responsavelLocal && `Responsável: ${u.responsavelLocal}`,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                            <p className="text-xs text-muted-foreground tabular">
                              {u.maquinasAtivas}{' '}
                              {u.maquinasAtivas === 1 ? 'máquina ativa' : 'máquinas ativas'}
                            </p>
                          </div>
                          {cadastra && (
                            <div className="flex flex-wrap gap-1">
                              <Button
                                variante="fantasma"
                                tamanho="pequeno"
                                onClick={() => setEdicao({ tipo: 'unidade', id: u.id })}
                              >
                                Editar
                              </Button>
                              <Button
                                variante="fantasma"
                                tamanho="pequeno"
                                onClick={() => setEdicao({ tipo: 'setor', unidadeId: u.id })}
                              >
                                Novo setor
                              </Button>
                              <BotaoAtivo
                                url={`/api/unidades/${u.id}`}
                                ativo={u.ativo}
                                nome={`a unidade ${u.nome}`}
                                atualizar={atualizar}
                              />
                            </div>
                          )}
                        </div>
                        {u.setores.length > 0 && (
                          <ul className="mt-2 flex flex-col divide-y divide-border border-t border-border">
                            {u.setores.map((s) => (
                              <li
                                key={s.id}
                                className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                              >
                                <span className="min-w-0 break-words">
                                  {s.nome}
                                  {!s.ativo && (
                                    <span className="ml-2 text-xs text-muted-foreground">
                                      (desativado)
                                    </span>
                                  )}
                                </span>
                                {cadastra && (
                                  <span className="flex gap-1">
                                    <Button
                                      variante="fantasma"
                                      tamanho="pequeno"
                                      onClick={() =>
                                        setEdicao({ tipo: 'setor', unidadeId: u.id, id: s.id })
                                      }
                                    >
                                      Editar
                                    </Button>
                                    <BotaoAtivo
                                      url={`/api/setores/${s.id}`}
                                      ativo={s.ativo}
                                      nome={`o setor ${s.nome}`}
                                      atualizar={atualizar}
                                    />
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Secao>
            ),
          },
          ...(tem(eu, 'fazer_orcamentos')
            ? [
                {
                  id: 'orcamentos',
                  rotulo: 'Orçamentos',
                  conteudo: <OrcamentosDoCliente clienteId={c.id} />,
                },
              ]
            : []),
          ...(tem(eu, 'baixar_nfo')
            ? [
                {
                  id: 'arquivos-nfo',
                  rotulo: 'Arquivos msinfo32',
                  conteudo: <ArquivosNfoDoCliente clienteId={c.id} />,
                },
              ]
            : []),
          ...(tem(eu, 'cadastrar_maquinas')
            ? [
                {
                  id: 'implantacao',
                  rotulo: 'Implantação',
                  conteudo: (
                    <div className="flex flex-col gap-4">
                      <CodigosDeImplantacao cliente={c} />
                      <AcoesRemotasDoCliente cliente={c} />
                      {tem(eu, 'executar_acoes_remotas') && <AgendamentosDoCliente cliente={c} />}
                    </div>
                  ),
                },
              ]
            : []),
          {
            id: 'contratos',
            rotulo: 'Contratos',
            conteudo: (
              <Secao
                titulo="Contratos"
                acao={
                  cadastra && (
                    <Button tamanho="pequeno" onClick={() => setEdicao({ tipo: 'contrato' })}>
                      <Plus className="size-4" aria-hidden />
                      Novo contrato
                    </Button>
                  )
                }
              >
                {c.contratos.length === 0 ? (
                  <Vazio titulo="Nenhum contrato cadastrado" />
                ) : (
                  <ul className="flex flex-col divide-y divide-border">
                    {c.contratos.map((ct) => (
                      <li
                        key={ct.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <span className="min-w-0">
                          <span className="font-medium">{ROTULO_TIPO_CONTRATO[ct.tipo]}</span>
                          {ct.horasIncluidas !== null && ` · ${Number(ct.horasIncluidas)} h`}
                          <span className="block text-xs text-muted-foreground tabular">
                            {formatarData(ct.inicio)} a{' '}
                            {ct.fim ? formatarData(ct.fim) : 'sem fim definido'}
                            {!ct.ativo && ' · desativado'}
                          </span>
                        </span>
                        {cadastra && (
                          <span className="flex gap-1">
                            <Button
                              variante="fantasma"
                              tamanho="pequeno"
                              onClick={() => setEdicao({ tipo: 'contrato', id: ct.id })}
                            >
                              Editar
                            </Button>
                            <BotaoAtivo
                              url={`/api/contratos/${ct.id}`}
                              ativo={ct.ativo}
                              nome="o contrato"
                              atualizar={atualizar}
                            />
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Secao>
            ),
          },
          {
            id: 'pessoas',
            rotulo: 'Pessoas',
            conteudo: (
              <div className="flex flex-col gap-4">
                <Secao
                  titulo="Técnicos da carteira"
                  acao={
                    tem(eu, 'gerenciar_carteira') && <Link to="/carteira">Gerenciar carteira</Link>
                  }
                >
                  {c.tecnicos.length === 0 ? (
                    <p className="text-muted-foreground">
                      Nenhum técnico tem este cliente na carteira.
                    </p>
                  ) : (
                    <p>{c.tecnicos.map((t) => t.nome).join(', ')}</p>
                  )}
                </Secao>

                {tem(eu, 'gerenciar_carteira', 'gerenciar_usuarios') && (
                  <Secao titulo="Usuários do cliente">
                    {c.usuariosCliente.length === 0 ? (
                      <p className="text-muted-foreground">
                        Nenhum usuário deste cliente. Convide pela tela de usuários.
                      </p>
                    ) : (
                      <ul className="flex flex-col divide-y divide-border">
                        {c.usuariosCliente.map((u) => (
                          <li
                            key={u.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2"
                          >
                            <span className="min-w-0">
                              <span className="block font-medium break-words">{u.nome}</span>
                              <span className="block text-xs text-muted-foreground break-all">
                                {u.email}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                Unidades:{' '}
                                {u.unidadeIds.length
                                  ? c.unidades
                                      .filter((x) => u.unidadeIds.includes(x.id))
                                      .map((x) => x.nome)
                                      .join(', ')
                                  : 'nenhuma (não vê máquinas)'}
                              </span>
                            </span>
                            {tem(eu, 'gerenciar_carteira') && (
                              <Button
                                variante="secundario"
                                tamanho="pequeno"
                                onClick={() =>
                                  setEdicao({ tipo: 'unidadesUsuario', usuarioId: u.id })
                                }
                              >
                                Definir unidades
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </Secao>
                )}
              </div>
            ),
          },
        ]}
      />

      <Dialogo aberto={edicao?.tipo === 'cliente'} aoFechar={fechar} titulo="Editar cliente">
        <FormCliente cliente={c} aoConcluir={fechar} />
      </Dialogo>
      <Dialogo
        aberto={edicao?.tipo === 'unidade'}
        aoFechar={fechar}
        titulo={unidadeEditada ? 'Editar unidade' : 'Nova unidade'}
      >
        <FormUnidade clienteId={c.id} unidade={unidadeEditada} aoConcluir={fechar} />
      </Dialogo>
      <Dialogo
        aberto={edicao?.tipo === 'setor'}
        aoFechar={fechar}
        titulo={setorEditado ? 'Editar setor' : 'Novo setor'}
      >
        {edicao?.tipo === 'setor' && (
          <FormSetor
            clienteId={c.id}
            unidadeId={edicao.unidadeId}
            setor={setorEditado}
            aoConcluir={fechar}
          />
        )}
      </Dialogo>
      <Dialogo
        aberto={edicao?.tipo === 'contrato'}
        aoFechar={fechar}
        titulo={contratoEditado ? 'Editar contrato' : 'Novo contrato'}
      >
        <FormContrato clienteId={c.id} contrato={contratoEditado} aoConcluir={fechar} />
      </Dialogo>
      <Dialogo aberto={edicao?.tipo === 'maquina'} aoFechar={fechar} titulo="Nova máquina">
        <FormMaquina clienteId={c.id} completo aoConcluir={fechar} />
      </Dialogo>
      <Dialogo
        aberto={edicao?.tipo === 'unidadesUsuario'}
        aoFechar={fechar}
        titulo="Unidades que o usuário pode ver"
      >
        {usuarioEditado && (
          <FormUnidadesUsuario cliente={c} usuario={usuarioEditado} aoConcluir={fechar} />
        )}
      </Dialogo>
    </div>
  );
}
