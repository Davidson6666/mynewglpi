import {
  ROTULO_TIPO_ATIVO,
  TIPOS_ATIVO_FICHA,
  formatarCnpj,
  type FichaCliente,
  type TipoAtivoFicha,
} from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { Download, FileUp, Plus, Search, Trash2 } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo, Selecao } from '@/components/ui/campo';
import { Carregando, ErroAoCarregar } from '@/components/ui/estados';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import {
  chaveEstadoBling,
  consultarNoBling,
  estadoDoBling,
  type ResultadoBling,
} from '@/lib/bling';
import { tem, useSessao } from '@/lib/sessao';
import {
  exportarFicha,
  fichaParaForm,
  formParaEntrada,
  importarFicha,
  novoAtivo,
  novoContato,
  propostaParaForm,
  salvarFicha,
  type AtivoForm,
  type ContatoForm,
  type FichaForm,
} from '@/lib/ficha';
import { useEnvio } from '@/lib/envio';
import type { ClienteDetalhe, Unidade } from '@/lib/tipos';
import { CampoSenha } from './campo-senha';
import { CamposExtras } from './campos-extras';
import { PainelBling } from './painel-bling';

function Bloco({ titulo, id, children }: { titulo: string; id: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-card border border-border p-4">
      <h3 id={id} className="mb-3 font-semibold">
        {titulo}
      </h3>
      {children}
    </section>
  );
}

/**
 * The tab "Ficha do cliente" (David, 2026-11-07): the form of the paper sheet inside the system. It loads the sheet, and the form below
 * starts again (new key) every time the server sends a newer one, so a saved sheet is always what is on screen.
 */
export function FichaDoCliente({ clienteId }: { clienteId: string }) {
  const q = useQuery({
    queryKey: ['ficha', clienteId],
    queryFn: () => api<FichaCliente>(`/api/clientes/${clienteId}/ficha`),
  });
  // The units and sectors of the customer, for the place of each piece of equipment (the customer page already loaded them).
  const cliente = useQuery({
    queryKey: ['cliente', clienteId],
    queryFn: () => api<ClienteDetalhe>(`/api/clientes/${clienteId}`),
  });
  const [reinicio, setReinicio] = useState(0);
  // The "saved" notice lives here: the form below starts again with the new sheet right after a save.
  const [salva, setSalva] = useState(false);
  if (q.isPending) return <Carregando />;
  if (q.isError) {
    return (
      <ErroAoCarregar mensagem={mensagemDeErro(q.error)} tentarDeNovo={() => void q.refetch()} />
    );
  }
  return (
    <Formulario
      key={`${q.data.atualizadoEm ?? 'nova'}-${reinicio}`}
      ficha={q.data}
      clienteId={clienteId}
      unidades={cliente.data?.unidades ?? []}
      salva={salva}
      aoSalvar={() => setSalva(true)}
      aoEditar={() => setSalva(false)}
      recarregar={() => {
        setReinicio((n) => n + 1);
        void q.refetch();
      }}
    />
  );
}

