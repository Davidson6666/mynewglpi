import type { ResultadoLogin } from '@glpi/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo } from '@/components/ui/campo';
import { Carregando } from '@/components/ui/estados';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import { CHAVE_SESSAO, saida, useSessao } from '@/lib/sessao';
import { caminhoInternoSeguro } from '@/lib/volta';

type Etapa =
  | { tipo: 'senha' }
  | { tipo: 'mfa' }
  | { tipo: 'mfa_cadastro'; otpauthUrl: string; segredo: string };

export function Entrar() {
  const [etapa, setEtapa] = useState<Etapa>({ tipo: 'senha' });
  const queryClient = useQueryClient();
  const navegar = useNavigate();
  const [params] = useSearchParams();
  const volta = params.get('volta');
  const sessao = useSessao();
  // The login screen is showing: a logout, if there was one, is over.
  useEffect(() => {
    saida.emAndamento = false;
  }, []);

  // The e-mail link opens this screen with "volta". Someone who is already signed in goes
  // straight there. Not during a logout: the old session is still cached until it ends, and
  // redirecting then would undo the logout.
  if (volta !== null) {
    if (sessao.isPending) return <Carregando />;
    if (sessao.data && !saida.emAndamento) {
      return <Navigate to={caminhoInternoSeguro(volta)} replace />;
    }
  }

  const concluir = (r: ResultadoLogin) => {
    if (r.etapa === 'concluido') {
      queryClient.setQueryData(CHAVE_SESSAO, r.usuario);
      // Only same-app paths, never an external URL.
      navegar(caminhoInternoSeguro(volta), { replace: true });
    } else if (r.etapa === 'mfa') {
      setEtapa({ tipo: 'mfa' });
    } else {
      setEtapa({ tipo: 'mfa_cadastro', otpauthUrl: r.otpauthUrl, segredo: r.segredo });
    }
  };

  if (etapa.tipo === 'senha') return <FormSenha aoConcluir={concluir} />;
  return (
    <FormCodigo
      cadastro={etapa.tipo === 'mfa_cadastro' ? etapa : null}
      aoConcluir={concluir}
      aoVoltar={() => setEtapa({ tipo: 'senha' })}
    />
  );
}

function FormSenha({ aoConcluir }: { aoConcluir: (r: ResultadoLogin) => void }) {
  const [erro, setErro] = useState<string | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const dados = new FormData(e.currentTarget);
    setEnviando(true);
    setErro(null);
    setCampos({});
    try {
      aoConcluir(
        await api<ResultadoLogin>('/api/auth/login', {
          corpo: { email: dados.get('email'), senha: dados.get('password') },
        }),
      );
    } catch (err) {
      setErro(mensagemDeErro(err));
      if (err instanceof ErroDaApi) setCampos(err.campos);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <>
      <h1 className="mb-6 text-xl font-semibold">Entrar</h1>
      <form method="post" onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
        {erro && <Alerta tipo="erro">{erro}</Alerta>}
        <Campo
          rotulo="E-mail"
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          spellCheck={false}
          enterKeyHint="next"
          required
          autoFocus
          erro={campos.email}
        />
        <Campo
          rotulo="Senha"
          id="current-password"
          name="password"
          type="password"
          autoComplete="current-password"
          enterKeyHint="done"
          required
          erro={campos.senha}
        />
        <Button type="submit" carregando={enviando}>
          Entrar
        </Button>
        <Link to="/recuperar-senha" className="self-center">
          Esqueci a senha
        </Link>
        <Link to="/emergencia" className="inline-flex min-h-11 items-center self-center">
          Sem internet? Contato de emergência
        </Link>
      </form>
    </>
  );
}

function FormCodigo({
  cadastro,
  aoConcluir,
  aoVoltar,
}: {
  cadastro: { otpauthUrl: string; segredo: string } | null;
  aoConcluir: (r: ResultadoLogin) => void;
  aoVoltar: () => void;
}) {
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    if (!cadastro) return;
    let ativo = true;
    // Loaded on demand: only team members enrolling MFA need it.
    void import('qrcode')
      .then((m) => m.default.toDataURL(cadastro.otpauthUrl, { margin: 1, width: 192 }))
      .then((url) => {
        if (ativo) setQr(url);
      });
    return () => {
      ativo = false;
    };
  }, [cadastro]);

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    try {
      aoConcluir(
        await api<ResultadoLogin>('/api/auth/mfa', {
          corpo: { codigo: new FormData(e.currentTarget).get('codigo') },
        }),
      );
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <>
      <h1 className="mb-2 text-xl font-semibold">
        {cadastro ? 'Ative a verificação em duas etapas' : 'Verificação em duas etapas'}
      </h1>
      {cadastro ? (
        <div className="mb-4 flex flex-col gap-3 text-muted-foreground">
          <p>
            Para a equipe, o acesso exige um código do aplicativo autenticador (Google
            Authenticator, Microsoft Authenticator ou outro).
          </p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>Abra o aplicativo e adicione uma conta.</li>
            <li>Leia o QR code ou digite a chave abaixo.</li>
            <li>Informe o código de 6 números que aparecer.</li>
          </ol>
          {qr && (
            <img
              src={qr}
              alt="QR code para o aplicativo autenticador"
              className="size-48 self-center rounded-control bg-white"
            />
          )}
          <p className="text-xs">
            Chave:{' '}
            <code className="font-mono break-all text-foreground">
              {cadastro.segredo.replace(/(.{4})/g, '$1 ').trim()}
            </code>
          </p>
        </div>
      ) : (
        <p className="mb-4 text-muted-foreground">
          Informe o código de 6 números do aplicativo autenticador.
        </p>
      )}
      <form method="post" onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
        {erro && <Alerta tipo="erro">{erro}</Alerta>}
        <Campo
          rotulo="Código"
          id="codigo"
          name="codigo"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          enterKeyHint="done"
          className="font-mono"
          required
          autoFocus
        />
        <Button type="submit" carregando={enviando}>
          {cadastro ? 'Ativar e entrar' : 'Confirmar código'}
        </Button>
        <Button type="button" variante="fantasma" onClick={aoVoltar}>
          Voltar
        </Button>
      </form>
    </>
  );
}
