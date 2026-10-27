// E-mail connection (Amazon SES): login and encryption are configured by environment, a login never travels in the clear, a real mail
// server in production must be reached over an encrypted connection, and the message of a bad configuration names only variables.
import { describe, expect, it } from 'vitest';
import { carregarConfig } from '../src/config.js';
import { opcoesDoTransporte } from '../src/email/email.js';

const base = (extra: Record<string, string | undefined>) => ({
  ...process.env,
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  APP_URL: 'http://localhost:5173',
  ...extra,
});
const erro = (extra: Record<string, string | undefined>) => {
  try {
    carregarConfig(base(extra));
  } catch (e) {
    return (e as Error).message;
  }
  return null;
};
const SES = 'email-smtp.sa-east-1.amazonaws.com';

describe('configuração do e-mail', () => {
  it('o que existe hoje continua valendo: sem login e sem TLS em desenvolvimento e na produção que aponta para a própria máquina', () => {
    expect(
      erro({ SMTP_HOST: '127.0.0.1', SMTP_USUARIO: undefined, SMTP_SENHA: undefined }),
    ).toBeNull();
    expect(
      erro({ NODE_ENV: 'production', SMTP_HOST: 'localhost', SMTP_EXIGE_TLS: undefined }),
    ).toBeNull();
  });

  it('aceita o SES completo: servidor, porta 587, login e TLS', () => {
    const c = carregarConfig(
      base({
        NODE_ENV: 'production',
        SMTP_HOST: SES,
        SMTP_PORT: '587',
        SMTP_USUARIO: 'AKIAEXEMPLO',
        SMTP_SENHA: 'senha-de-exemplo',
        SMTP_EXIGE_TLS: 'true',
      }),
    );
    expect(c).toMatchObject({
      SMTP_HOST: SES,
      SMTP_EXIGE_TLS: 'true',
      SMTP_USUARIO: 'AKIAEXEMPLO',
    });
  });

  it('usuário sem senha (ou o contrário) não deixa a API subir', () => {
    expect(erro({ SMTP_USUARIO: 'x', SMTP_SENHA: undefined, SMTP_EXIGE_TLS: 'true' })).toMatch(
      /SMTP_USUARIO, SMTP_SENHA/,
    );
    expect(erro({ SMTP_USUARIO: undefined, SMTP_SENHA: 'x' })).toMatch(/SMTP_USUARIO, SMTP_SENHA/);
  });

  it('com login a conexão tem de ser criptografada: a senha nunca vai em texto aberto', () => {
    expect(erro({ SMTP_USUARIO: 'x', SMTP_SENHA: 'y', SMTP_EXIGE_TLS: 'false' })).toMatch(
      /SMTP_EXIGE_TLS/,
    );
  });

  it('em produção, um servidor de e-mail de verdade exige TLS', () => {
    expect(erro({ NODE_ENV: 'production', SMTP_HOST: SES, SMTP_EXIGE_TLS: 'false' })).toMatch(
      /SMTP_EXIGE_TLS/,
    );
  });

  it('a mensagem de erro nomeia só variáveis, nunca o valor da senha', () => {
    const m = erro({
      SMTP_USUARIO: 'USUARIO-SECRETO',
      SMTP_SENHA: 'SENHA-SECRETA',
      SMTP_EXIGE_TLS: 'false',
    });
    expect(m).toMatch(/SMTP_EXIGE_TLS/);
    expect(m).not.toMatch(/SECRET/);
  });
});

describe('como a conexão é feita', () => {
  it('587 começa aberta e sobe para TLS (STARTTLS) sem aceitar enviar em texto aberto', () => {
    expect(
      opcoesDoTransporte({
        host: SES,
        port: 587,
        from: 'x@y.z',
        usuario: 'u',
        senha: 'p',
        exigeTls: true,
      }),
    ).toMatchObject({ secure: false, requireTLS: true, auth: { user: 'u', pass: 'p' } });
  });

  it('465 já é criptografada desde o começo', () => {
    expect(
      opcoesDoTransporte({ host: SES, port: 465, from: 'x@y.z', exigeTls: true }),
    ).toMatchObject({ secure: true, requireTLS: false });
  });

  it('sem login não manda credencial; desenvolvimento (Mailpit) continua sem TLS; há limite de tempo', () => {
    const o = opcoesDoTransporte({ host: '127.0.0.1', port: 1025, from: 'x@y.z' });
    expect(o).toMatchObject({ secure: false, requireTLS: false, connectionTimeout: 10_000 });
    expect(o).not.toHaveProperty('auth');
    // A password without a user (or the reverse) is never sent.
    expect(
      opcoesDoTransporte({ host: SES, port: 587, from: 'x@y.z', senha: 'p' }),
    ).not.toHaveProperty('auth');
  });
});
