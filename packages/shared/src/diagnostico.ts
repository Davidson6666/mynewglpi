import { z } from 'zod';

// Diagnosis and logs (David, 2026-11-15; docs/superpowers/specs/2026-11-15-diagnostico-e-logs-design.md): every known problem has a FIXED
// code, a cause in plain Portuguese and a step-by-step fix for the technician. The agent sends only the code and the date; the system joins it
// with the recipe. This catalog is code (one source), not a table. A recipe not yet tried on a real or VM machine is marked "não validada".

export const NIVEIS_DIAGNOSTICO = ['info', 'aviso', 'erro'] as const;
export type NivelDiagnostico = (typeof NIVEIS_DIAGNOSTICO)[number];
export const ROTULO_NIVEL_DIAGNOSTICO: Record<NivelDiagnostico, string> = {
  info: 'Informação',
  aviso: 'Aviso',
  erro: 'Erro',
};

/** Codes of events of the agent (and of the server, which records its own). Capital letters and "_". */
export const CODIGOS_DE_EVENTO = [
  'COLETA_WMI_INDISPONIVEL',
  'COLETA_FALHOU',
  'INVENTARIO_RECUSADO',
  'SERVIDOR_INACESSIVEL',
  'CERTIFICADO_DESCONHECIDO',
  'CODIGO_DE_REGISTRO_EXPIRADO',
  'EXECUTOR_NAO_INICIOU',
  'SAUDE_SEM_LEITURA',
  'ATUALIZACAO_FALHOU',
  'MAQUINA_AGUARDA_APROVACAO',
] as const;
export type CodigoDeEvento = (typeof CODIGOS_DE_EVENTO)[number];

/** The ones the AGENT may send. The others are recorded by the server itself. */
export const CODIGOS_ENVIADOS_PELO_AGENTE = [
  'COLETA_WMI_INDISPONIVEL',
  'COLETA_FALHOU',
  'INVENTARIO_RECUSADO',
  'SERVIDOR_INACESSIVEL',
  'CERTIFICADO_DESCONHECIDO',
  'CODIGO_DE_REGISTRO_EXPIRADO',
  'EXECUTOR_NAO_INICIOU',
  'SAUDE_SEM_LEITURA',
  'ATUALIZACAO_FALHOU',
] as const satisfies readonly CodigoDeEvento[];

/** The steps of the installer (apps/agente/internal/falha): the code it shows is the step, and "-" and the number of Windows when there is one. */
export const CODIGOS_DE_INSTALACAO = [
  'apagar_antigo',
  'copiar',
  'criar_atualizador',
  'criar_executor',
  'criar_servico',
  'gerenciador',
  'gravar_endereco',
  'iniciar',
  'limita_servico',
  'nao_subiu',
  'parar',
  'pasta_dados',
  'pasta_programa',
  'pastas',
  'protege_dados',
  'protege_programa',
  'reinicio',
  'geral',
] as const;
export type CodigoDeInstalacao = (typeof CODIGOS_DE_INSTALACAO)[number];

export interface PassoDaReceita {
  /** What to do, in plain Portuguese. */
  fazer: string;
  /** What should appear when it worked. */
  esperado?: string;
}

export interface Receita {
  codigo: string;
  tipo: 'evento' | 'instalacao';
  nivel: NivelDiagnostico;
  titulo: string;
  causa: string;
  passos: PassoDaReceita[];
  /** What to collect and who to ask when the steps do not solve it. */
  seNaoResolver: string;
  /** Tried on a real or VM machine. */
  validada: boolean;
}

const ESCALAR =
  'Se continuar igual, anote o horário e o código, junte o arquivo cybertec-instalador.log (pasta %TEMP%) ou o agente.log (C:\\ProgramData\\Cybertec\\Agente) e passe para o David. Esses arquivos não têm senha nem chave.';

