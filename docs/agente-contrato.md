# Contrato do agente de coleta (servidor ↔ agente)

> Estado: passo 1 da etapa 5 (2026-10-20). É o contrato que o agente em Go (passo 2 em diante) deve cumprir. A fonte da verdade, em código, é `packages/shared/src/agente.ts` (esquemas) e `apps/api/src/agente/rotas.ts` (rotas). Se este texto e o código divergirem, vale o código, e este texto é corrigido. Decisões e motivos: `docs/etapa-5.md`.

## Princípios

- O agente **só empurra dados**. Nenhuma resposta do servidor contém algo que o agente execute. Não há porta aberta na máquina.
- O servidor descobre a máquina **pelo token**. O agente não envia (e o servidor recusa) identificador de máquina, de cliente ou de agente.
- Todo corpo é validado por esquema **estrito**: chave que não está neste contrato é recusada (400).
- Só HTTPS, validando o certificado do servidor com as raízes do sistema.

## Credencial

| Cabeçalho            | Valor                                  | Quando                 |
| -------------------- | -------------------------------------- | ---------------------- |
| `Authorization`      | `Bearer cba_<43 caracteres base64url>` | batimento e inventário |
| `X-Agente-Impressao` | 64 caracteres hexadecimais minúsculos  | batimento e inventário |

- **Token:** recebido **uma única vez**, no registro. O servidor guarda só o SHA-256. O agente o guarda cifrado (D3).
- **Impressão digital:** hash que o agente calcula de identificadores estáveis da máquina (no Windows: `MachineGuid` combinado com o número de série da BIOS; **nunca** o valor puro). É guardada no registro. **Token com impressão diferente = cópia de disco**: o servidor recusa (401), **revoga o agente** e avisa a equipe.

## Rotas

### `POST /api/agente/registrar` (sem credencial)

Corpo: `{ "codigo": "ABCD-EFGH-JKMN-PQRS", "impressao": "<64 hex>", "versao": "0.1.0" }` (o código vale com ou sem hífens e em maiúscula ou minúscula).

| Resposta                                                                             | Significado                                                                                     | O agente                                                     |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `201 { token, intervaloBatimentoSegundos: 300, intervaloInventarioSegundos: 86400 }` | Registrado.                                                                                     | Guarda o token cifrado; segue os intervalos.                 |
| `400 { mensagem }`                                                                   | Código inválido, vencido, usado ou revogado (a mesma resposta para todos), ou corpo malformado. | Mostra a mensagem ao técnico; **não tenta de novo sozinho**. |
| `429`                                                                                | 5 códigos errados deste endereço em 15 minutos.                                                 | Para; só o técnico tenta de novo, depois de 15 minutos.      |

### `POST /api/agente/implantar` (sem credencial; passo 7, 2026-10-26)

Cadastra a máquina **sozinha**, a partir de um código **de implantação** do cliente (`IMPL-XXXX-XXXX-XXXX-XXXX`, gerado pela equipe na tela do cliente; secreto, guardado só como hash, com validade e limite de máquinas). O código escolhe o cliente e a unidade: o corpo **não** tem como dizer a que cliente a máquina pertence (corpo estrito: `clienteId`, `unidadeId` ou `maquinaId` dão 400).

Corpo: `{ "codigo": "IMPL-ABCD-EFGH-JKMN-PQRS", "nome": "PC-RECEPCAO", "impressao": "<64 hex>", "versao": "0.8.0" }`. O nome do computador perde caracteres de controle e é cortado em 120 letras (vazio vira "Computador sem nome"). O código vale com ou sem o prefixo, hífens e espaços, em maiúscula ou minúscula.

| Resposta                                                                                          | Significado                                                                                          | O agente                                                                          |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `201 { token, intervaloBatimentoSegundos, intervaloInventarioSegundos, pendente: true }`          | Máquina criada **aguardando aprovação** (ou a máquina deste mesmo computador, reaproveitada).        | Guarda o token; diz ao técnico que a equipe vai aprovar.                          |
| `400 { mensagem }`                                                                                | Código errado, vencido, revogado (a mesma resposta para todos) ou corpo malformado.                  | Mostra a mensagem; **não tenta de novo sozinho**.                                 |
| `409 { mensagem }`                                                                                | O código já cadastrou todas as máquinas que podia (limite atingido).                                 | Diz para pedir um código novo à equipe; não tenta de novo.                        |
| `429`                                                                                             | 5 códigos errados deste endereço em 15 minutos (o mesmo limite do registro).                         | Para; só o técnico tenta de novo, depois de 15 minutos.                           |

Mesmo computador (mesma impressão digital) instalado de novo no mesmo cliente **reaproveita a máquina**: não duplica e não gasta o limite; o agente antigo é revogado e o novo token vale. Enquanto pendente, a máquina recebe batimento e inventário normalmente, mas **só a equipe a enxerga** (o cliente não a vê no portal, por nenhum caminho: a política de leitura do banco a exclui).

### `POST /api/agente/batimento` (com credencial)

Corpo: `{ "versao": "0.1.0" }`. Resposta `200 { "ok": true }`. A cada 5 minutos. Não entra na fila offline (um batimento velho não vale nada).

### `POST /api/agente/inventario` (com credencial)

Corpo: `{ "chaveEnvio": "<uuid>", "coletadoEm": "<data e hora ISO com fuso>", "dados": { ... } }`.

