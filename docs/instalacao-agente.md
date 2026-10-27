# Instalar o agente Cybertec em uma máquina de cliente

Guia para o técnico da loja. Leva uns 10 minutos por máquina. Não precisa saber programar.

**O que é o agente.** Um programa pequeno que fica ligado no computador do cliente. De tempos em tempos ele avisa a Cybertec que a máquina está ligada e envia a lista do que há nela (programas, serviços, disco, rede). Ele **não abre portas, não recebe comandos e não lê arquivos pessoais**. Quem quiser saber mais pode ler a seção "O que dizer ao cliente", no fim.

---

## 1. O que você precisa ter em mãos

| O quê | De onde vem |
| --- | --- |
| O arquivo **agente.exe** | Da pasta compartilhada da Cybertec ou do pen drive que o gestor entregou. |
| A **soma de conferência** do arquivo (uma linha de 64 letras e números) | **Do gestor, por ligação, pessoalmente ou por mensagem direta para você, e nunca pelo mesmo grupo, pasta ou pen drive do arquivo** (veja a seção 2). |
| O **endereço do servidor** | O gestor informa. Começa com `https://`. |
| O **código** (um destes dois) | **Código de implantação do cliente** (começa com `IMPL`): o gestor ou você gera na página do cliente, e a máquina se cadastra **sozinha** (seção 3, caminho A). **Ou** o **código de instalação da máquina**: você gera na ficha de uma máquina já cadastrada; vale 24 horas e **só uma vez** (seção 3, caminho B). |
| Uma conta de **administrador** no computador do cliente | O cliente ou a TI dele. |

Com o **código de implantação** (caminho A) a máquina **não precisa estar cadastrada antes**: ela se cadastra sozinha no cliente certo. Com o **código de instalação** (caminho B), confira que a máquina já está cadastrada no sistema (cliente, unidade, setor, máquina): o código nasce na ficha dela.

---

## 2. Conferir se o arquivo é mesmo da Cybertec

Essa etapa é a que protege o cliente. Não pule.

**A ideia.** Todo arquivo tem uma "impressão digital", a **soma de conferência** (chamada SHA-256). Se alguém trocar o arquivo ou mexer nele, a soma muda. Você calcula a soma do arquivo que está na sua mão e compara com a que o gestor informou.

**O ponto mais importante: a soma tem de chegar por um caminho diferente do arquivo.**
Se o arquivo e a soma vierem juntos (por exemplo, um `SHA256.txt` na mesma pasta ou no mesmo pen drive), de nada adianta: quem trocar o arquivo troca o texto também, e a conferência dá "certo" para um arquivo falso. Por isso:

- o **arquivo** vem da pasta compartilhada ou do pen drive;
- a **soma** vem **de outro lugar, e quem passa é o gestor** (ou uma pessoa que ele indicou e que você conhece): por **ligação**, **pessoalmente** ou por **mensagem direta** só entre vocês dois. **Nunca** no mesmo grupo de mensagens, na mesma pasta ou no mesmo pen drive em que está o arquivo.

Se a soma só existe junto com o arquivo, ou chegou no mesmo lugar dele, **pare e peça ao gestor** que informe por outro caminho.

**Como calcular a soma no computador do cliente:**

1. Clique no botão Iniciar, digite `powershell` e abra o **Windows PowerShell**.
2. Digite o comando abaixo, trocando o caminho pelo lugar onde está o arquivo, e aperte Enter:

   ```text
   Get-FileHash "C:\Users\Fulano\Desktop\agente.exe" -Algorithm SHA256
   ```

   Dica: se o arquivo está na Área de Trabalho, você pode digitar `Get-FileHash ` (com um espaço no final) e **arrastar o arquivo** para dentro da janela; o caminho aparece sozinho.
3. A resposta tem uma coluna **Hash** com 64 letras e números. **Compare, caractere por caractere, com a soma que o gestor passou.** Maiúsculas e minúsculas não importam.

- **Igual:** pode seguir.
- **Diferente, mesmo que seja só uma letra:** **não instale.** Não apague o arquivo; avise o gestor e diga onde você o pegou.

---

## 3. Gerar o código

### Caminho A: código de implantação do cliente (a máquina se cadastra sozinha)