const evento = (
  codigo: CodigoDeEvento,
  nivel: NivelDiagnostico,
  titulo: string,
  causa: string,
  passos: PassoDaReceita[],
  validada = false,
  seNaoResolver = ESCALAR,
): Receita => ({ codigo, tipo: 'evento', nivel, titulo, causa, passos, seNaoResolver, validada });

const instalacao = (
  codigo: CodigoDeInstalacao,
  titulo: string,
  causa: string,
  passos: PassoDaReceita[],
  seNaoResolver = ESCALAR,
): Receita => ({
  codigo,
  tipo: 'instalacao',
  nivel: 'erro',
  titulo,
  causa,
  passos,
  seNaoResolver,
  validada: false,
});

const COMO_ADMIN: PassoDaReceita = {
  fazer:
    'Feche o instalador e rode de novo como administrador: clique com o botão direito no INSTALAR.bat e escolha "Executar como administrador".',
  esperado: 'O Windows pede confirmação (UAC) e o instalador segue.',
};
const ANTIVIRUS: PassoDaReceita = {
  fazer:
    'Se a máquina tem antivírus de terceiros (Avast, Kaspersky, ESET e outros), pause a proteção por alguns minutos ou adicione a pasta C:\\Program Files\\Cybertec e C:\\ProgramData\\Cybertec nas exceções. Depois rode o instalador de novo.',
};
const ESPACO: PassoDaReceita = {
  fazer:
    'Confira se o disco C: tem pelo menos 500 MB livres (Explorador de Arquivos, "Este Computador").',
  esperado: 'Espaço livre maior que 500 MB.',
};
const SERVICOS_DO_WINDOWS: PassoDaReceita[] = [
  {
    fazer:
      'Abra o PowerShell como administrador e rode: Get-Service RpcSs, Winmgmt, EventLog | Select-Object Name, Status',
    esperado: 'Os três aparecem como Running.',
  },
  {
    fazer:
      'Se algum estiver parado, rode Start-Service no nome dele. Se não iniciar, reinicie a máquina e tente de novo.',
  },
  COMO_ADMIN,
];

