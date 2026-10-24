# Instalar o agente Cybertec em uma máquina de cliente

Guia para o técnico da loja. Leva uns 10 minutos por máquina. Não precisa saber programar.

**O que é o agente.** Um programa pequeno que fica ligado no computador do cliente. De tempos em tempos ele avisa a Cybertec que a máquina está ligada e envia a lista do que há nela (programas, serviços, disco, rede). Ele **não abre portas, não recebe comandos e não lê arquivos pessoais**. Quem quiser saber mais pode ler a seção "O que dizer ao cliente", no fim.

---

## 1. O que você precisa ter em mãos

| O quê | De onde vem |
| --- | --- |
| O arquivo **agente.exe** | Da pasta compartilhada da Cybertec ou do pen drive que o gestor entregou. |
| A **soma de conferência** do arquivo (uma linha de 64 letras e números) | **Do gestor, por um caminho diferente do arquivo** (veja a seção 2). |
| O **endereço do servidor** | O gestor informa. Começa com `https://`. |
| O **código de instalação** | Você gera na ficha da máquina no sistema (seção 3). Vale 24 horas e **só uma vez**. |
| Uma conta de **administrador** no computador do cliente | O cliente ou a TI dele. |

Antes de ir ao cliente, confira que a máquina já está **cadastrada no sistema** (cliente, unidade, setor, máquina). O código nasce na ficha dela.

---

## 2. Conferir se o arquivo é mesmo da Cybertec

Essa etapa é a que protege o cliente. Não pule.

**A ideia.** Todo arquivo tem uma "impressão digital", a **soma de conferência** (chamada SHA-256). Se alguém trocar o arquivo ou mexer nele, a soma muda. Você calcula a soma do arquivo que está na sua mão e compara com a que o gestor informou.

**O ponto mais importante: a soma tem de chegar por um caminho diferente do arquivo.**
Se o arquivo e a soma vierem juntos (por exemplo, um `SHA256.txt` na mesma pasta ou no mesmo pen drive), de nada adianta: quem trocar o arquivo troca o texto também, e a conferência dá "certo" para um arquivo falso. Por isso:

- o **arquivo** vem da pasta compartilhada ou do pen drive;
- a **soma** vem **de outro lugar**: o gestor te passa por ligação, por mensagem direta ou pessoalmente. Nunca de dentro da mesma pasta ou do mesmo pen drive.

Se a soma só existe junto com o arquivo, **pare e peça ao gestor** que informe por outro caminho.

**Como calcular a soma no computador do cliente:**

1. Clique no botão Iniciar, digite `powershell` e abra o **Windows PowerShell**.
2. Digite o comando abaixo, trocando o caminho pelo lugar onde está o arquivo, e aperte Enter:

   ```
   Get-FileHash "C:\Users\Fulano\Desktop\agente.exe" -Algorithm SHA256
   ```

   Dica: se o arquivo está na Área de Trabalho, você pode digitar `Get-FileHash ` (com um espaço no final) e **arrastar o arquivo** para dentro da janela; o caminho aparece sozinho.
3. A resposta tem uma coluna **Hash** com 64 letras e números. **Compare, caractere por caractere, com a soma que o gestor passou.** Maiúsculas e minúsculas não importam.

- **Igual:** pode seguir.
- **Diferente, mesmo que seja só uma letra:** **não instale.** Não apague o arquivo; avise o gestor e diga onde você o pegou.

---

## 3. Gerar o código de instalação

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

### A conversa na tela

Abre uma janela preta com texto em português. Ela faz no máximo duas perguntas:

1. **"Endereço do servidor (começa com https://):"** Digite o endereço que o gestor informou e aperte Enter. Endereço que não começa com `https://` é recusado.
2. **"Código de instalação:"** Digite o código da seção 3 (com ou sem os traços, tanto faz) e aperte Enter. O código não aparece repetido na tela, por segurança.

Depois você vê, em ordem:

- `Instalando o programa...`
- `Programa instalado e funcionando.`
- `Registrando esta máquina...`
- `Pronto! A máquina deve aparecer como Online na ficha em alguns instantes.`

Aperte Enter para fechar a janela.

### Conferir no sistema

Abra a ficha da máquina. Em poucos instantes ela deve aparecer como **Online**, e depois de alguns minutos o **inventário** aparece em "Ver inventário". Se passar de 10 minutos e nada aparecer, veja a seção 7.

---

## 5. Máquina que já tinha o agente

Se você rodar o `agente.exe` em uma máquina que já tem o agente instalado, a conversa mostra três opções:

