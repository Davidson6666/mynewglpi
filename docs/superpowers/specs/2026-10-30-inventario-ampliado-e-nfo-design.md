# Inventário ampliado e arquivo msinfo32 (.nfo): desenho

Decisões do David em 2026-10-30. Tamanho: **projeto**, em duas partes, uma de cada vez (parte 1, depois parte 2).

## Intenção e porquê

Os clientes (hospitais, farmácias, escritórios) e os fornecedores deles (a Simpro, para o software Videofarma) pedem o levantamento do parque de máquinas: uma planilha com tipo de equipamento, monitores, tipo de conexão de rede e navegador, e os arquivos `.nfo` do msinfo32 de cada máquina. Hoje isso é feito à mão, máquina por máquina. O sistema já coleta e já gera o relatório "Inventário de máquinas" (CSV e PDF) com hardware; faltam alguns campos e o `.nfo`.

## Metas

1. **Parte 1: campos novos no inventário**, coletados pelo agente sem programa externo e mostrados na ficha da máquina e no relatório, no formato da planilha da Sisnor (`Parque de Máquinas - Sisnor.csv`): tipo de equipamento (Desktop ou Notebook), monitores (quantidade; por monitor: polegadas, resolução, Hz), conexão de rede principal (Wi-Fi ou Cabo), navegador principal.
2. **Parte 1: o relatório "Inventário de máquinas" passa a ter as colunas da planilha da Sisnor**, na mesma ordem, em CSV e PDF. O que o CSV abre no Excel já serve de "planilha".
3. **Parte 2: ação "Gerar arquivo msinfo32"**, disparada pela equipe na ficha da máquina. O agente gera o `.nfo`, **envia ao sistema**, e a equipe baixa da ficha da máquina.

## Fora do escopo (não metas)

- Converter o `.nfo` em PDF ou planilha: o nosso inventário já cobre. Se um dia for preciso, é outro pedido.
- Extrair campos do `.nfo` para o inventário normal: a coleta nativa resolve.
- Instalador de rede e "agente universal": ficam de lado por ora.
- Agente para Linux e Mac.

## Anti-metas (seria falha mesmo que funcione)

- O `.nfo` aparecer no portal do cliente, ou ser baixado sem permissão e sem registro na auditoria.
- Qualquer outro programa externo rodar pelo agente além do msinfo32 com os argumentos fixos.
- O `.nfo` (que tem processos, variáveis de ambiente e nomes de usuários) alimentar o inventário normal, que por contrato nunca recebe isso.
- Perder a regra "somente de inserção" no histórico: cada `.nfo` gerado é um registro novo.

## Restrições

- `CLAUDE.md`: LGPD, retenção configurável com valor padrão provisório, isolamento entre clientes por RLS e testes de isolamento, tabelas de histórico só de inserção, comentários e documentação técnica em inglês, interface em português, nomes de tabelas e colunas em português (glossário).
- O agente roda numa conta restrita (`NT SERVICE\CybertecAgente`); coisas fora da pasta de dados exigem permissão explícita. **Aprender com o atalho:** só vale como pronto depois de teste numa máquina Windows real instalada, e toda falha vira uma linha no diário.
- O contrato do inventário é estrito (`docs/agente-contrato.md`): campos novos entram como **opcionais** para não quebrar agentes anteriores. Nada de processos, usuários, variáveis de ambiente, redes Wi-Fi (nomes), conexões abertas, histórico de navegador.
- O agente não abre porta nem chama programa externo. **Exceção aprovada pelo David em 2026-10-30, só para a parte 2:** `msinfo32.exe /nfo "<caminho fixo>"`, nada mais, pelo executor que já existe, e registrada no `CLAUDE.md` e nas regras automáticas do módulo.

## Abordagens consideradas (para o `.nfo`)

- **A. Guardar o arquivo inteiro (escolhida).** O agente compacta e envia por rota nova e protegida; o servidor confere tamanho e formato, passa pelo antivírus como os anexos, guarda em armazenamento privado ligado à máquina. Só a equipe baixa, com permissão própria, cada download na auditoria.
- B. Ler e descartar: mais seguro, mas não entrega o arquivo que a Simpro pede.
- C. A mais B: mais trabalho, e a coleta nativa dos campos já resolve.

Para os campos da parte 1, a abordagem é **coleta nativa no agente** (registro e API do Windows, no pacote de coleta), e não derivar do `.nfo`: é automática, contínua e não depende de ninguém gerar o arquivo.

## O que ficou decidido

**Parte 1**
- Tipo de equipamento: do firmware (SMBIOS, tipo de chassi). Valores: `desktop`, `notebook`, `outro`. Já existe um leitor de SMBIOS no agente.
- Monitores: do registro (EDID de cada monitor ativo para tamanho físico, fabricante e modelo; resolução e taxa de atualização atuais da configuração de vídeo). Por monitor: polegadas (diagonal calculada), largura e altura em pixels, Hz. A quantidade vem da contagem de monitores ativos.
- Conexão de rede principal: tipo do adaptador da interface principal (a que já define `rede.macPrincipal` e o IP interno): `wifi`, `cabo` ou `outro`. **Nunca** o nome da rede Wi-Fi.
- Navegador principal: **o que for possível ler sem ler perfil de usuário**. Se o serviço não conseguir saber o padrão, o campo mostra os **navegadores instalados** (por nome, a partir da lista de programas que já coletamos), e a ficha diz que é "instalado", não "principal".
- Contrato: campos novos opcionais dentro de `hardware` e `rede`; versão do agente sobe (0.15.0); servidor e relatório tratam ausente como vazio.
- Relatório: colunas na ordem da planilha da Sisnor. Armazenamento total = soma dos discos; tipo de disco = SSD, HD ou misto.
- Ficha da máquina: o bloco de hardware mostra os campos novos.