export const RECEITAS: Record<string, Receita> = Object.fromEntries(
  (
    [
      // ---------- Agent events ----------
      evento(
        'COLETA_WMI_INDISPONIVEL',
        'erro',
        'O Windows não responde ao serviço de gerenciamento (WMI)',
        'O serviço "Instrumentação de Gerenciamento do Windows" (Winmgmt) está parado, ou o repositório do WMI está corrompido. Sem ele o agente não consegue montar o inventário da máquina.',
        [
          {
            fazer: 'Abra o PowerShell como administrador e rode: Get-Service Winmgmt',
            esperado: 'Status Running. Se aparecer Stopped, rode Start-Service Winmgmt.',
          },
          {
            fazer: 'Rode: winmgmt /verifyrepository',
            esperado:
              'A resposta diz que o repositório é consistente ("WMI repository is consistent").',
          },
          {
            fazer:
              'Se vier "inconsistente", rode: winmgmt /salvagerepository. Se continuar ruim, rode winmgmt /resetrepository e reinicie a máquina. Atenção: o reset apaga configurações de WMI de programas de terceiros.',
          },
          {
            fazer: 'Reinicie o agente: Restart-Service CybertecAgente',
            esperado: 'Em alguns minutos o inventário da máquina aparece no sistema.',
          },
        ],
        true,
      ),
      evento(
        'COLETA_FALHOU',
        'erro',
        'O inventário não foi montado',
        'Uma das leituras da máquina falhou (por exemplo, uma API do Windows negou acesso ou não respondeu). O agente envia o que conseguiu, mas o inventário completo não saiu.',
        [
          {
            fazer:
              'Veja se a máquina está ligada há mais de 2 minutos e sem reinício pendente (Configurações, Windows Update).',
          },
          {
            fazer:
              'Reinicie o serviço do agente: Restart-Service CybertecAgente (PowerShell como administrador).',
          },
          {
            fazer: 'Espere 10 minutos e recarregue a aba Agente da máquina no sistema.',
            esperado: 'A data do último inventário atualiza.',
          },
        ],
      ),
      evento(
        'INVENTARIO_RECUSADO',
        'erro',
        'O servidor recusou o inventário',
        'O servidor respondeu que não aceita o inventário desta máquina. Causas comuns: a versão do agente é mais nova que a do servidor (esquecemos de atualizar o servidor primeiro), ou o servidor não reconhece o agente.',
        [
          {
            fazer:
              'No sistema, abra a máquina e confira a versão do agente e se o histórico mostra "Máquina aprovada".',
          },
          {
            fazer:
              'Confira com o David se o servidor (Render) está na versão mais nova antes do agente.',
          },
          {
            fazer:
              'Se a máquina foi clonada de outra, o servidor desliga o agente repetido: gere um código novo na aba Agente e reinstale.',
          },
        ],
      ),
      evento(
        'SERVIDOR_INACESSIVEL',
        'aviso',
        'O agente não alcança o servidor',
        'A rede do cliente impede a conexão: internet fora, DNS, proxy ou firewall bloqueando HTTPS (porta 443) para o servidor do sistema.',
        [
          {
            fazer: 'Na máquina, abra o endereço do sistema no navegador.',
            esperado:
              'A tela de login abre. Se não abrir, o problema é a internet ou o bloqueio da rede.',
          },
          {
            fazer: 'Rode no PowerShell: Test-NetConnection <endereço do sistema> -Port 443',
            esperado: 'TcpTestSucceeded : True',
          },
          {
            fazer:
              'Se falhar, peça ao responsável da rede do cliente para liberar saída HTTPS (porta 443) para o endereço do sistema e conferir o proxy.',
          },
        ],
      ),
      evento(
        'CERTIFICADO_DESCONHECIDO',
        'erro',
        'O Windows não confia no certificado do servidor',
        'O Windows recusa a conexão segura. A causa mais comum é a data e hora da máquina erradas; depois, antivírus ou proxy que inspeciona HTTPS, ou certificados raiz desatualizados.',
        [
          {
            fazer:
              'Confira data, hora e fuso horário da máquina e corrija, se estiverem errados (Configurações, Hora e idioma).',
            esperado: 'Data e hora corretas, sincronizadas.',
          },
          {
            fazer:
              'Abra o endereço do sistema no navegador da máquina e veja se aparece aviso de certificado.',
          },
          {
            fazer:
              'Instale as atualizações do Windows pendentes (atualizam os certificados raiz) e reinicie.',
          },
          {
            fazer:
              'Se a rede do cliente tem proxy ou firewall que inspeciona HTTPS, peça para liberar o endereço do sistema dessa inspeção.',
          },
        ],
      ),
      evento(
        'CODIGO_DE_REGISTRO_EXPIRADO',
        'erro',
        'O código de instalação venceu',
        'O código usado na instalação tem validade curta e já passou, ou já foi usado uma vez.',
        [
          {
            fazer:
              'No sistema, abra a máquina, aba Agente, e clique em "Gerar código de instalação".',
            esperado: 'Aparece um código novo com a validade.',
          },
          { fazer: 'Rode o instalador de novo, dentro da validade, com o código novo.' },
        ],
        false,
        'Se o código novo também falhar, confira o relógio da máquina (data errada vence o código) e passe para o David.',
      ),
      evento(
        'EXECUTOR_NAO_INICIOU',
        'aviso',
        'O componente de ações remotas não iniciou',
        'O serviço CybertecExecutor está parado ou não existe. O inventário continua, mas ações remotas e a leitura de saúde do disco não funcionam.',
        [
          {
            fazer: 'No PowerShell como administrador, rode: Get-Service CybertecExecutor',
            esperado:
              'O serviço existe. Se estiver parado, ele inicia sozinho quando o sistema pede uma ação.',
          },
          {
            fazer: 'Se aparecer "não encontrado", rode o INSTALAR.bat de novo como administrador.',
          },
        ],
      ),
      evento(
        'SAUDE_SEM_LEITURA',
        'aviso',
        'A leitura de saúde do disco e da bateria falhou',
        'O componente privilegiado não conseguiu ler disco, bateria ou eventos hoje. Não impede o resto do inventário.',
        [
          { fazer: 'Confira se o serviço CybertecExecutor existe (Get-Service CybertecExecutor).' },
          {
            fazer:
              'Espere o próximo dia: a leitura é diária. Se persistir por 3 dias, reinstale o agente.',
          },
        ],
      ),
      evento(
        'ATUALIZACAO_FALHOU',
        'erro',
        'A atualização do agente não foi aplicada',
        'A versão nova foi oferecida, mas a troca do programa falhou: pouco espaço em disco, antivírus segurando o arquivo ou a assinatura não confere.',
        [
          ESPACO,
          ANTIVIRUS,
          {
            fazer:
              'Espere a próxima consulta do agente (a cada 6 horas) e veja se a versão atualiza na aba Agente.',
          },
        ],
        false,
        'Se a versão continuar a antiga, reinstale pelo kit do David (INSTALAR.bat) e avise.',
      ),
      evento(
        'MAQUINA_AGUARDA_APROVACAO',
        'aviso',
        'A máquina espera aprovação da equipe',
        'O agente está instalado e fala com o sistema, mas a equipe ainda não aprovou o cadastro da máquina. Até a aprovação, o inventário não é aceito.',
        [
          {
            fazer:
              'No sistema, abra o cliente, aba Implantação, e procure a máquina em "Aguardando aprovação".',
          },
          {
            fazer: 'Confira o nome e a unidade e clique em aprovar.',
            esperado: 'O histórico mostra "Máquina aprovada" e o inventário aparece em minutos.',
          },
        ],
        true,
      ),
      // ---------- Steps of the installer ----------
      instalacao(
        'apagar_antigo',
        'Não consegui remover a instalação antiga',
        'Uma versão anterior do agente está em uso ou protegida e o instalador não conseguiu apagá-la.',
        [
          { fazer: 'Rode o REMOVER.bat como administrador.' },
          { fazer: 'Reinicie a máquina.' },
          { fazer: 'Rode o INSTALAR.bat de novo como administrador.' },
        ],
      ),
      instalacao(
        'copiar',
        'Não consegui copiar o programa',
        'O arquivo do agente não pôde ser gravado em C:\\Program Files\\Cybertec. Causas comuns: antivírus segurando o arquivo, disco cheio ou o programa antigo ainda em uso.',
        [ESPACO, ANTIVIRUS, COMO_ADMIN],
      ),
      instalacao(
        'criar_atualizador',
        'Não consegui criar o componente de atualização',
        'O gerenciador de serviços do Windows recusou criar o serviço de atualização do agente.',
        SERVICOS_DO_WINDOWS,
      ),
      instalacao(
        'criar_executor',
        'Não consegui criar o componente de ações remotas',
        'O gerenciador de serviços do Windows recusou criar o serviço que executa ações remotas.',
        SERVICOS_DO_WINDOWS,
      ),
      instalacao(
        'criar_servico',
        'Não consegui criar o serviço do agente',
        'O gerenciador de serviços do Windows recusou criar o serviço principal. O número depois do traço no código diz o motivo (veja abaixo, quando houver).',
        SERVICOS_DO_WINDOWS,
      ),
      instalacao(
        'gerenciador',
        'Não consegui falar com o gerenciador de serviços do Windows',
        'O instalador não conseguiu abrir o gerenciador de serviços. Em geral é falta de permissão de administrador, ou o serviço RPC/WMI da máquina está com problema.',
        SERVICOS_DO_WINDOWS,
      ),
      instalacao(
        'gravar_endereco',
        'Não consegui gravar o endereço do servidor',
        'O instalador não pôde gravar o arquivo de configuração na pasta de dados. Causas comuns: sem permissão de administrador, proteção contra ransomware bloqueando a pasta ou disco cheio.',
        [
          COMO_ADMIN,
          {
            fazer:
              'Se o Windows Defender tem "Acesso controlado a pastas" ligado, adicione o INSTALAR.bat e C:\\ProgramData\\Cybertec como permitidos (Segurança do Windows, Proteção contra vírus e ameaças, Proteção contra ransomware).',
          },
          ESPACO,
        ],
      ),
      instalacao(
        'iniciar',
        'Não consegui iniciar o serviço',
        'O serviço do agente foi criado, mas o Windows não o iniciou.',
        [
          {
            fazer: 'No PowerShell como administrador, rode: Start-Service CybertecAgente',
            esperado: 'Sem erro. Get-Service CybertecAgente mostra Running.',
          },
          {
            fazer:
              'Se der erro, abra o Visualizador de Eventos, Windows Logs, System, e procure o erro mais recente de "Service Control Manager".',
          },
          ANTIVIRUS,
        ],
      ),
      instalacao(
        'limita_servico',
        'Não consegui limitar o que o serviço pode fazer',
        'O instalador não conseguiu aplicar as restrições de segurança do serviço (o agente roda com permissões mínimas).',
        SERVICOS_DO_WINDOWS,
      ),
      instalacao(
        'nao_subiu',
        'O serviço atualizado não subiu',
        'Depois da atualização, o serviço do agente não voltou a rodar.',
        [
          {
            fazer: 'No PowerShell como administrador, rode: Start-Service CybertecAgente',
            esperado: 'Get-Service CybertecAgente mostra Running.',
          },
          { fazer: 'Abra C:\\ProgramData\\Cybertec\\Agente\\agente.log e veja as últimas linhas.' },
          ANTIVIRUS,
        ],
      ),
      instalacao(
        'parar',
        'Não consegui parar o serviço para atualizar',
        'O serviço antigo não parou no tempo esperado.',
        [
          { fazer: 'No PowerShell como administrador, rode: Stop-Service CybertecAgente -Force' },
          { fazer: 'Rode o instalador de novo como administrador.' },
        ],
      ),
      instalacao(
        'pasta_dados',
        'Não consegui criar a pasta de dados',
        'A pasta C:\\ProgramData\\Cybertec\\Agente não pôde ser criada. Falta permissão, a proteção contra ransomware bloqueou ou o disco está cheio.',
        [COMO_ADMIN, ESPACO, ANTIVIRUS],
      ),
      instalacao(
        'pasta_programa',
        'Não consegui criar a pasta do programa',
        'A pasta C:\\Program Files\\Cybertec não pôde ser criada.',
        [COMO_ADMIN, ESPACO, ANTIVIRUS],
      ),
      instalacao(
        'pastas',
        'Não consegui descobrir as pastas do programa',
        'O instalador não conseguiu perguntar ao Windows onde ficam as pastas do sistema (Program Files e ProgramData).',
        [
          COMO_ADMIN,
          {
            fazer:
              'Reinicie a máquina e tente de novo. Se persistir, a máquina pode ter o Windows com arquivos de sistema danificados: rode sfc /scannow.',
          },
        ],
      ),
      instalacao(
        'protege_dados',
        'Não consegui proteger a pasta de dados',
        'O instalador não conseguiu aplicar as permissões de segurança na pasta C:\\ProgramData\\Cybertec\\Agente.',
        [COMO_ADMIN, ANTIVIRUS],
      ),
      instalacao(
        'protege_programa',
        'Não consegui proteger a pasta do programa',
        'O instalador não conseguiu aplicar as permissões de segurança na pasta C:\\Program Files\\Cybertec.',
        [COMO_ADMIN, ANTIVIRUS],
      ),
      instalacao(
        'reinicio',
        'Não consegui configurar o reinício automático do serviço',
        'O instalador não conseguiu definir o que o Windows faz se o serviço parar sozinho.',
        SERVICOS_DO_WINDOWS,
      ),
      instalacao(
        'geral',
        'Falha geral na instalação',
        'A instalação parou por um motivo que não é um passo conhecido.',
        [
          {
            fazer:
              'Abra a pasta %TEMP% (digite na barra de endereços do Explorador de Arquivos) e abra cybertec-instalador.log.',
          },
          COMO_ADMIN,
        ],
      ),
    ] as Receita[]
  ).map((r) => [r.codigo, r]),
);

