import { SENHA_MIN } from '@glpi/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alerta } from '@/components/ui/alerta';
import { Button } from '@/components/ui/button';
import { Campo } from '@/components/ui/campo';
import { api, ErroDaApi, mensagemDeErro } from '@/lib/api';
import { useTokenDaUrl } from '@/lib/token-da-url';

export function RedefinirSenha() {
  const token = useTokenDaUrl();
  const [pronto, setPronto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [erroSenha, setErroSenha] = useState<string | undefined>();
  const [enviando, setEnviando] = useState(false);

  if (!token) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold">Criar nova senha</h1>
        <Alerta tipo="erro">
          Este link está incompleto. Abra de novo o link do e-mail ou peça um novo.
        </Alerta>
        <Link to="/recuperar-senha">Pedir um novo link</Link>
      </div>
    );
  }

  const enviar = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    setErroSenha(undefined);
    try {
      await api('/api/auth/redefinir-senha', {
        corpo: { token, senha: new FormData(e.currentTarget).get('new-password') },
      });
      setPronto(true);
    } catch (err) {
      if (err instanceof ErroDaApi && err.campos.senha) setErroSenha(err.campos.senha);
      else setErro(mensagemDeErro(err));
    } finally {
      setEnviando(false);
    }
  };

  return (
    <>
      <h1 className="mb-6 text-xl font-semibold">Criar nova senha</h1>
      {pronto ? (
        <div className="flex flex-col gap-4">
          <Alerta tipo="sucesso">
            Senha criada. Por segurança, encerramos os acessos abertos em outros dispositivos.
          </Alerta>
          <Link to="/entrar">Entrar</Link>
        </div>
      ) : (
        <form method="post" onSubmit={(e) => void enviar(e)} className="flex flex-col gap-4">
          {erro && (
            <Alerta tipo="erro">
              {erro} <Link to="/recuperar-senha">Pedir um novo link</Link>
            </Alerta>
          )}
          <Campo
            rotulo="Nova senha"
            id="new-password"
            name="new-password"
            type="password"
            autoComplete="new-password"
            minLength={SENHA_MIN}
            enterKeyHint="done"
            required
            autoFocus
            ajuda={`Pelo menos ${SENHA_MIN} caracteres. Uma frase longa é mais segura e fácil de lembrar.`}
            erro={erroSenha}
          />
          <Button type="submit" carregando={enviando}>
            Salvar nova senha
          </Button>
        </form>
      )}
    </>
  );
}
