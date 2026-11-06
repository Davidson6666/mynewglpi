# Instalar o agente legado (Windows 7 e Server 2008 R2)

Guia para o técnico da loja. Para máquinas que o agente comum não consegue rodar: **Windows 7 SP1** e **Windows Server 2008 R2**, em 32 ou 64 bits. XP, Vista e o Server 2008 sem o "R2" **não** são aceitos: troque a máquina.

**O que é o agente legado.** Uma versão separada e menor do agente. Ele só faz **inventário**: avisa a Cybertec que a máquina está ligada e envia a lista do que há nela (programas, serviços, disco, rede, ID do AnyDesk). **Não tem ações remotas, nem leitura de saúde, nem atalho "Abrir chamado".** Para atender essa máquina, use o AnyDesk. Na lista do cliente ela aparece com a marca "Windows antigo", e a ficha avisa que o agente é o legado.

> **Importante: este agente ainda não foi provado em um Windows 7 de verdade.** Foi construído e conferido no Windows 11. A primeira instalação deve ser numa **única** máquina da própria loja, com AnyDesk à mão, antes de qualquer cliente. Se algo falhar, rode o `REMOVER.bat` e mande o arquivo `agente.log` (e o `cybertec-instalador.log` da pasta temporária) para o David.

## 1. O que você precisa ter em mãos

| O quê | De onde vem |
| --- | --- |
| A pasta do kit (`INSTALAR.bat`, `agente-legado-amd64.exe`, `agente-legado-386.exe`) | Do pen drive do gestor. |
| A **soma de conferência** de cada arquivo | **Do gestor, por um caminho diferente do pen drive** (ligação ou mensagem direta). |
| O **código** | Código de implantação do cliente (`IMPL-…`, gerado na página do cliente) ou código de instalação de 16 letras (gerado na ficha da máquina). |
| Uma conta de **administrador** | O cliente ou a TI dele. |

## 2. Requisitos do Windows

- Windows 7 com o **Service Pack 1**, ou Server 2008 R2.
- A máquina precisa falar **TLS 1.2** com o servidor. O agente traz o próprio TLS, então isso não depende do Windows; o que pode faltar num Windows 7 sem atualização é a lista de certificados raiz, e o agente tem uma pequena reserva embutida para isso (nunca desliga a verificação do certificado).
- Internet liberada para o endereço do servidor, na porta 443.

## 3. Instalar

1. Copie a pasta do kit para a máquina (ou rode do pen drive).
2. Clique com o botão direito em `INSTALAR.bat` e escolha **Executar como administrador**.
3. O instalador escolhe sozinho o programa de 32 ou de 64 bits, confere a soma de conferência e pergunta o código.
4. Digite o código. A máquina aparece na página do cliente (com o código de implantação, em "Máquinas aguardando aprovação": confira o nome e clique em **Aprovar**).

Para ver a situação depois, abra o Prompt de Comando como administrador e rode:

```text
"C:\Program Files\Cybertec\Agente\agente.exe" status
```

As linhas que importam são **"Serviço:"** (deve dizer "em execução"), **"Último inventário enviado:"** e, se houve falha de rede, **"Inventários esperando na fila para entregar:"** e **"Inventário: ainda não enviado (último resultado:"**.

### Códigos que aparecem na tela

O número depois do traço (o `N` da tabela) é do Windows: informe-o junto com a palavra. Quando você instala ou atualiza, em todos os casos abaixo **exceto `registro`**, o programa desfez o que tinha feito.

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
| `reinicio-N` | Configurando o reinício automático do serviço | Permissão |
| `pasta_dados-N` | Criando a pasta de dados | Permissão ou disco cheio |
| `protege_dados-N` | Protegendo a pasta de dados | Permissão |
| `gravar_endereco-N` | Gravando o endereço do servidor | Permissão ou disco cheio |
| `iniciar-N` | Iniciando o serviço | Antivírus ou configuração do Windows |
| `parar-N` | Parando o serviço antigo para atualizar | Serviço travado: reiniciar o computador costuma resolver |
| `nao_subiu` | Esperando o serviço atualizado ligar | O programa antigo voltou sozinho; pode ser antivírus |
| `apagar_antigo-N` | Apagando a instalação antiga ("começar do zero") | Arquivo em uso: reinicie o computador e tente de novo |
| `instalar` | Instalando (falha que o programa não soube nomear) | Avise o gestor com a foto da tela |
| `registro` | Registrando a máquina | Internet do cliente ou endereço do servidor; o programa **ficou instalado** |

## 4. Remover

`REMOVER.bat` como administrador. Ele tira o serviço, o atualizador e os dados do agente. Se a pasta do programa só sumir no próximo reinício, é normal.

**Para o suporte, o arquivo de detalhes.** O detalhe técnico de uma falha da instalação fica no arquivo `cybertec-instalador.log`, na pasta temporária do Windows (`%TEMP%`).
