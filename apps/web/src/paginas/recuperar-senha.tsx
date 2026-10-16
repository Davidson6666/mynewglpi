import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo } from '@/components/ui/campo';
import { api, mensagemDeErro } from '@/lib/api';

export function RecuperarSenha() {
  const [resposta, setResposta] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    try {
      const r = await api<{ mensagem: string }>('/api/auth/recuperar-senha', {
        corpo: { email: new FormData(e.currentTarget).get('email') },
      });
      setResposta(r.mensagem);
    } catch (err) {
      setErro(mensagemDeErro(err));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <>
      <h1 className="mb-2 text-xl font-semibold">Esqueci a senha</h1>
      {resposta ? (
        <div className="flex flex-col gap-4">
          <Alerta tipo="sucesso">{resposta}</Alerta>
          <p className="text-muted-foreground">
            O link vale por pouco tempo. Confira também a caixa de spam.
          </p>
          <Link to="/entrar">Voltar para entrar</Link>
        </div>
      ) : (
        <form method="post" onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
          <p className="text-muted-foreground">
            Informe seu e-mail. Se ele estiver cadastrado, enviaremos um link para criar uma nova
            senha.
          </p>
          {erro && <Alerta tipo="erro">{erro}</Alerta>}
          <Campo
            rotulo="E-mail"
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            spellCheck={false}
            enterKeyHint="send"
            required
            autoFocus
          />
          <Button type="submit" carregando={enviando}>
            Enviar link
          </Button>
          <Link to="/entrar" className="self-center">
            Voltar para entrar
          </Link>
        </form>
      )}
    </>
  );
}