- `chaveEnvio`: **uma por tentativa de coleta**, gerada pelo agente e **repetida em qualquer reenvio** do mesmo inventário (o servidor não duplica).
- `coletadoEm`: não pode estar mais de 5 minutos no futuro nem mais de 8 dias no passado (a fila offline vive 7 dias).
- Tamanho máximo do corpo: 512 KB (413 ou 400 acima disso).
- Resposta `200 { "gravado": true }` ou `{ "gravado": false }` (o servidor já tinha esta chave de envio, ou o conteúdo estável é igual ao último guardado: nada novo). Os dois significam "entregue": o agente tira o item da fila.
- A cada 24 horas, ao iniciar o serviço e quando mudam o usuário atual, o IP ou o ID do AnyDesk.

### `POST /api/agente/eventos` (com credencial; agente 0.23.0, 2026-11-15)

Os problemas que o agente reporta para o diagnóstico (`docs/superpowers/specs/2026-11-15-diagnostico-e-logs-design.md`). Corpo `{ "eventos": [ { "codigo", "ocorridoEm" } ] }`, de 1 a 100 itens, estrito: **só o código fixo e o instante** (nunca texto, caminho, nome de usuário ou serviço). Os códigos que o agente pode mandar são `CODIGOS_ENVIADOS_PELO_AGENTE` (`packages/shared/src/diagnostico.ts`, `internal/eventos` no agente, travado por teste em `internal/regras/eventos_test.go`); código fora da lista = 400 para o lote inteiro. Resposta `{ "gravados": n, "recusados": m }`. O banco confere cada evento (código no formato, data não mais de 5 minutos no futuro nem mais de 30 dias no passado, no máximo 500 por máquina por hora) e reenviar o mesmo lote não duplica. Os eventos nascem do próprio log do agente (o diário): uma tabela leva o evento do diário ao código, sem mudar o resto do agente. Ficam num arquivo da pasta de dados (`eventos.json`, até 500, um registro por código por hora) e saem depois de um batimento que funcionou; 400 descarta o lote, outra falha mantém para o ciclo seguinte. Sem credencial, 401.

### O aviso de atualização no batimento (2026-11-06)

A resposta `200` do batimento é `{ "ok": true }` ou, quando existe uma versão estável diferente da que o agente informou no corpo, `{ "ok": true, "atualizacao": { "versao": "X.Y.Z" } }`. É só um aviso para o agente perguntar **agora** pela oferta assinada (`GET /api/agente/atualizacao`), uma vez por versão anunciada; o agente só aceita um número `N.N.N` e nunca usa o aviso como oferta. O servidor continua sem comparar versões e o agente continua conferindo assinatura e SHA-256. A consulta de segurança do agente é de 1 hora.

### Respostas comuns de batimento e inventário

| Código                                       | Significado                                                                                                    | O agente                                                                                                            |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `401 { mensagem: "Agente não autorizado." }` | Token desconhecido, revogado, máquina desativada, ou cópia de disco. **A mesma resposta para todos os casos.** | **Para de enviar e fica em espera.** Não tenta se registrar sozinho: só um código novo, dado pelo técnico, reativa. |
| `400`                                        | Corpo fora do contrato.                                                                                        | **Não reenvia o mesmo corpo** (é defeito do agente); registra o código do problema.                                 |
| `413`                                        | Corpo grande demais.                                                                                           | Idem.                                                                                                               |
| `429`                                        | Limite por endereço (120 por minuto por padrão).                                                               | Espera (recuo exponencial com atraso aleatório) e tenta de novo.                                                    |
| `5xx` ou sem rede                            | Falha do lado do servidor ou da rede.                                                                          | Inventário: guarda na fila cifrada e reenvia com a **mesma** `chaveEnvio`. Batimento: descarta e segue.             |

## Como o agente em Go cumpre o contrato (passo 2)

- **Impressão digital:** SHA-256 de `MachineGuid`, UUID e número de série do SMBIOS (texto fixo `cybertec-agente-impressao-v1`), em minúsculas, recalculada a **cada** batimento; vai no cabeçalho, nunca no corpo.
- **Token:** o registro só aceita um `token` no formato `cba_` + 43 caracteres; qualquer outra coisa é uma resposta fora do contrato e nada é gravado.
- **Registro:** uma requisição por tentativa, sem repetição (o código é de uso único). Resposta 400 e 429 não geram nova tentativa; só uma pessoa tenta de novo.
- **Batimento:** corpo `{"versao": "..."}`, a cada `intervaloBatimentoSegundos` (limitado entre 60 e 3600 s; 300 por padrão) com ±10% de variação; 401 para tudo (marca de parada gravada em disco); 429, 5xx, redirecionamento e falha de rede usam recuo exponencial (30 s, 60 s, 120 s, 240 s, até o intervalo); 400 e 413 mantêm o ritmo normal e vão para o log (defeito do agente, não da rede).
- **Rede:** só HTTPS para o servidor configurado, certificado verificado, sem proxy, sem seguir redirecionamento (ver "Regra de rede do agente" em `docs/etapa-5.md`).

## O inventário (`dados`)

Todos os grupos são obrigatórios; todos os objetos são estritos. Texto vazio vira `null`. Tamanhos máximos entre parênteses.