1. No sistema, abra a **página do cliente** e procure a seção **Implantação pelo instalador**.
2. Clique em **Gerar código de implantação**. Escolha a **unidade** onde as máquinas entram, a **validade** (em dias) e **quantas máquinas** podem usar o código.
3. Copie o código. Ele aparece **uma única vez**, assim: `IMPL-ABCD-EFGH-JKMN-PQRS`.

Quem digita esse código no instalador cadastra a máquina **neste cliente**, na unidade escolhida. A máquina fica **aguardando a aprovação da equipe**: o cliente só vê depois que a equipe aprovar. O código é um **segredo** (quem o tem cadastra máquinas naquele cliente até ele vencer ou ser revogado): passe só para quem vai instalar, nunca em grupo nem por foto. Se for parar na mão errada, abra a mesma seção e clique em **Revogar**.

### Caminho B: código de instalação da máquina

1. No sistema, abra a **ficha da máquina**.
2. Clique em **Gerar código de instalação**.
3. Anote ou deixe a tela aberta. O código tem 16 letras e números em grupos de quatro, por exemplo `ABCD-EFGH-JKMN-PQRS`. Vale **24 horas** e **uma só vez**: se der errado e você precisar tentar de novo, gere outro.

Não mande o código por mensagem nem foto de tela para ninguém.

---

## 4. Instalar

1. Encontre o **agente.exe** no computador do cliente.
2. Clique com o **botão direito** nele e escolha **Executar como administrador**.
3. O Windows pergunta se você permite que o programa faça alterações. Responda **Sim** (se pedir senha de administrador, digite a do cliente).

### Se aparecer o aviso azul "O Windows protegeu o computador"

É esperado: o programa ainda **não tem a assinatura digital** da Cybertec (isso está em andamento), e o Windows desconfia de programas novos. **Se a soma do arquivo conferiu na seção 2**, clique em **Mais informações** e depois em **Executar assim mesmo**. Se você não conferiu a soma, volte e confira antes.

### Se o antivírus reclamar

Em algumas máquinas o antivírus pode bloquear o instalador ou o serviço: a janela fecha sozinha, o arquivo some ou aparece um aviso do antivírus. **Não desative o antivírus e não crie exceção por conta própria.** Anote o nome do antivírus e o que a mensagem diz (uma foto da tela serve) e **avise o gestor**.

### A conversa na tela

Abre uma janela preta com texto em português. Ela faz no máximo duas perguntas:

1. **"Endereço do servidor (começa com https://):"** Digite o endereço que o gestor informou e aperte Enter. Endereço que não começa com `https://` é recusado.
2. **"Código:"** Digite o código da seção 3 (de implantação, com `IMPL`, ou de instalação; com ou sem os traços, tanto faz) e aperte Enter. O código não aparece repetido na tela, por segurança.

Depois você vê, em ordem:

- `Instalando o programa...`
- `Programa instalado e funcionando.`
- `Registrando esta máquina...`
- Com o código de instalação: `Pronto! A máquina deve aparecer como Online na ficha em alguns instantes.`
- Com o código de implantação: `Pronto! A máquina foi cadastrada no cliente e está aguardando a aprovação da equipe Cybertec.` Você não precisa fazer mais nada: a equipe aprova no sistema.

Aperte Enter para fechar a janela.

### Conferir no sistema

Com o código de implantação, a máquina aparece em **Máquinas aguardando aprovação** (na página do cliente e na lista de clientes): quem tem permissão confere o nome e a unidade e clica em **Aprovar** (ou **Recusar**). Com o código de instalação, abra a ficha da máquina. Em poucos instantes ela deve aparecer como **Online**, e depois de alguns minutos o **inventário** aparece em "Ver inventário". Se passar de 10 minutos e nada aparecer, veja a seção 7.

---

## 5. Máquina que já tinha o agente

Se você rodar o `agente.exe` em uma máquina que já tem o agente instalado, a conversa mostra três opções:

1. **Atualizar o programa e manter o registro** (recomendado). Troca o programa e **não pede código novo**: a máquina continua registrada.
2. **Começar do zero.** Apaga o registro da máquina e instala de novo; será preciso um **código novo**. Por segurança, o programa pede que você digite `SIM` (em maiúsculas). Qualquer outra resposta cancela, sem mudar nada. **Atenção:** a instalação antiga é apagada de propósito, antes de a nova ser feita. Se algo falhar no meio, o programa **não consegue devolver a instalação antiga**: a tela avisa que o computador pode ficar sem o agente, e você deve gerar um código novo e rodar o instalador de novo.
3. **Cancelar**, sem mudar nada.

