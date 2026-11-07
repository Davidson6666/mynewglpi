import { api } from './api';

// The Bling connection in the browser (David, 2026-11-07). Read only toward Bling: a customer is looked up by its CNPJ and the answer is
// a PROPOSAL of registration data; the person applies what they want through the normal forms.

export interface EstadoBling {
  /** The integration is on in this environment (and has everything it needs). */
  ativo: boolean;
  conectado: boolean;
  conectadoEm: string | null;
  /** Who may connect it (the administrator). */
  podeConectar: boolean;
}

export interface ContatoDoBling {
  razaoSocial: string | null;
  nomeFantasia: string | null;
  cnpj: string | null;
  inscricaoEstadual: string | null;
  telefone: string | null;
  email: string | null;
  endereco: string | null;
}

export interface ResultadoBling {
  encontrado: boolean;
  contato?: ContatoDoBling;
}

export const chaveEstadoBling = ['bling', 'estado'] as const;

export const estadoDoBling = () => api<EstadoBling>('/api/bling/estado');

/** The address of Bling the browser must go to, to authorize this system. */
export async function comecarConexaoComBling(): Promise<string> {
  const r = await api<{ url: string }>('/api/bling/conectar', { corpo: {} });
  return r.url;
}

export const consultarNoBling = (clienteId: string) =>
  api<ResultadoBling>(`/api/clientes/${clienteId}/bling/consultar`, { corpo: {} });