```json
{
  "agente": { "versao": "0.1.0", "segundosAtivo": 120 },
  "maquina": {
    "nome": "PC-FINANCEIRO",
    "fabricante": "Dell Inc.",
    "modelo": "OptiPlex 7090",
    "numeroSerie": "ABC123",
    "tipoEquipamento": "desktop"
  },
  "sistema": {
    "nome": "Windows 11 Pro",
    "versao": "23H2",
    "build": "22631.4317",
    "arquitetura": "x64",
    "instaladoEm": "2024-03-05",
    "antivirus": { "estado": "protegido", "produtos": ["Microsoft Defender"] }
  },
  "hardware": {
    "processador": { "modelo": "Intel Core i5-11500", "nucleos": 6 },
    "threads": 12,
    "frequenciaMhz": 2712,
    "memoriaTotalBytes": 17179869184,
    "memoriaModulos": [
      { "capacidadeBytes": 8589934592, "tipo": "DDR4", "velocidadeMhz": 3200, "fabricante": "Samsung", "partNumber": "M471A1K43" }
    ],
    "gpus": [{ "modelo": "NVIDIA GeForce RTX 3050", "memoriaBytes": 6442450944, "driver": "32.0.16.2101" }],
    "placaMae": { "fabricante": "Dell Inc.", "modelo": "0K3CM7" },
    "bios": { "fabricante": "Dell Inc.", "versao": "1.12.0", "data": "07/20/2021" },
    "monitores": [
      { "fabricante": "SAM", "modelo": "S24F350", "polegadas": 24.0, "larguraPx": 1920, "alturaPx": 1080, "hz": 60, "principal": true }
    ],
    "discos": [
      {
        "nome": "C:",
        "tipo": "ssd",
        "tamanhoBytes": 512110190592,
        "livreBytes": 200000000000,
        "numeroSerie": "XYZ"
      }
    ]
  },
  "rede": { "macPrincipal": "AA:BB:CC:DD:EE:01", "ipv4": ["192.168.1.25"], "conexao": "cabo" },
  "software": [{ "nome": "Google Chrome", "versao": "130.0.0.0", "editor": "Google LLC" }],
  "servicos": [{ "nome": "Spooler", "estado": "rodando" }],
  "anydesk": { "id": "123456789" }
}
```

| Campo                                 | Regra                                                                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `maquina.nome`                        | 1 a 255 caracteres                                                                       |
| `fabricante`, `modelo`, `numeroSerie` | até 120, ou `null`                                                                       |
| `sistema.nome`                        | 1 a 120; `versao`, `build` até 60; `arquitetura` até 30                                  |
| `hardware.processador`                | `modelo` até 160 ou `null`; `nucleos` 1 a 1024 ou `null`                                 |
| `hardware.discos`                     | até 64; `tipo` é `ssd`, `hdd` ou `outro`; `nome` 1 a 64; `numeroSerie` até 120 ou `null` |
| `hardware.threads`, `frequenciaMhz`          | **Opcionais** (agentes anteriores à 0.9.0 não os enviam). `threads` 1 a 4096, `frequenciaMhz` 1 a 20000. **Irmãos de `processador` de propósito**: o banco põe o objeto `processador` inteiro no resumo de "troca de hardware"; uma chave nova dentro dele geraria uma troca falsa em toda máquina. |
| `hardware.memoriaModulos`                    | **Opcional.** Até 32 pentes: `capacidadeBytes`, `tipo` (DDR4...), `velocidadeMhz` (a configurada, senão a nominal), `fabricante`, `partNumber`. Vêm da tabela SMBIOS tipo 17; **o número de série do pente nunca é lido**. Slot vazio não entra. |
| `hardware.gpus`                              | **Opcional.** Até 8: `modelo` (como o driver nomeia), `memoriaBytes` (dedicada, quando o driver informa) e `driver`. Vêm do registro (classe "Display adapters"). O adaptador de sessão remota fica de fora. |
| `hardware.placaMae`, `hardware.bios`         | **Opcionais.** Fabricante e modelo da placa-mãe; fabricante, versão e data da BIOS, como o firmware escreve. |
| `maquina.tipoEquipamento`                    | **Opcional (agente 0.15.0).** `desktop`, `notebook` ou `outro`, a partir do tipo de chassi que o firmware informa (SMBIOS tipo 3). |
| `hardware.monitores`                         | **Opcional (agente 0.15.0).** Até 8 monitores **ativos**: `fabricante` (3 letras do EDID), `modelo` (nome do monitor), `polegadas` (diagonal calculada do tamanho físico, 1 casa decimal; `null` se o monitor não informa), `larguraPx`, `alturaPx`, `hz` e `principal`. Vêm do registro (EDID) e da configuração de vídeo; **nunca** o número de série do monitor. **Fora** do resumo de "hardware mudou". |
| `rede.conexao`                               | **Opcional (agente 0.15.0).** `wifi`, `cabo` ou `outro`: o tipo do adaptador da **interface principal**, nunca o nome de uma rede Wi-Fi. |
| *(navegador padrão)*                        | **Não é coletado.** O navegador padrão é uma escolha de cada usuário e fica no registro dele (`UserChoice`), que só o próprio usuário, o SYSTEM e os administradores leem; a conta restrita do serviço não lê, e o agente não sabe qual usuário está logado. O sistema mostra os **navegadores instalados**, reconhecidos pelo nome na lista de programas, sem nunca dizer qual é o principal (decisão de 2026-10-30, plano da parte 1, tarefa 6). |
| `sistema.instaladoEm`                        | **Opcional.** Dia da instalação do Windows (`AAAA-MM-DD`). |
| `sistema.antivirus`                          | **Opcional.** `estado` (`protegido`, `atencao`, `nao_monitorado`, `desconhecido`: o que o Centro de Segurança do Windows informa, sem WMI) e `produtos` (até 8 nomes **reconhecidos pelo nome** entre os programas instalados, mais "Microsoft Defender" quando o serviço WinDefend roda). |
| `rede.macPrincipal`                   | `AA:BB:CC:DD:EE:FF` (maiúsculas) ou `null`; **só a interface principal**                 |
| `rede.ipv4`                           | até 8 endereços IPv4; **o da interface principal primeiro** (vira `ip_interno`)          |
| `software`                            | até 3000; `nome` 1 a 255; `versao` até 100; `editor` até 200                             |
| `servicos`                            | até 1500; `nome` 1 a 256; `estado` é `rodando` ou `parado`                               |
| `anydesk.id`                          | **8 a 12 dígitos** ou `null`. Qualquer outro valor é recusado.                           |
| `saude`                               | **Opcional (agente 0.19.0, 2026-11-05).** Estrito, e cada parte é opcional: `discos[]` (até 32: `nome`, `falhaPrevista`, `temperaturaC` -40 a 150, `horasLigado`, `desgastePercent` 0 a 255, tudo anulável), `bateria` (`capacidadeProjetoMWh`, `capacidadeAtualMWh`, `ciclos`) ou `null`, `falhas30d` (quatro contagens: `telasAzuis`, `desligamentosInesperados`, `errosDisco`, `travamentos`), `windows` (`ultimaAtualizacao` AAAA-MM-DD, `reinicioPendente`, `ativado`, `firewallLigado`, `bitlocker` = `ligado`, `desligado` ou `suspenso`), `win11` (`tpm2`, `secureBoot`, `uefi`), `uso` (`diasLigado`, `memoriaUsoPercent` 0 a 100, `inicializacao[]` até 200 **nomes**, nunca linha de comando). Só números e sinais: nunca texto de log. Metade vem do coletor e metade do executor (uma vez por dia, código local `ler_saude`). O que muda sozinho (dias ligado, memória em uso, temperatura e horas do disco) não conta para a versão do inventário. **`backup` (agente 0.22.0, 2026-11-14, opcional):** `ultimoSucessoEm` (instante com fuso, ou `null`) e `ultimoFalhou` (sim/não/`null`), lidos pelo executor do log do Backup do Windows (provedor `Microsoft-Windows-Backup`: evento 4 = sucesso, 5 e 14 = falha); o grupo com os dois vazios quer dizer que o log existe e não tem nenhum backup; sem o grupo = não leu (agente antigo ou log ilegível). Nunca texto de evento, caminho ou nome de arquivo. O Histórico de Arquivos e o backup do OneDrive do Windows 11 não são lidos. |

