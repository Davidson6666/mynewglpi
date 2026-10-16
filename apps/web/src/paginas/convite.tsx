import { SENHA_MIN } from '@glpi/shared';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo } from '@/components/ui/campo';
import { Carregando } from '@/components/ui/estados';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import { useTokenDaUrl } from '@/lib/token-da-url';

export function Convite() {
  const token = useTokenDaUrl();
  const consulta = useQuery({
    queryKey: ['convite', token],
    enabled: token !== null,
    queryFn: () => api<{ email: string }>('/api/convites/consultar', { corpo: { token } }),
  });
  const [pronto, setPronto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);

  if (!token || consulta.isError) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold">Convite</h1>
        <Alerta tipo="erro">
          {consulta.error
            ? mensagemDeErro(consulta.error)
            : 'Este link está incompleto. Abra de novo o link do e-mail.'}
        </Alerta>
        <p className="text-muted-foreground">Peça um novo convite para quem convidou você.</p>
      </div>
    );
  }
  if (consulta.isPending) return <Carregando />;

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const dados = new FormData(e.currentTarget);
    setEnviando(true);
    setErro(null);
    setCampos({});
    try {
      await api('/api/convites/aceitar', {
        corpo: { token, nome: dados.get('name'), senha: dados.get('new-password') },
      });
      setPronto(true);
    } catch (err) {
      if (err instanceof ErroDaApi && Object.keys(err.campos).length > 0) setCampos(err.campos);
      else setErro(mensagemDeErro(err));
    } finally {
      setEnviando(false);
    }
  };

  if (pronto) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold">Conta criada</h1>
        <Alerta tipo="sucesso">
          Tudo certo. Agora é só entrar com seu e-mail e a senha que você criou.
        </Alerta>
        <Link to="/entrar">Entrar</Link>
      </div>
    );
  }

  return (
    <>
      <h1 className="mb-2 text-xl font-semibold">Criar sua conta</h1>
      <p className="mb-6 text-muted-foreground">
        Você foi convidado para o sistema de chamados da Cybertec.
      </p>
      <form method="post" onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
        {erro && <Alerta tipo="erro">{erro}</Alerta>}
        {/* Read-only, but present so password managers save the right username. */}
        <Campo
          rotulo="E-mail"
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          value={consulta.data.email}
          readOnly
        />
        <Campo
          rotulo="Nome"
          id="name"
          name="name"
          autoComplete="name"
          enterKeyHint="next"
          required
          autoFocus
          erro={campos.nome}
        />
        <Campo
          rotulo="Senha"
          id="new-password"
          name="new-password"
          type="password"
          autoComplete="new-password"
          minLength={SENHA_MIN}
          enterKeyHint="done"
          required
          ajuda={`Pelo menos ${SENHA_MIN} caracteres. Uma frase longa é mais segura e fácil de lembrar.`}
          erro={campos.senha}
        />
        <Button type="submit" carregando={enviando}>
          Criar conta
        </Button>
      </form>
    </>
  );
}