Use a opção 1 na grande maioria dos casos. A opção 2 é para quando a máquina foi trocada, formatada ou o registro deu problema.

---

### "Quem usa este computador?" (só com código de implantação)

Com o instalador do pendrive e um código de **implantação** (`IMPL-...`), depois da instalação ele pergunta quem usa o computador:

1. **"Nome completo da pessoa 1 (só Enter para terminar)"**: digite o nome completo e aperte Enter. Só Enter, sem nada escrito, pula esta etapa.
2. **"Setor dela (Enter se não souber)"**.
3. Repete para a pessoa 2, 3... até 5. Se o computador é de uma pessoa só, escreva uma e aperte Enter na seguinte.

Isso serve para o cliente ver os computadores **dele** primeiro no portal e ser avisado (sem ser impedido) quando abrir um chamado em outro computador. A equipe liga cada nome à conta da pessoa na ficha da máquina. O sistema recebe a lista em alguns minutos, e **só enquanto a máquina aguarda aprovação**; depois, a equipe ajusta na ficha. Digitou errado? Sem problema: a equipe corrige. Para refazer na máquina: `agente.exe pessoas informar --pessoa "Nome|Setor"` (administrador).

### O atalho "Abrir chamado" na área de trabalho

No fim da instalação (e da atualização, pelo instalador do pendrive) o programa cria na área de trabalho de **todos** os usuários o atalho **Abrir chamado Cybertec**. Ele abre o portal já com **aquele computador escolhido**, para a pessoa não abrir chamado na máquina errada. Se não foi criado (o agente precisa falar com o servidor uma vez antes, até 1 minuto), rode como administrador: `agente.exe atalho criar`. Para tirar: `agente.exe atalho remover`. O atalho só guarda um endereço e o código da máquina, nada secreto.

---

## 6. Desinstalar

1. Abra o **Prompt de Comando como administrador** (Iniciar, digite `cmd`, botão direito em "Prompt de Comando", **Executar como administrador**).
2. Digite (com as aspas) e aperte Enter:

   ```text
   "C:\Program Files\Cybertec\Agente\agente.exe" remover
   ```

3. O programa mostra o que apagou: o serviço, o registro da máquina e os dados locais.

**Vai aparecer um aviso de reinício, e isso é normal.** No fim, a tela mostra `Programa apagado: não` seguido de um aviso dizendo que a **pasta do programa só vai sumir depois que o Windows for reiniciado**. Não é erro: o programa que está rodando não consegue se apagar sozinho, então o Windows termina o serviço no próximo reinício. O agente **já foi desligado e não envia mais nada**. Reinicie o computador quando for conveniente, sem pressa.

Depois de desinstalar, a máquina continua cadastrada no sistema, apenas sem agente.

---

## 7. Se algo der errado

O programa explica o problema em português. Os casos mais comuns:

| O que aparece | O que fazer |
| --- | --- |
| **"o instalador precisa de administrador..."** | Você abriu sem permissão de administrador. Feche e abra de novo com o botão direito, **Executar como administrador**. |
| **"endereço do servidor não aceito..."** | O endereço está errado ou não começa com `https://`. Confira com o gestor. |
| **"o código de instalação não parece certo..."** ou **"o código de implantação não parece certo..."** | Faltou ou sobrou caractere. Confira o código na ficha (ou na página do cliente). |
| **"O código foi recusado: está errado, venceu, foi cancelado ou já foi usado."** | Confira se digitou tudo certo. Se estiver certo, gere um **código novo** (na ficha, ou na página do cliente) e digite de novo. A conversa deixa tentar mais duas vezes. |
| **"Esse código já cadastrou todas as máquinas que podia."** | O código de implantação chegou ao limite de máquinas. Peça ao gestor um código novo (ou um limite maior) e registre de novo (veja abaixo). |
| **"Houve muitas tentativas com código errado. Aguarde 15 minutos..."** | Espere 15 minutos, gere um código novo e registre de novo (veja abaixo). |
| **"O registro não funcionou. Confira a internet e o endereço do servidor."** | O programa ficou **instalado**, mas a máquina ainda não foi registrada. Confira a internet do cliente e tente o registro de novo (veja abaixo). Se continuar, informe o código `registro` ao gestor. |
| **"não foi possível ...; o computador foi deixado como estava. ... informe este código à Cybertec: gravar_endereco-5"** | A instalação falhou e o programa **desfez tudo**, sem deixar lixo. Procure o código na lista abaixo, anote-o (a palavra e o número) e avise o gestor. Pode tentar de novo. |
| **A ficha mostra "Online", mas o inventário não aparece depois de 10 minutos** | A máquina está registrada e falando com o sistema; só o inventário atrasou. Abra o Prompt de Comando como administrador e rode o `status` (veja abaixo). Leia as linhas sobre o inventário: se aparecer **"Inventários esperando na fila para entregar:"** com um número, os inventários estão prontos e esperando a internet do cliente: confira a conexão e espere. Se aparecer **"Inventário: ainda não enviado (último resultado: falha)"** ou **"(último resultado: recusado)"**, ou se a linha **"Último inventário enviado:"** terminar com **"(resultado: falha)"** ou **"(resultado: recusado)"**, copie as linhas do `status` (a foto da tela serve) e avise o gestor. `ok`, `igual` e `ja_existia` no resultado significam que está tudo certo. Se nada mudar em mais 30 minutos, avise o gestor do mesmo jeito. |