**Nunca enviar** (e o servidor recusa por chave desconhecida): conteúdo ou nome de arquivo, histórico/cookies/senhas de navegador, e-mail, lista de usuários, processos, variáveis de ambiente, redes Wi-Fi, conexões abertas, documentos recentes, qualquer senha, chave ou token (inclusive do AnyDesk), caminho de executável ou linha de comando de serviço.

## Quando o agente envia (passo 3, 2026-10-23)

- **Depois de um batimento que funcionou**, nunca no lugar dele (o batimento nunca leva inventário).
- Coleta completa **ao iniciar o serviço, a cada 24 horas e quando a verificação barata (a cada batimento) vê mudança** no usuário atual, no IP ou no ID do AnyDesk.
- **Só envia se mudou**: o agente guarda o hash da parte estável do último inventário que o servidor aceitou; espaço livre, tempo ativo e a ordem das listas **não contam**. Um inventário igual ao último não é enviado, nem depois de reiniciar o serviço.
- Falha de rede, 429 ou 5xx: o **mesmo** inventário volta no ciclo seguinte com a **mesma** `chaveEnvio`. 400 e 413: não reenvia. **401: para de vez** (e não coleta mais nada). Sem fila offline até o passo 4.
- A data da última atualização do sistema **saiu do contrato** (decisão do David, 2026-10-23).

## O que o servidor faz com o inventário

1. Guarda em `inventario_snapshot` (histórico, só inserção), **se** a parte estável mudou (a comparação ignora `agente.segundosAtivo` e `livreBytes`, e a ordem das listas).
2. Atualiza a máquina: `usuario_atual`, `sistema_operacional` (`nome versão (build X)`), `ip_interno`, `anydesk_id` (o valor coletado vence o digitado, e o digitado fica no histórico) e `serial` (**só se estiver vazio** e se nenhuma outra máquina do cliente tiver o mesmo). Valor vazio nunca apaga o que existe. Marca os campos em `campos_coletados` (a ficha mostra a origem).
3. Escreve os eventos `troca_usuario`, `troca_ip`, `troca_sistema`, `troca_anydesk` (já existentes) e `troca_hardware` (fabricante, modelo, série, processador, memória ou discos mudaram), sem autor.
4. Atualiza o último contato da máquina.

## Quem vê o quê

- **Equipe** (permissão `ver_maquinas`, carteira do cliente): situação, versão, último contato e inventário na aba "Agente" da ficha. Ler o inventário é leitura sensível e fica na auditoria (só a máquina, nunca o conteúdo). O ID do AnyDesk só aparece por "Mostrar ID", também auditado.
- **Cliente:** apenas "Online", "Offline" ou "Não informado" no portal. Nada do inventário, da versão ou do MAC.

## Atualização automática (passo 6, 2026-10-24)

