import nodemailer from 'nodemailer';

export interface Mensagem {
  para: string;
  assunto: string;
  texto: string;
}

export interface Mailer {
  enviar(m: Mensagem): Promise<void>;
}

export function criarMailerSmtp(o: { host: string; port: number; from: string }): Mailer {
  const t = nodemailer.createTransport({ host: o.host, port: o.port, secure: false });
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
