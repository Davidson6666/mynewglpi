import nodemailer from 'nodemailer';

export interface Mensagem {
  para: string;
  assunto: string;
  texto: string;
}

export interface Mailer {
  enviar(m: Mensagem): Promise<void>;
}

export interface OpcoesSmtp {
  host: string;
  port: number;
  from: string;
  /** Login of the provider (Amazon SES: the SMTP user). Only with `senha`, and only over an encrypted connection. */
  usuario?: string | undefined;
  senha?: string | undefined;
  /** Refuse to send unless the connection is encrypted (STARTTLS on 587/25, or TLS from the start on 465). */
  exigeTls?: boolean | undefined;
}

/**
 * How the connection to the mail server is made. Port 465 is encrypted from the first byte; any other port starts in the clear and
 * must upgrade with STARTTLS when `exigeTls` is on, otherwise the message is NOT sent (no fallback to plain text). Short time limits,
 * so a mail server that does not answer cannot hold a request (an invitation, a recovery) for minutes.
 */
export function opcoesDoTransporte(o: OpcoesSmtp) {
  return {
    host: o.host,
    port: o.port,
    secure: o.port === 465,
    requireTLS: Boolean(o.exigeTls) && o.port !== 465,
    ...(o.usuario && o.senha ? { auth: { user: o.usuario, pass: o.senha } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  };
}

export function criarMailerSmtp(o: OpcoesSmtp): Mailer {
  const t = nodemailer.createTransport(opcoesDoTransporte(o));
  return {
    async enviar(m) {
      await t.sendMail({ from: o.from, to: m.para, subject: m.assunto, text: m.texto });
    },
  };
}

/** Test double: keeps messages in memory. */
export class MailerMemoria implements Mailer {
  enviadas: Mensagem[] = [];
  async enviar(m: Mensagem): Promise<void> {
    this.enviadas.push(m);
  }
  para(email: string): Mensagem[] {
    return this.enviadas.filter((m) => m.para === email);
  }
}
