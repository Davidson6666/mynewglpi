import type { Mensagem } from './email.js';

// E-mail texts (pt-BR). Never include passwords, ticket descriptions or customer data.

const ASSINATURA =
  '\n\nCybertec Soluções em Informática\nEste é um e-mail automático. Não responda.';

export function emailConvite(para: string, link: string, horas: number): Mensagem {
  return {
    para,
    assunto: 'Convite para o sistema de chamados da Cybertec',
    texto:
      `Você foi convidado para acessar o sistema de chamados da Cybertec.\n\n` +
      `Para criar sua senha, abra o link abaixo:\n${link}\n\n` +
      `O link vale por ${horas} horas e só pode ser usado uma vez.` +
      ASSINATURA,
  };
}

/**
 * Sent instead of the invitation when the address already has an account. It carries no
 * link and no customer name, so it reveals nothing to anyone but the owner of the address.
 */
export function emailConviteJaTemConta(para: string, urlEntrada: string): Mensagem {
  return {
    para,
    assunto: 'Você já tem acesso ao sistema de chamados da Cybertec',
    texto:
      `Alguém pediu um convite para este e-mail, mas ele já tem uma conta no sistema.

` +
      `Para entrar, use o endereço abaixo. Se esqueceu a senha, use "Esqueci a senha" na tela de entrada:
${urlEntrada}

` +
      `Se você não esperava isso, pode ignorar este e-mail.` +
      ASSINATURA,
  };
}

export function emailRecuperacao(para: string, link: string, minutos: number): Mensagem {
  return {
    para,
    assunto: 'Criar uma nova senha',
    texto:
      `Recebemos um pedido para criar uma nova senha para a sua conta.\n\n` +
      `Para continuar, abra o link abaixo:\n${link}\n\n` +
      `O link vale por ${minutos} minutos e só pode ser usado uma vez. ` +
      `Se você não fez esse pedido, ignore este e-mail: sua senha atual continua valendo.` +
      ASSINATURA,
  };
}

export function emailNovoDispositivo(para: string, dispositivo: string, quando: Date): Mensagem {
  const data = quando.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return {
    para,
    assunto: 'Novo acesso à sua conta',
    texto:
      `Sua conta foi acessada de um dispositivo novo.\n\n` +
      `Dispositivo: ${dispositivo}\nData: ${data} (horário de Brasília)\n\n` +
      `Se foi você, não precisa fazer nada. Se não reconhece este acesso, ` +
      `troque sua senha agora pela opção "Esqueci a senha" e avise a Cybertec.` +
      ASSINATURA,
  };
}

/**
 * Notice to a customer user about a ticket (step 11). It carries ONLY the ticket number, one
 * fixed sentence and a link to the login page: never the title, description, comments,
 * attachments or the technician. The link holds no token and no session: whoever opens it logs
 * in first, and the portal then applies its normal authorization.
 */
export function emailAvisoChamado(
  para: string,
  aviso: { numero: string; frase: string; link: string },
): Mensagem {
  return {
    para,
    assunto: `Chamado ${aviso.numero}: novidade`,
    texto:
      `${aviso.frase}.

Chamado: ${aviso.numero}

` +
      `Para ver os detalhes, entre no portal (será pedido o seu login):
${aviso.link}

` +
      `Você escolhe quais avisos recebe por e-mail na tela "Minha empresa", em "Avisos". ` +
      `Se você não esperava este e-mail, pode ignorá-lo.` +
      ASSINATURA,
  };
}

/**
 * Sent to a person whose access was removed (David, 2026-10-18). It says only that the account
 * was deactivated by whoever administers access: not who, and nothing about any ticket. It is an
 * access and security e-mail, so no preference can turn it off.
 */
export function emailContaDesativada(para: string): Mensagem {
  return {
    para,
    assunto: 'Sua conta foi desativada',
    texto:
      'O seu acesso ao sistema de chamados da Cybertec foi desativado por quem administra o acesso.\n\n' +
      'A partir de agora você não consegue mais entrar. ' +
      'Se você não esperava isso, fale com a Cybertec.' +
      ASSINATURA,
  };
}

/** Rough, privacy-friendly device label from the User-Agent (browser + OS only). */
export function descreverDispositivo(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const navegador = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Navegador desconhecido';
  const sistema = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'sistema desconhecido';
  return `${navegador} no ${sistema}`;
}