### Códigos que aparecem na tela

O número depois do traço (o `N` da tabela) é do Windows: informe-o junto com a palavra. Quando você instala ou atualiza, em todos os casos abaixo **exceto `registro`**, o programa desfez o que tinha feito e o computador ficou como estava. **Há duas exceções:** `registro` (o programa fica instalado, só falta registrar) e **qualquer falha quando você escolheu "começar do zero"**: nesse caso a instalação antiga é apagada de propósito antes da nova, então o programa **não** diz que o computador ficou como estava; ele avisa que a instalação antiga pode já ter sido apagada, e o computador pode estar sem o agente até você gerar um código novo e rodar o instalador de novo. (No teste que fizemos, com o arquivo do registro em uso, o serviço antigo foi removido e a máquina parou de enviar, mas o registro antigo ainda estava no disco; em outros casos ele pode ter sido apagado. No caso testado, gerar um código novo e rodar o instalador de novo funcionou e a máquina voltou a aparecer como Online com um registro novo.) Nos outros casos, o que fazer é o mesmo: **anote o código, avise o gestor e, se ele mandar, tente de novo.** A coluna da direita diz onde costuma estar o problema.

| Código | O que o programa estava fazendo | Costuma ser |
| --- | --- | --- |
| `situacao` | Vendo o que já existe no computador | Faltou permissão de administrador |
| `gerenciador-N` | Falando com o gerenciador de serviços do Windows | Faltou permissão de administrador |
| `pastas` | Descobrindo as pastas do Windows onde instalar | Windows com configuração fora do comum |
| `pasta_programa-N` | Criando a pasta do programa | Permissão ou disco cheio |
| `protege_programa-N` | Protegendo a pasta do programa | Permissão |
| `copiar-N` | Copiando o programa | Arquivo em uso, disco cheio ou antivírus |
| `criar_servico-N` | Criando o serviço do Windows | Permissão ou antivírus |
| `limita_servico-N` | Limitando o que o serviço pode fazer | Permissão |
| `criar_atualizador-N` | Criando o componente de atualização do agente (um segundo serviço, que fica parado) | Permissão ou antivírus |
| `criar_executor-N` | Criando o componente de ações remotas (um terceiro serviço, que fica parado) | Permissão ou antivírus |
| `reinicio-N` | Configurando o reinício automático do serviço | Permissão |
| `pasta_dados-N` | Criando a pasta de dados | Permissão ou disco cheio |
| `protege_dados-N` | Protegendo a pasta de dados | Permissão |
| `gravar_endereco-N` | Gravando o endereço do servidor | Permissão ou disco cheio |
| `iniciar-N` | Iniciando o serviço | Antivírus ou configuração do Windows |
| `parar-N` | Parando o serviço antigo para atualizar | Serviço travado: reiniciar o computador costuma resolver |
| `nao_subiu` | Esperando o serviço atualizado ligar | O programa antigo voltou sozinho; pode ser antivírus |
| `apagar_antigo-N` | Apagando a instalação antiga ("começar do zero") | Arquivo em uso. **Aqui o computador pode ficar sem o agente** (veja acima): reinicie o computador, gere um código novo e rode o instalador de novo |
| `instalar` | Instalando (falha que o programa não soube nomear) | Avise o gestor com a foto da tela |
| `registro` | Registrando a máquina | Internet do cliente ou endereço do servidor; o programa **ficou instalado** |

