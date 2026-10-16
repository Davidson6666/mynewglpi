import type { Perfil, Permissao, PermissaoIndividual, TipoUsuario } from '@glpi/shared';

// Response shapes of the user management endpoints (apps/api/src/usuarios/rotas.ts).

export interface UsuarioResumo {
  id: string;
  nome: string;
  email: string;
  tipo: TipoUsuario;
  ativo: boolean;
  mfaAtivo: boolean;
  ultimoLoginEm: string | null;
  perfis: Perfil[];
  clientes: string[];
}

export interface UsuarioDetalhado extends Omit<UsuarioResumo, 'clientes'> {
  individuais: PermissaoIndividual[];
  efetivas: Permissao[];
}

export interface PerfilDisponivel {
  codigo: Perfil;
  nome: string;
  tipo: TipoUsuario;
  permissoes: Permissao[];
  podeConceder: boolean;
}

export interface ConvitePendente {
  id: string;
  email: string;
  perfil: Perfil;
  cliente: string | null;
  criadoEm: string;
  expiraEm: string;
}