Três rotas novas, todas com a credencial do agente. O desenho completo está em `docs/etapa-5.md`, "Passo 6".

### `GET /api/agente/atualizacao?plataforma=windows-amd64`
- **200** `{ "manifesto": "<texto assinado, byte a byte>", "assinatura": "<Ed25519 em base64>" }` quando o administrador escolheu uma versão estável. **204** quando a distribuição está pausada ou nunca foi definida. **401** como nas outras rotas.
- O texto assinado é `{"emitidoEm":...,"plataforma":...,"sha256":...,"tamanho":...,"versao":...}` (chaves em ordem alfabética, sem espaços). A assinatura é feita sobre `"cybertec-agente-manifesto-v1\n"` mais esse texto. **O servidor não compara versões**: quem decide é o agente (e, de novo, o atualizador).

### `GET /api/agente/atualizacao/arquivo?plataforma=windows-amd64&versao=X.Y.Z`
- **200** com o arquivo (`application/octet-stream`) **só** da versão estável; **404** para qualquer outra (inclusive uma só publicada, ou com a distribuição pausada); **401**; **400** para plataforma ou versão fora do formato.

### `POST /api/agente/atualizacao/resultado`
- Corpo estrito: `versaoOrigem`, `versaoAlvo` (X.Y.Z), `resultado` (`aplicada`, `recusada` ou `revertida`) e `motivo` (lista fechada de códigos: `ok`, `manifesto_invalido`, `assinatura_invalida`, `plataforma_diferente`, `versao_nao_maior`, `tamanho_diferente`, `hash_diferente`, `download_falhou`, `preparo_falhou`, `troca_falhou`, `nao_subiu_a_tempo`, `sem_chave_configurada`, `atualizador_indisponivel`). Qualquer outra chave ou valor: 400. **200** `{ "ok": true }`. No máximo 20 relatos por agente por dia (os de mais são aceitos e descartados).

## Ações remotas (passo 8, 2026-10-26)

O agente **continua sem abrir porta**: ele pergunta, o servidor segura a resposta. O servidor **nunca manda um comando**: só o **código** de uma ação de uma lista fixa (e, no reinício, o prazo do aviso). O agente recusa qualquer outra coisa antes de executar.

### `GET /api/agente/acoes?espera=20` (com credencial)

Espera por trabalho até `espera` segundos (0 a 25; o servidor responde na hora quando há ação). Resposta `200`:

```json
{ "ativas": true, "acoes": [{ "id": "<uuid>", "acao": "reiniciar", "prazoSegundos": 300 }] }
```

- No máximo **uma** ação por resposta, entregue **uma vez só** (marcada como entregue no banco). Mais de uma, ou uma ação fora do catálogo, o agente trata como resposta fora do contrato e não executa.
- `ativas: false`: o cliente está com o recurso desligado; o servidor responde **na hora** e o agente espera 2 minutos para perguntar de novo (não segura conexão; é o atraso máximo entre ligar o recurso no sistema e a máquina passar a receber).
- `401`: mesma resposta de sempre para agente desconhecido, revogado, máquina desativada ou cópia de disco. O ciclo de ações para (o batimento é quem põe o agente em espera).

Para `renomear_computador`, a ação acrescenta somente `nomeNovo` (1 a 15 ASCII letters, digits or hyphens; never only digits or an edge hyphen) e `reiniciarDepois`. Quando `reiniciarDepois` é verdadeiro, `prazoSegundos` é 60 a 1800 (300 se não informado); quando é falso, o prazo é nulo. Nenhum texto de comando ou credencial de domínio atravessa o contrato.

### `POST /api/agente/acoes/:id/resultado` (com credencial)

Corpo estrito: `{ "resultado": "concluida" | "falhou" | "recusada", "codigo": "ok", "numeros": { "arquivos": 12 } }`. O `codigo` é uma palavra curta (`^[a-z_]{1,30}$`), **nunca** caminho nem mensagem do sistema; `numeros` só tem inteiros. Única exceção (2026-11-06): `windows_update_buscar` pode mandar `detalhes`, uma lista de até 30 textos de 1 a 200 caracteres sem caractere de controle (os títulos das atualizações). `200` quando fecha (ou quando já estava fechada); `404` se a ação não é desta máquina ou nunca foi entregue; `400` fora do contrato.

### O catálogo (os mesmos códigos em `packages/shared/src/acoes-remotas.ts` e `internal/acoes`)