**Registrar de novo uma máquina que ficou instalada sem registro:**
abra o Prompt de Comando como administrador, gere um código novo na ficha e digite:

```text
"C:\Program Files\Cybertec\Agente\agente.exe" registrar
```

Ele pergunta o código. Para ver a situação da máquina (serviço ligado, último contato, último inventário), rode o `status`. As linhas que importam são **"Serviço:"** (deve dizer "em execução"), **"Último batimento:"** (a hora do último contato com o sistema) e as linhas do inventário citadas acima:

```text
"C:\Program Files\Cybertec\Agente\agente.exe" status
```

**Para o suporte, o arquivo de detalhes.** O detalhe técnico de uma falha da instalação (o que o Windows respondeu e em qual pasta) fica no arquivo `cybertec-instalador.log`, na pasta temporária de quem rodou o instalador (digite `%TEMP%` na barra de endereços do Explorador de Arquivos). O programa tira desse arquivo o código de instalação, o endereço do servidor, o nome do computador e o nome da pasta do usuário. Ele **não contém** inventário, senha nem chave. Mesmo assim, **só o gestor pode receber esse arquivo**, em mensagem direta: nunca em grupo, nem para o cliente, nem em pasta compartilhada. E só mande se o gestor pedir.

---

## 8. O que dizer ao cliente

- O agente envia à Cybertec **o que há na máquina** (nome, sistema, programas instalados, serviços, disco, rede) para o atendimento e o inventário. **Não lê o conteúdo dos seus arquivos.**
- **Não abre portas** e não aceita conexões de fora: quem fala é sempre o agente, para a Cybertec. Ele **não recebe comandos livres**. Só existe uma **lista fixa de ações de suporte** (reiniciar o serviço de impressão, limpar a fila de impressão, limpar o cache de DNS, renovar o IP, limpar arquivos temporários com mais de 24 horas e reiniciar o computador com aviso na tela). Elas **só ficam ligadas se o cliente combinou** e a Cybertec ligou o recurso para ele; cada uma fica registrada com quem pediu e quando. Em hospitais e escritórios de advocacia, **combine antes**.
- A conexão com a Cybertec é sempre **protegida (HTTPS)**.
- Na lista de serviços do Windows aparecem **três** serviços da Cybertec: o **Agente** (sempre ligado), o **Atualizador do Agente**, que fica **parado** e só liga por alguns minutos quando o agente troca o próprio programa por uma versão nova e assinada pela Cybertec, e o **Executor de Ações**, que também fica **parado** e só liga por instantes para fazer uma ação da lista fixa. Nenhum dos três abre portas.
- Ele **não guarda senhas** e **não registra quem está usando o computador**.
- **O nome do computador também é enviado.** Se o nome tiver o de uma pessoa (por exemplo, "PC-Fulano"), sugira ao cliente trocá-lo por um nome sem identificação pessoal (como "RECEPCAO-01"); o nome novo chega ao sistema no inventário seguinte (até 24 horas). A decisão é do cliente.
- Para o cliente tirar o agente, basta pedir: a desinstalação está na seção 6.

---

## Para quem entrega o programa (gestor)

- **Regra da loja para a soma:** o arquivo vai pela pasta compartilhada ou pelo pen drive; a **soma de conferência** é passada **por você, ou por uma pessoa que você indicou e o técnico conhece**, por **ligação, pessoalmente ou mensagem direta**, nunca no mesmo grupo, pasta ou pen drive do arquivo. Diga sempre a **versão** a que a soma pertence: cada versão nova tem uma soma nova.
- Para calcular a soma no computador da Cybertec: `Get-FileHash agente.exe -Algorithm SHA256`.
- Hoje o programa **não é assinado** (cotação e compra do certificado estão em andamento, item A2 do `docs/go-live.md`). Enquanto isso, o aviso azul do Windows vai aparecer e a conferência da soma é a garantia.

*Guia testado na máquina virtual de testes; falta o teste com um técnico da loja que nunca viu o instalador (item aberto em `docs/progresso.md`).*