**Parte 2**
- Ação nova no catálogo, `gerar_nfo`, com as mesmas travas das outras ações (ligada por cliente, permissão própria, máquina online, aprovada, confirmação na tela, auditoria, uma por vez).
- Quem roda: o serviço executor existente, comando fixo, tempo máximo de 5 minutos, sem argumento vindo do servidor.
- O arquivo fica numa pasta fixa da pasta de dados do agente (somente para administrador e SYSTEM) até o envio, e é apagado depois do envio com sucesso.
- Envio: rota nova do agente, com credencial, para o `.nfo` compactado; limite de tamanho; o servidor valida formato (XML do msinfo32), tamanho e passa pelo antivírus.
- Armazenamento: tabela nova de arquivos `.nfo` por máquina, **somente de inserção**, ligada ao cliente, com RLS, `cliente_id` e a conta que pediu; o arquivo no armazenamento de objetos privado.
- Quem baixa: permissão nova (`baixar_nfo`), por padrão só gestor e admin, técnico por concessão individual; cada download na auditoria; nunca no portal do cliente.
- Retenção configurável, com padrão **provisório** de 90 dias, marcado como tal em `docs/retencao.md`.
- Na ficha da máquina: botão "Gerar arquivo msinfo32", situação (pedido, gerando, enviado, falhou com o motivo) e a lista dos arquivos com data e quem pediu.

## O que fica para quem constrói

- Como achar com segurança os monitores *ativos* (e ignorar os que estão desconectados) e como ler resolução e Hz sem sessão de usuário. **A confirmar em máquina real**, com um ou dois monitores, notebook e desktop.
- Ler o navegador padrão sem perfil de usuário; se não der, cair nos "instalados".
- Se o `msinfo32 /nfo` rodando como serviço produz arquivo completo ou incompleto, e quanto leva (**a provar numa máquina real**; se vier incompleto, parar e trazer ao David).
- Nomes das colunas e do glossário (`docs/glossario.md`), número da migração (próxima é a `0043`), formato exato da rota de envio e do limite de tamanho (o `.nfo` costuma ter alguns MB).
- Escolher o jeito de compactar (gzip) e o nome do arquivo para download.

## Decisão de dados do David

O envio do `.nfo` ao sistema foi **aprovado pelo David em 2026-10-30**, sabendo que ele traz processos em execução, variáveis de ambiente e nomes de usuários (coisas que o contrato do inventário normal proíbe). O arquivo é conteúdo **só da equipe**: fica fora do inventário, fora do portal do cliente, com permissão própria, auditoria de download e retenção configurável.

## Chamadas do desenho (minhas, para o David conferir)

- **Coluna extra de Hz.** A planilha da Sisnor não tem Hz, mas o David pediu. O relatório ganha **uma coluna a mais**, "Taxa de atualização (Hz)", logo depois da resolução. As demais seguem a ordem da planilha.
- **Várias telas.** A planilha tem uma linha por máquina. Na linha entra o **monitor principal** (o marcado como principal no Windows, senão o de maior resolução) e a **quantidade**. A ficha e o PDF listam todos.
- **A ação `gerar_nfo` só funciona onde as ações remotas estão ligadas** (por cliente no sistema e na máquina, `agente acoes-remotas ligar`, como as outras). Para o hospital, isso quer dizer ligar nas máquinas na instalação ou depois. É a mesma regra de segurança de hoje, e não a mudo.
- **Quem pode gerar:** a permissão atual `executar_acoes_remotas`. Quem pode **baixar** é a permissão nova, separada.
- **Falha de envio.** Se o envio falhar, o `.nfo` fica na máquina e o agente tenta de novo até 3 vezes em 1 hora. Depois a ação aparece como "falhou" com o motivo, e o arquivo é apagado ao fim das tentativas, para não deixar sobra na máquina.

## Medido em 2026-10-30 (notebook do David, `msinfo32 /nfo` rodando como usuário)

O arquivo saiu com **32 MB** e levou **cerca de 5 minutos**; o cabeçalho é XML (`<MsInfo>`). Portanto: o limite de tamanho do envio não pode ser de "alguns MB" (compactar com gzip antes e aceitar no servidor pelo menos 64 MB já compactado ou 128 MB descompactado, a decidir), o tempo máximo da ação passa de 5 para **10 minutos**, e o envio tem de ser em pedaços ou por um fluxo que aguente a Render (limite de tempo da requisição). Ainda **não** foi medido como serviço (conta restrita, sessão 0): é a primeira prova da parte 2.

## Critérios de aceite

**Parte 1:** agente 0.15.0 envia os campos novos em desktop e notebook reais; um agente antigo continua sendo aceito; a ficha e o relatório mostram tipo, monitores, conexão e navegador; o CSV tem as colunas da planilha da Sisnor; testes de contrato, de relatório e de isolamento passam; teste em máquina Windows real.

**Parte 2:** a ação gera o `.nfo` numa máquina real e ele chega ao sistema; só quem tem a permissão baixa; o cliente nunca vê; o download aparece na auditoria; o arquivo some da máquina depois do envio; o agente recusa qualquer outro programa (teste das regras); testes de isolamento passam; retenção documentada.