| Código | O que faz | Confirmação na tela do técnico |
| --- | --- | --- |
| `impressora_reiniciar` | Para e liga o serviço Spooler. A fila continua. | Sim (explica o efeito) |
| `impressora_limpar_fila` | Para o Spooler, apaga os arquivos de `spool\PRINTERS` (só arquivos, um a um) e liga de novo. | Sim |
| `rede_limpar_dns` | `DnsFlushResolverCache`. | Sim |
| `rede_renovar_ip` | `IpRenewAddress` em cada adaptador, **sem soltar** o endereço atual. | Sim |
| `limpar_temporarios` | Só `Windows\Temp` e `AppData\Local\Temp` de cada perfil; só arquivos com **mais de 24 h**; não segue link nem junction; não abre arquivo. | Sim |
| `reiniciar` | `InitiateSystemShutdownEx` com aviso na tela (1 a 30 min, padrão 5) e mensagem fixa; ou **agora, sem aviso** (`prazoSegundos: 0`, marca `agora`, resultado `reiniciando`). | Sim, com o prazo (ou "Agora, sem aviso") |
| `renomear_computador` | Troca o nome local do Windows por `SetComputerNameEx`; só vale depois de reiniciar. Computador em domínio é recusado. | Sim; nome estrito, reinício e atualização do cadastro são opt-in |
| `correcao_rapida` | Temporários (mais de 24 h), DNS, lixeira de todos os perfis dos discos fixos e cache de download do Windows Update. Números: `arquivos`, `bytes`. | Sim; vale em lote |
| `correcao_profunda` | A rápida, mais `dism /Online /Cleanup-Image /RestoreHealth`, `sfc /scannow` e `chkdsk <C:> /scan` (só leitura). Números: os códigos de saída `dism`, `sfc`, `chkdsk`; `com_avisos` se algum não é 0. Até 1 hora. | Sim; vale em lote |
| `rede_redefinir` | `netsh winsock reset` e `netsh int ip reset`; pede reinício. | Sim, com aviso; nunca em lote |
| `windows_update_buscar` | Pergunta ao Windows Update o que está pendente (só busca; nunca baixa nem instala). Números: `pendentes`, `criticas`, `importantes`, `drivers`, `baixadas`, `reinicioPendente`; `detalhes`: até 30 títulos (1 a 200 caracteres, sem controle). Códigos: `em_dia`, `com_pendentes`, `busca` (falha, com `hresult`). Espera de até 10 min. | Sim; vale em lote |
| `servico_parar`, `servico_iniciar`, `servico_reiniciar` | Pelo gerenciador de serviços, com `alvo` = nome do serviço da lista da máquina. Lista de protegidos fixa; `wuauserv` só reinicia. Códigos: `ok`, `ja_estava`, `servico_nao_existe`, `tem_dependentes`, `protegido`. | Sim; nunca em lote |
| `programa_desinstalar` | `alvo` = nome do programa da lista da máquina. MSI: `msiexec /x {código} /qn /norestart`; outro: só a desinstalação silenciosa que o próprio programa declara, em Program Files (nunca ProgramData: usuário comum escreve lá), .exe simples. Nunca o agente, o AnyDesk, a proteção do próprio Windows (Defender, Segurança do Windows) nem uma proteção corporativa (CrowdStrike, SentinelOne, Cortex XDR); antivírus de terceiros (Avast, Kaspersky, Norton...) **podem** (2026-11-06). Códigos: `desinstalado`, `reinicio_pendente`, `nao_encontrado`, `ambiguo`, `sem_silenciosa`, `desinstalacao_sem_resposta`, `protegido`. | Sim, digitando a frase "sim quero desinstalar"; nunca em lote |
| `medir_temperatura` | Lê `MSAcpi_ThermalZoneTemperature` pelo WMI (só aqui). `temperaturaC` ou `sem_informacao`. | Não pede confirmação; vale em lote |

### Como o agente executa (três serviços)

O agente roda numa conta sem poder. Para cada ação ele **inicia o serviço `CybertecExecutor`** (parado, LocalSystem, só o SID do agente pode iniciá-lo), passando **três palavras** como argumentos de início: `id`, `código`, `prazo` (a palavra `agora` no lugar do número quer dizer reiniciar na hora, só para `reiniciar` e `renomear_computador` com reinício) (e, para as quatro ações com alvo, uma quarta: o `alvo`, só como chave de procura); `renomear_computador` acrescenta exatamente `nomeNovo` e `0|1` para reiniciar. O executor valida de novo (catálogo e formato), faz a ação, grava o resultado em `<dados>\acoes\<id>.json` e termina. O agente lê e apaga o arquivo e relata ao servidor. `dominio` significa que o executor não chamou a troca nem agendou reinício; `renomeado_sem_reinicio` significa que a troca funcionou, mas o agendamento não.

### Travas

- **Servidor:** desligado por cliente (nasce desligado; só a função do banco liga, com auditoria); permissão `executar_acoes_remotas` (técnico só por concessão individual; gestor e admin têm); máquina online (contato nos últimos 15 min), ativa e aprovada; **uma ação por vez** por máquina; no máximo **20 por hora** por máquina; a ação **vence em 10 minutos** se o agente não pegar; tudo no histórico da máquina (somente inserção) e na auditoria.
- **Agente:** desligado por padrão na máquina (`config.json` `acoesRemotas`; `agente acoes-remotas ligar|desligar`, administrador); no máximo **10 ações por hora** mesmo que o servidor peça mais (recusa com `limite_local`); só o catálogo.

## Quem sou eu e o atalho do desktop (passo 9, 2026-10-26)

### `GET /api/agente/eu` (com credencial)

Resposta `200 { "maquinaId": "<uuid>" }`: o código da **própria** máquina do agente (nada mais, e nunca o de outra). `401` como sempre (agente desconhecido, revogado, máquina desativada ou cópia de disco). O agente pergunta **uma vez**, depois de um batimento bom, e guarda em `estado.json` (`maquinaId`); se a resposta não for um UUID, não guarda e tenta no batimento seguinte.

### O atalho

`agente atalho criar [--portal https://endereço]` (administrador) grava `Abrir chamado Cybertec.url` na **área de trabalho pública** (`FOLDERID_PublicDesktop`), com o texto `[InternetShortcut]` e `URL=<portal>/meus-chamados/novo?maquina=<uuid>`. O instalador faz isso no fim de um registro bom (espera até 1 minuto 30 s pelo código da máquina); uma falha do atalho **nunca** falha a instalação (diz como fazer depois). `agente atalho remover` e `agente remover` tiram o arquivo. O portal é o endereço do servidor, ou o `portal` do `config.json`; só `https` (e `http` para `localhost`), sem usuário, caminho nem parâmetros.