1. **Atualizar o programa e manter o registro** (recomendado). Troca o programa e **não pede código novo**: a máquina continua registrada.
2. **Começar do zero.** Apaga o registro da máquina e instala de novo; será preciso um **código novo**. Por segurança, o programa pede que você digite `SIM` (em maiúsculas). Qualquer outra resposta cancela, sem mudar nada.
3. **Cancelar**, sem mudar nada.

Use a opção 1 na grande maioria dos casos. A opção 2 é para quando a máquina foi trocada, formatada ou o registro deu problema.

---

## 6. Desinstalar

1. Abra o **Prompt de Comando como administrador** (Iniciar, digite `cmd`, botão direito em "Prompt de Comando", **Executar como administrador**).
2. Digite (com as aspas) e aperte Enter:

   ```
   "C:\Program Files\Cybertec\Agente\agente.exe" remover
   ```

3. O programa mostra o que apagou: o serviço, o registro da máquina e os dados locais.

**Aviso de reinício.** Se a tela disser que a **pasta do programa só vai sumir depois que o Windows for reiniciado**, está tudo certo: o programa que está rodando não consegue se apagar sozinho. O agente já foi desligado e não envia mais nada. Reinicie o computador quando for conveniente, sem pressa. (Se você rodar o `remover` a partir de **outra** pasta, como a do pen drive, a pasta do programa some na hora.)

Depois de desinstalar, a máquina continua cadastrada no sistema, apenas sem agente.

---

## 7. Se algo der errado

O programa explica o problema em português. Os casos mais comuns:

| O que aparece | O que fazer |
| --- | --- |
| **"o instalador precisa de administrador..."** | Você abriu sem permissão de administrador. Feche e abra de novo com o botão direito, **Executar como administrador**. |
| **"endereço do servidor não aceito..."** | O endereço está errado ou não começa com `https://`. Confira com o gestor. |
| **"o código de instalação não parece certo..."** | Faltou ou sobrou caractere. Confira o código na ficha. |
| **"O código foi recusado: está errado, venceu ou já foi usado."** | Gere um **código novo** na ficha e digite de novo. A conversa deixa tentar mais duas vezes. |
| **"Houve muitas tentativas com código errado. Aguarde 15 minutos..."** | Espere 15 minutos, gere um código novo e registre de novo (veja abaixo). |
| **"O registro não funcionou. Confira a internet e o endereço do servidor."** | O programa ficou **instalado**, mas a máquina ainda não foi registrada. Confira a internet do cliente e tente o registro de novo (veja abaixo). |
| **"não foi possível ...; o computador foi deixado como estava. ... informe este código à Cybertec: algo-5"** | A instalação falhou e o programa **desfez tudo**, sem deixar lixo. Tire uma foto da tela ou anote o código (a palavra e o número) e avise o gestor. Pode tentar de novo. |

**Registrar de novo uma máquina que ficou instalada sem registro:**
abra o Prompt de Comando como administrador, gere um código novo na ficha e digite:

```
"C:\Program Files\Cybertec\Agente\agente.exe" registrar
```

Ele pergunta o código. Para ver a situação da máquina:

```
"C:\Program Files\Cybertec\Agente\agente.exe" status
```

**Para o suporte:** o detalhe técnico de uma falha da instalação fica no arquivo `cybertec-instalador.log`, na pasta temporária de quem rodou (digite `%TEMP%` na barra de endereços do Explorador de Arquivos). Não precisa abrir; se o gestor pedir, envie-o.

---

## 8. O que dizer ao cliente

- O agente envia à Cybertec **o que há na máquina** (nome, sistema, programas instalados, serviços, disco, rede) para o atendimento e o inventário. **Não lê o conteúdo dos seus arquivos.**
- **Não abre portas**, não aceita conexões de fora e **não recebe comandos**: ele só envia.
- A conexão com a Cybertec é sempre **protegida (HTTPS)**.
- Ele **não guarda senhas** e **não registra quem está usando o computador**.
- Para o cliente tirar o agente, basta pedir: a desinstalação está na seção 6.

---

## Para quem entrega o programa (gestor)

- Entregue o **arquivo** pela pasta compartilhada ou pelo pen drive, e a **soma de conferência** por **outro** caminho (ligação, mensagem direta ou pessoalmente), sempre ligada à **versão** do programa. Cada versão nova tem uma soma nova.
- Para calcular a soma no computador da Cybertec: `Get-FileHash agente.exe -Algorithm SHA256`.
- Hoje o programa **não é assinado** (cotação e compra do certificado estão em andamento, item A2 do `docs/go-live.md`). Enquanto isso, o aviso azul do Windows vai aparecer e a conferência da soma é a garantia.

*Guia testado na máquina virtual de testes; falta o teste com um técnico da loja que nunca viu o instalador (item aberto em `docs/progresso.md`).*