/** The recipe of a code (agent event or installer step); null when the code is unknown. */
export function receitaDoCodigo(codigo: string): Receita | null {
  return Object.hasOwn(RECEITAS, codigo) ? (RECEITAS[codigo] as Receita) : null;
}

/**
 * What the installer shows after a failure: the step ("gravar_endereco") and, when Windows gave a number, "-" and the number
 * ("gravar_endereco-5"). Capital letters and spaces around are ignored; anything else is not a code.
 */
export function interpretarCodigoDeInstalacao(
  texto: string,
): { passo: CodigoDeInstalacao; erro: number | null } | null {
  const m = /^([a-z_]{2,40})(?:-(\d{1,9}))?$/.exec(texto.trim().toLowerCase());
  if (!m) return null;
  const passo = m[1] as CodigoDeInstalacao;
  if (!CODIGOS_DE_INSTALACAO.includes(passo)) return null;
  return { passo, erro: m[2] === undefined ? null : Number(m[2]) };
}

const ERROS_DO_WINDOWS: Record<number, string> = {
  2: 'Arquivo não encontrado.',
  3: 'Caminho não encontrado.',
  5: 'Acesso negado: rode o instalador como administrador e confira se o antivírus não está bloqueando.',
  32: 'Arquivo em uso por outro programa (muitas vezes o antivírus ou o próprio agente antigo).',
  112: 'Não há espaço suficiente no disco.',
  1053: 'O serviço não respondeu a tempo ao pedido de iniciar.',
  1056: 'O serviço já está em execução.',
  1058: 'O serviço está desativado.',
  1060: 'O serviço não existe.',
  1069: 'O serviço não conseguiu entrar com a conta configurada.',
  1072: 'O serviço está marcado para exclusão: reinicie a máquina e tente de novo.',
  1073: 'O serviço já existe: rode o REMOVER.bat e tente de novo.',
};

/** What a number of Windows means, in plain Portuguese; null when it is not one of the common ones. */
export function descreverErroDoWindows(numero: number): string | null {
  return ERROS_DO_WINDOWS[numero] ?? null;
}

/** A batch of events of the agent: only a fixed code and the moment. No text, no path, no user. */
export const enviarEventosSchema = z
  .object({
    eventos: z
      .array(
        z
          .object({
            codigo: z.enum(CODIGOS_ENVIADOS_PELO_AGENTE),
            ocorridoEm: z.iso.datetime({ offset: true }),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();
export type EnviarEventos = z.infer<typeof enviarEventosSchema>;

// ---------- The screens ----------

export interface EventoDeDiagnostico {
  id: string;
  codigo: string;
  nivel: NivelDiagnostico;
  titulo: string;
  ocorridoEm: string;
  maquinaId: string;
  maquina: string | null;
  clienteId: string;
  cliente: string | null;
  /** The recipe is not repeated in every line: ask for it by the code. */
  temReceita: boolean;
}

export interface RespostaDoCodigoDeInstalacao {
  receita: Receita;
  /** The meaning of the number of Windows that came with the code, when it is a common one. */
  erroDoWindows: string | null;
}