function Formulario({
  ficha,
  clienteId,
  unidades,
  salva,
  aoSalvar,
  aoEditar,
  recarregar,
}: {
  ficha: FichaCliente;
  clienteId: string;
  unidades: Unidade[];
  salva: boolean;
  aoSalvar: () => void;
  aoEditar: () => void;
  recarregar: () => void;
}) {
  const [form, setForm] = useState<FichaForm>(() => fichaParaForm(ficha));
  const [avisos, setAvisos] = useState<string[] | null>(null);
  const { data: eu } = useSessao();
  // "Buscar no Bling" appears only where the integration is on and connected, for who may register customers.
  const podeBuscarNoBling = Boolean(eu && tem(eu, 'cadastrar_clientes'));
  const estadoBling = useQuery({
    queryKey: chaveEstadoBling,
    queryFn: estadoDoBling,
    enabled: podeBuscarNoBling,
  });
  const [bling, setBling] = useState<ResultadoBling | null>(null);
  const [buscandoNoBling, setBuscandoNoBling] = useState(false);
  const [erroBling, setErroBling] = useState<string | null>(null);
  const [comSenhas, setComSenhas] = useState(false);
  const [exportando, setExportando] = useState<'xlsx' | 'pdf' | null>(null);
  const [importando, setImportando] = useState(false);
  const [erroArquivo, setErroArquivo] = useState<string | null>(null);
  const [arquivoBaixado, setArquivoBaixado] = useState<string | null>(null);
  const seletor = useRef<HTMLInputElement>(null);
  const somenteLeitura = !ficha.podeEditar;
  const podeVerSenhas = ficha.podeVerSenhas;

  const salvar = useEnvio(
    () => salvarFicha(clienteId, formParaEntrada(form, ficha.atualizadoEm)),
    [['ficha', clienteId]],
    aoSalvar,
  );
  const conflito = salvar.error instanceof ErroDaApi && salvar.error.status === 409;

  const geral = (campo: keyof FichaForm['geral'], valor: string) => {
    aoEditar();
    setForm((f) => ({ ...f, geral: { ...f.geral, [campo]: valor } }));
  };
  const mexer = (fn: (f: FichaForm) => FichaForm) => {
    aoEditar();
    setForm(fn);
  };
  const trocarContato = (chave: string, mudou: Partial<ContatoForm>) =>
    mexer((f) => ({
      ...f,
      contatos: f.contatos.map((c) => (c.chave === chave ? { ...c, ...mudou } : c)),
    }));
  const trocarAtivo = (chave: string, mudou: Partial<AtivoForm>) =>
    mexer((f) => ({
      ...f,
      ativos: f.ativos.map((a) => (a.chave === chave ? { ...a, ...mudou } : a)),
    }));

  const exportar = async (formato: 'xlsx' | 'pdf') => {
    setExportando(formato);
    setErroArquivo(null);
    setArquivoBaixado(null);
    try {
      setArquivoBaixado(await exportarFicha(clienteId, formato, comSenhas));
    } catch (e) {
      setErroArquivo(mensagemDeErro(e));
    } finally {
      setExportando(null);
    }
  };

  const buscarNoBling = async () => {
    setBuscandoNoBling(true);
    setErroBling(null);
    try {
      setBling(await consultarNoBling(clienteId));
    } catch (e) {
      setErroBling(mensagemDeErro(e));
      setBling(null);
    } finally {
      setBuscandoNoBling(false);
    }
  };

  const importar = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    setImportando(true);
    setErroArquivo(null);
    setArquivoBaixado(null);
    try {
      const proposta = await importarFicha(clienteId, arquivo);
      setForm(propostaParaForm(proposta, ficha));
      setAvisos(proposta.avisos);
      aoEditar();
    } catch (e) {
      setErroArquivo(mensagemDeErro(e));
    } finally {
      setImportando(false);
    }
  };

  const c = ficha.cadastro;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Os dados do cliente, os contatos e os equipamentos de rede num lugar só.
          {podeVerSenhas
            ? ' As senhas ficam escondidas até você pedir.'
            : ' As senhas ficam só com o gestor.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variante="secundario"
            tamanho="pequeno"
            carregando={exportando === 'xlsx'}
            onClick={() => void exportar('xlsx')}
          >
            <Download className="size-4" aria-hidden />
            Exportar planilha
          </Button>
          <Button
            type="button"
            variante="secundario"
            tamanho="pequeno"
            carregando={exportando === 'pdf'}
            onClick={() => void exportar('pdf')}
          >
            <Download className="size-4" aria-hidden />
            Exportar PDF
          </Button>
          {podeBuscarNoBling && estadoBling.data?.ativo && estadoBling.data.conectado && (
            <Button
              type="button"
              variante="secundario"
              tamanho="pequeno"
              carregando={buscandoNoBling}
              onClick={() => void buscarNoBling()}
            >
              <Search className="size-4" aria-hidden />
              Buscar no Bling
            </Button>
          )}
          {!somenteLeitura && (
            <>
              <input
                ref={seletor}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label="Planilha da ficha"
                className="sr-only"
                onChange={(e) => {
                  void importar(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <Button
                type="button"
                variante="secundario"
                tamanho="pequeno"
                carregando={importando}
                onClick={() => seletor.current?.click()}
              >
                <FileUp className="size-4" aria-hidden />
                Importar planilha
              </Button>
            </>
          )}
        </div>
      </div>

      {podeVerSenhas && (
        <div className="flex flex-col gap-1">
          <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={comSenhas}
              onChange={(e) => setComSenhas(e.target.checked)}
            />
            Incluir as senhas no arquivo exportado
          </label>
          {comSenhas && (
            <Alerta tipo="aviso">
              O arquivo vai sair com as senhas em texto aberto. Guarde com cuidado e apague depois
              de usar.
            </Alerta>
          )}
        </div>
      )}
      {erroBling && <Alerta tipo="erro">{erroBling}</Alerta>}
      {bling && !bling.encontrado && (
        <Alerta tipo="info">O Bling não tem um cadastro com o CNPJ deste cliente.</Alerta>
      )}
      {bling?.encontrado && bling.contato && (
        <PainelBling
          contato={bling.contato}
          cadastro={ficha.cadastro}
          geral={form.geral}
          aoUsar={(campos) => {
            aoEditar();
            setForm((f) => ({ ...f, geral: { ...f.geral, ...campos } }));
            setBling(null);
          }}
          aoFechar={() => setBling(null)}
        />
      )}
      {erroArquivo && <Alerta tipo="erro">{erroArquivo}</Alerta>}
      {arquivoBaixado && <Alerta tipo="sucesso">Arquivo baixado: {arquivoBaixado}.</Alerta>}
      {avisos && (
        <Alerta tipo="info">
          <span className="block font-medium">
            Planilha carregada. Revise os dados abaixo e clique em “Salvar ficha” para guardar.
          </span>
          {avisos.map((a) => (
            <span key={a} className="block text-sm">
              {a}
            </span>
          ))}
        </Alerta>
      )}

      <fieldset disabled={somenteLeitura} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
        <legend className="sr-only">Ficha do cliente</legend>

        <Bloco titulo="1. Dados gerais do cliente" id="ficha-geral">
          <dl className="mb-4 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Razão social</dt>
              <dd className="break-words">{c.razaoSocial}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Nome fantasia</dt>
              <dd className="break-words">{c.nomeFantasia ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">CNPJ</dt>
              <dd>{c.cnpj ? formatarCnpj(c.cnpj) : '—'}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Endereço</dt>
              <dd className="break-words">{c.endereco ?? '—'}</dd>
            </div>
          </dl>
          <p className="mb-3 text-xs text-muted-foreground">
            Esses quatro dados são do cadastro do cliente: para mudar, use “Editar” no alto da
            página.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo
              rotulo="Inscrição estadual"
              value={form.geral.inscricaoEstadual}
              maxLength={300}
              onChange={(e) => geral('inscricaoEstadual', e.target.value)}
            />
            <Campo
              rotulo="Telefone principal"
              value={form.geral.telefonePrincipal}
              maxLength={300}
              onChange={(e) => geral('telefonePrincipal', e.target.value)}
            />
            <Campo
              rotulo="Horário de funcionamento"
              value={form.geral.horarioFuncionamento}
              maxLength={300}
              onChange={(e) => geral('horarioFuncionamento', e.target.value)}
            />
            <Campo
              rotulo="Data do cadastro"
              type="date"
              value={form.geral.dataCadastro}
              onChange={(e) => geral('dataCadastro', e.target.value)}
            />
            <Campo
              rotulo="Técnico responsável"
              value={form.geral.tecnicoResponsavel}
              maxLength={300}
              onChange={(e) => geral('tecnicoResponsavel', e.target.value)}
            />
          </div>
          <div className="mt-4">
            <h4 className="mb-2 text-sm font-medium">Outros campos da ficha</h4>
            <CamposExtras
              lista={form.extras}
              aoMudar={(extras) => mexer((f) => ({ ...f, extras }))}
              podeVerSenhas={podeVerSenhas}
              somenteLeitura={somenteLeitura}
              clienteId={clienteId}
              nomeDoDono="da ficha"
            />
          </div>
        </Bloco>

        <Bloco titulo="2. Contatos chave" id="ficha-contatos">
          <div className="flex flex-col gap-4">
            {form.contatos.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum contato ainda.</p>
            )}
            {form.contatos.map((ct, i) => (
              <div
                key={ct.chave}
                className="flex flex-col gap-3 rounded-control border border-border p-3"
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <Campo
                    rotulo="Função / cargo"
                    value={ct.funcao}
                    maxLength={300}
                    onChange={(e) => trocarContato(ct.chave, { funcao: e.target.value })}
                    ajuda={
                      i === 0
                        ? 'Por exemplo: Responsável financeiro, Contato principal, Suporte emergencial.'
                        : undefined
                    }
                  />
                  <Campo
                    rotulo="Nome do contato"
                    value={ct.nome}
                    maxLength={300}
                    onChange={(e) => trocarContato(ct.chave, { nome: e.target.value })}
                  />
                  <Campo
                    rotulo="E-mail"
                    type="email"
                    value={ct.email}
                    maxLength={254}
                    onChange={(e) => trocarContato(ct.chave, { email: e.target.value })}
                  />
                  <Campo
                    rotulo="Telefone / WhatsApp"
                    value={ct.telefone}
                    maxLength={300}
                    onChange={(e) => trocarContato(ct.chave, { telefone: e.target.value })}
                  />
                </div>
                <CamposExtras
                  lista={ct.extras}
                  aoMudar={(extras) => trocarContato(ct.chave, { extras })}
                  podeVerSenhas={podeVerSenhas}
                  somenteLeitura={somenteLeitura}
                  clienteId={clienteId}
                  nomeDoDono={`do contato ${ct.nome || ct.funcao || i + 1}`}
                />
                {!somenteLeitura && (
                  <Button
                    type="button"
                    variante="fantasma"
                    tamanho="pequeno"
                    className="self-end"
                    onClick={() =>
                      mexer((f) => ({
                        ...f,
                        contatos: f.contatos.filter((x) => x.chave !== ct.chave),
                      }))
                    }
                    aria-label={`Remover o contato ${ct.nome || ct.funcao || i + 1}`}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    Remover contato
                  </Button>
                )}
              </div>
            ))}
            {!somenteLeitura && (
              <Button
                type="button"
                variante="secundario"
                tamanho="pequeno"
                className="self-start"
                onClick={() => mexer((f) => ({ ...f, contatos: [...f.contatos, novoContato()] }))}
              >
                <Plus className="size-4" aria-hidden />
                Adicionar contato
              </Button>
            )}
          </div>
        </Bloco>

        <Bloco titulo="3. Ativos de rede e infraestrutura" id="ficha-ativos">
          <div className="flex flex-col gap-4">
            {form.ativos.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Nenhum ativo ainda. Adicione o roteador, os links de internet, os switches...
              </p>
            )}
            {form.ativos.map((a, i) => {
              const nome = a.nome || ROTULO_TIPO_ATIVO[a.tipo];
              return (
                <div
                  key={a.chave}
                  className="flex flex-col gap-3 rounded-control border border-border p-3"
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Selecao
                      rotulo="Tipo de ativo"
                      value={a.tipo}
                      onChange={(e) =>
                        trocarAtivo(a.chave, { tipo: e.target.value as TipoAtivoFicha })
                      }
                    >
                      {TIPOS_ATIVO_FICHA.map((t) => (
                        <option key={t} value={t}>
                          {ROTULO_TIPO_ATIVO[t]}
                        </option>
                      ))}
                    </Selecao>
                    <Campo
                      rotulo="Nome do item"
                      value={a.nome}
                      maxLength={300}
                      onChange={(e) => trocarAtivo(a.chave, { nome: e.target.value })}
                      ajuda={
                        i === 0
                          ? 'Por exemplo: Roteador da recepção. Ajuda quando há mais de um.'
                          : undefined
                      }
                    />
                    <Campo
                      rotulo="Marca / modelo"
                      value={a.marcaModelo}
                      maxLength={300}
                      onChange={(e) => trocarAtivo(a.chave, { marcaModelo: e.target.value })}
                    />
                    <Campo
                      rotulo="IP / acesso local"
                      value={a.ipAcesso}
                      maxLength={300}
                      onChange={(e) => trocarAtivo(a.chave, { ipAcesso: e.target.value })}
                    />
                    <Selecao
                      rotulo="Unidade onde está"
                      value={a.unidadeId}
                      onChange={(e) =>
                        // Another unit: the old sector would not belong to it.
                        trocarAtivo(a.chave, { unidadeId: e.target.value, setorId: '' })
                      }
                    >
                      <option value="">Sem local definido</option>
                      {unidades
                        .filter((u) => u.ativo || u.id === a.unidadeId)
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.nome}
                          </option>
                        ))}
                    </Selecao>
                    <Selecao
                      rotulo="Setor onde está"
                      value={a.setorId}
                      disabled={a.unidadeId === ''}
                      onChange={(e) => trocarAtivo(a.chave, { setorId: e.target.value })}
                    >
                      <option value="">Sem setor</option>
                      {(unidades.find((u) => u.id === a.unidadeId)?.setores ?? [])
                        .filter((s) => s.ativo || s.id === a.setorId)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.nome}
                          </option>
                        ))}
                    </Selecao>
                    <Campo
                      rotulo="Usuário do administrador"
                      value={a.usuario}
                      maxLength={300}
                      autoComplete="off"
                      onChange={(e) => trocarAtivo(a.chave, { usuario: e.target.value })}
                    />
                    {podeVerSenhas ? (
                      <CampoSenha
                        rotulo="Senha do administrador"
                        temSenha={a.temSenha}
                        valor={a.senha}
                        aoMudar={(senha) => trocarAtivo(a.chave, { senha })}
                        clienteId={clienteId}
                        alvo="ativo"
                        itemId={a.id}
                      />
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        <span className="font-medium">Senha do administrador</span>
                        <span className="text-muted-foreground">
                          {a.temSenha ? 'Guardada. Só o gestor vê.' : 'Nenhuma guardada.'}
                        </span>
                      </div>
                    )}
                  </div>
                  <Campo
                    rotulo="Observações / porta"
                    value={a.observacoes}
                    maxLength={2000}
                    onChange={(e) => trocarAtivo(a.chave, { observacoes: e.target.value })}
                  />
                  <CamposExtras
                    lista={a.extras}
                    aoMudar={(extras) => trocarAtivo(a.chave, { extras })}
                    podeVerSenhas={podeVerSenhas}
                    somenteLeitura={somenteLeitura}
                    clienteId={clienteId}
                    nomeDoDono={`do ativo ${nome}`}
                  />
                  {!somenteLeitura && (
                    <Button
                      type="button"
                      variante="fantasma"
                      tamanho="pequeno"
                      className="self-end"
                      onClick={() =>
                        mexer((f) => ({
                          ...f,
                          ativos: f.ativos.filter((x) => x.chave !== a.chave),
                        }))
                      }
                      aria-label={`Remover o ativo ${nome}`}
                    >
                      <Trash2 className="size-4" aria-hidden />
                      Remover ativo
                    </Button>
                  )}
                </div>
              );
            })}
            {!somenteLeitura && (
              <Button
                type="button"
                variante="secundario"
                tamanho="pequeno"
                className="self-start"
                onClick={() =>
                  mexer((f) => ({
                    ...f,
                    ativos: [...f.ativos, novoAtivo(f.ativos.at(-1)?.tipo ?? 'roteador')],
                  }))
                }
              >
                <Plus className="size-4" aria-hidden />
                Adicionar ativo de rede
              </Button>
            )}
          </div>
        </Bloco>
      </fieldset>

      {!somenteLeitura && (
        <div className="flex flex-col gap-3">
          {conflito && (
            <Alerta tipo="aviso">
              <span className="block">{mensagemDeErro(salvar.error)}</span>
              <Button
                type="button"
                variante="secundario"
                tamanho="pequeno"
                className="mt-2"
                onClick={recarregar}
              >
                Recarregar a ficha
              </Button>
            </Alerta>
          )}
          {salvar.erroGeral && !conflito && (
            <Alerta tipo="erro">{mensagemDeErro(salvar.erroGeral)}</Alerta>
          )}
          {salva && <Alerta tipo="sucesso">Ficha salva.</Alerta>}
          <div className="flex justify-end">
            <Button
              type="button"
              carregando={salvar.isPending}
              onClick={() => salvar.mutate(undefined)}
            >
              Salvar ficha
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