## Quem usa este computador (passo 9, partes 2 e 3, 2026-10-27)

O instalador pergunta "Quem usa este computador?" (nome completo e setor, até 5, só Enter para pular). É texto digitado por uma pessoa: nada é coletado da máquina.

### `POST /api/agente/link-pc` (com credencial)

Corpo `{}` (a máquina vem da credencial, nada do que o agente manda a escolhe). Resposta `200 { "url": "https://<servidor>/pc#token=<segredo>", "expiraEm": "<ISO>" }`: o link que abre o **portal deste computador** (`docs/acesso-pelo-pc.md`). Vale **12 minutos**. O serviço o pede a cada 4 minutos e grava dentro do arquivo do atalho "Abrir chamado Cybertec" da área de trabalho pública; **o agente não abre porta, não inicia programa e não guarda o link em outro lugar**. Respostas: `401` (agente desconhecido, revogado, cópia de disco ou máquina desativada), `409` (a máquina ainda aguarda a aprovação da equipe) e `429` (mais de 30 links na última hora). **O agente só aceita** `https`, o host do servidor (ou o do portal configurado), o caminho `/pc` e, no fragmento, só `token=<segredo>`: qualquer outra resposta é descartada.

### `POST /api/agente/pessoas` (com credencial)

Corpo `{ "pessoas": [ { "nome": "Maria da Silva", "setor": "Financeiro", "email": "maria@empresa.com.br" } ] }`. `setor` e `email` são opcionais; a lista pode ser vazia. `email` (acrescentado em 2026-10-27, **aprovado pelo David**, agente 0.13.0) é digitado por quem instala, vai em minúsculas e só serve para **pré-preencher** o botão "Criar acesso ao portal" da ficha da máquina: o instalador **não cria conta nem envia nada** a esse endereço. **O servidor precisa estar atualizado (migração `0037`) antes de um agente 0.13.0 enviar a lista**, porque um servidor anterior recusa o campo novo com `400`. Limites (os mesmos no servidor e no agente): no máximo **5** pessoas, nome de **2 a 80** letras, setor de até **60**, e-mail de até **120** letras no formato simples de endereço (texto, uma arroba, texto, ponto, texto) (sem espaço, sem `|`); caracteres de controle são tirados e os espaços das pontas também. Campo a mais ou formato errado: `400`.

- `200 { "total": n }`: guardou. Mandar de novo **troca** a lista que o instalador mandou antes, mas **nunca apaga** o que a equipe escreveu nem o que já foi ligado a uma conta.
- `409`: a máquina **já foi aprovada**. O instalador só informa enquanto ela aguarda a aprovação; depois disso, só a equipe, na ficha. É resposta **final** para aquela lista.
- `422`: a lista não é válida (resposta final).
- `401`: agente desconhecido, revogado ou cópia (como em toda rota do agente).

### Como a lista chega ao servidor

O programa instalado como administrador não consegue usar o token do serviço (DPAPI). Por isso:

1. `agente pessoas informar --pessoa "Nome|Setor|e-mail" [--pessoa ...]` (administrador; setor e e-mail opcionais) grava `pessoas.json` na pasta de dados do agente. Sem nenhuma `--pessoa`, grava uma lista vazia. Valida os mesmos limites antes de gravar.
2. O **serviço**, no próximo batimento que deu certo, lê o arquivo e envia **uma vez**. A impressão (hash curto) da lista enviada fica em `estado.json` (`pessoasEnviadas`); a mesma lista nunca é enviada duas vezes, nem depois de reiniciar. Uma lista nova (o arquivo mudou) vai de novo.
3. Falha de rede: tenta no batimento seguinte. `409` ou `422`: marca como enviada e para (a lista não seria aceita de novo). Arquivo ilegível ou fora dos limites: não envia nada e registra `pessoas_arquivo_invalido` no diário.
4. O diário e o estado **nunca** levam um nome: só a quantidade e a impressão.

## Arquivo msinfo32 (2026-10-30, agente 0.16.0)

Ação `gerar_nfo` no catálogo. Depois que o executor gera o `.nfo`, o agente envia `POST /api/agente/acoes/:id/nfo` com o corpo cru em gzip (`Content-Type: application/gzip`, até 64 MiB compactado, 256 MiB descompactado), com o token e a impressão digital. 201 = recebido; 409 = já enviado (o agente conta como sucesso); 404/400/413 = recusa final; 422 = a ação não espera arquivo; 503 = armazenamento não configurado. O relato final da ação é `concluida/enviado` com `bytes` e `bytesCompactados`, ou `falhou/msinfo`, `msinfo_vazio`, `msinfo_arquivo`, `envio`. O arquivo é sempre apagado da máquina.

## O agente legado (2026-11-06)

Um segundo agente, **separado e só de inventário**, para Windows 7 SP1 e Server 2008 R2 (`apps/agente-legado`, Go 1.20; desenho em `docs/superpowers/specs/2026-11-06-agente-legado-design.md`). Fala o **mesmo contrato** (registrar, implantar, batimento, inventário, atualização assinada, resultado da atualização) e manda o mesmo inventário, sem o grupo opcional `saude`. Diferenças:

- **`plataforma` no registro e na implantação:** campo opcional do corpo, `windows-legado-amd64` ou `windows-legado-386` (o agente comum não manda: vale `windows-amd64`). O servidor guarda em `agentes.plataforma`.
- **Atualização por plataforma:** o aviso do batimento, a oferta e o arquivo são só da plataforma gravada do agente; pedir a de outra plataforma dá 204 (oferta) ou 404 (arquivo). O manifesto assinado já leva a `plataforma`, e o agente recusa o de outra com o motivo `plataforma_diferente`. As mesmas duas chaves públicas valem para as três plataformas.
- **Sem ações remotas:** o agente legado não tem executor, não chama a rota de ações e o servidor recusa o pedido de ação para a máquina dele (409).
- **Certificado do servidor:** o agente confere com o repositório do Windows e, **só** se ele disser "autoridade desconhecida", tenta **uma vez** com quatro raízes públicas embutidas (nunca desliga a verificação).

## Papel de parede (2026-11-06, agente 0.21.0)

Duas ações novas do catálogo (`docs/superpowers/specs/2026-11-06-papel-de-parede-design.md`):

- **`papel_de_parede_aplicar`:** o pedido que o agente recebe (`GET /api/agente/acoes`) leva, além de `id` e `acao`, `estilo` (`preencher`, `ajustar`, `esticar`, `lado_a_lado` ou `centralizar`), `imagemSha256` (64 hex) e `imagemTamanho` (1 a 5 MB). O agente baixa a imagem em **`GET /api/agente/acoes/:id/imagem`** (credencial do agente; **só** a ação de aplicar **da própria máquina**, já entregue e ainda aberta; o resto é 404), confere tamanho, SHA-256 e formato (JPEG ou PNG pelos primeiros bytes) e só então inicia o executor com seis palavras fixas: `<id> papel_de_parede_aplicar 0 <estilo> <sha256> <tamanho>`. Códigos de resultado: `trocado`, `ninguem_logado`, `imagem_invalida`, `falhou_na_sessao`.
- **`papel_de_parede_ler`:** sem parâmetro; o executor lê o papel do usuário logado e o resultado volta no campo `detalhes` (até 5 linhas: tipo, nome do arquivo **sem a pasta**, estilo e se é o papel aplicado pela Cybertec) com o código `lido`. Nunca a imagem.

O envio da imagem pela equipe (`POST /api/clientes/:id/papeis-de-parede`) e o pedido (`POST /api/maquinas/:id/acoes` e `POST /api/acoes-remotas/lote`, com `imagemId` e `estilo`) estão em `docs/rotas.md`.

**Hardware ampliado (agente 0.24.0, 2026-11-15, opcional; decisão do David, "aprovo tudo", relatório da máquina):** `hardware.memoriaArranjo` (`slots` 1 a 64, `livres` 0 a 64, `soldada` sim/não/`null`, `maximoBytes` ou `null`; lido da tabela SMBIOS, tipos 16 e 17: formato Chip, Row of chips ou Die, ou o local "Onboard", quer dizer soldada), `hardware.processadorSocket` (o rótulo de soquete que a BIOS dá ao processador, até 30 caracteres, texto vago vira ausente; o servidor só confia no que reconhece: `LGA####`, `AM2` a `AM5`, `FM1`/`FM2`, `PGA` e `BGA`), `hardware.monitores[].codigoProduto` (4 dígitos hexadecimais do EDID, identifica o modelo, **nunca o serial**), `hardware.monitores[].entrada` (`digital` ou `analogica`) e `hardware.gpus[].dataDoDriver` (AAAA-MM-DD). São irmãos de `processador` de propósito (o resumo de troca de hardware do banco só olha chaves fixas, então não geram falso "troca de hardware"). Nada novo é lido fora da tabela SMBIOS, do EDID e do valor `DriverDate` do registro que já se lia por perto.

## Ajustes do Windows (2026-11-19, agente 0.26.0)

Três ações novas no catálogo (`packages/shared/src/acoes-remotas.ts`, `apps/agente/internal/acoes`):

- **`ajuste_aplicar`** e **`ajuste_desfazer`:** levam o `alvo`, que é o **id de um ajuste do catálogo fixo** (`apps/agente/internal/ajustes/catalogo.go`, as mesmas ids em `packages/shared/src/ajustes.ts` e na tabela `ajustes_catalogo`). Id desconhecido é recusado pela API, pela função `acao_remota_pedir` e pelo agente. O alvo nunca é caminho nem comando: só serve para achar o ajuste no catálogo. Resultado: `concluida` com código `aplicado` ou `desfeito` (e `numeros.reinicia = 1` quando o ajuste só vale depois de reiniciar); `recusada` com `nao_se_aplica`, `protegido` ou `fora_do_catalogo`; `falhou` com `ajuste`.
- **`ajuste_ler`:** sem alvo; lê o estado de todos os ajustes e devolve no `detalhes` uma linha `id:estado` por ajuste (`aplicado`, `nao_aplicado`, `parcial`, `desconhecido`), até 30. O banco grava o estado em `ajustes_da_maquina` (só a função de resultado do agente escreve nessa tabela).

O executor (SYSTEM) guarda o **valor anterior** de cada item em `ajustes.json`, na pasta protegida do agente, antes de aplicar, e o desfazer o restaura (inclusive o tipo do valor). Aplicar e desfazer pedem a permissão `aplicar_ajustes` (admin e gestor); ler pede `executar_acoes_remotas`. Não vão em lote.
