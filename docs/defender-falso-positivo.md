# Windows Defender acusando o `agente.exe` (falso positivo)

Estado em 2026-11-21. O 0.26.0 foi removido pelo Defender na máquina de vendas (`Trojan:Win32/Bearfoos.A!ml`). O 0.25.0 e os anteriores não foram.

## O que é

`!ml` é veredito do **classificador de nuvem** do Defender (aprendizado de máquina), não uma assinatura de vírus. Os relatos públicos (projetos em Go, jogos, ferramentas de linha de comando) mostram o mesmo padrão: executável **sem assinatura digital**, **pouco visto no mundo** e **recém-baixado da internet** (com a marca da internet no arquivo) cai no "parece um instalador de outro programa". O código do agente não é o motivo: o fonte não foi marcado em lugar nenhum, e compilar o mesmo código localmente costuma passar.

Prova local (2026-11-21): o build oficial do 0.27.0 e uma variante com símbolos foram escaneados **neste PC** (nuvem ligada, `MAPSReporting` 2) e **não foram acusados**. Isso confirma que a detecção depende da reputação do arquivo na máquina, não de um trecho do código. Não dá para descobrir "o trecho culpado" sem uma máquina que acuse, e mudar o código às cegas não resolve.

## Como resolver (da menor para a maior durabilidade)

1. **Enviar o arquivo à Microsoft como falso positivo** (grátis, um por versão). Vale **para aquele hash**: cada versão nova precisa de novo envio, então envie o arquivo **que vai ser publicado**, depois de a versão estar definida.
   - Portal: <https://www.microsoft.com/wdsi/filesubmission> (entrar com conta Microsoft; escolher "Software developer"; "Incorrectly detected as malware/malicious").
   - Informar: o nome da detecção (`Trojan:Win32/Bearfoos.A!ml`), o SHA-256, que é o agente de inventário e suporte remoto da Cybertec Informática, e o endereço do sistema.
   - A resposta costuma sair em 1 a 3 dias úteis, e a detecção é retirada para o hash enviado.
   - O envio **publica o arquivo** para a Microsoft: só o David faz, com a conta dele.
2. **Assinar o `agente.exe` com certificado de assinatura de código** (a saída durável). O certificado dá identidade ao fabricante e a reputação passa de uma versão para outra (o certificado EV tem reputação imediata; o comum vai ganhando com o uso).
   - Precisa de um certificado de **assinatura de código** emitido para a empresa (CNPJ). Desde 2023 a chave fica em dispositivo (token USB ou serviço de nuvem do emissor). Custo típico: algumas centenas de dólares por ano. Autoridades que vendem no Brasil: Sectigo, DigiCert, SSL.com (revendedores locais também).
   - O **Azure Artifact Signing** (antigo Trusted Signing) é mais barato, mas a validação de identidade só aceita empresas dos EUA, Canadá, União Europeia e Reino Unido: **provavelmente não serve para uma empresa brasileira** (conferir no portal da Azure antes de contar com ele).
   - Depois de comprar: assinar o executável com `signtool` **antes** de gerar o manifesto assinado do agente (o hash do manifesto é do arquivo já assinado). A assinatura do manifesto do agente (Ed25519) continua sendo a que o agente confere nas atualizações; a assinatura do Windows serve só à reputação.
3. **Exclusão no Defender da máquina** (só como remendo, e só por decisão do David): por **caminho exato do arquivo** (`C:\Program Files\...\agente.exe`), nunca pela pasta inteira nem por extensão, e nunca em máquina de hospital ou escritório de advocacia sem o aval do cliente, porque reduz a proteção dele. O instalador **não** faz isso sozinho.

## O que ajuda enquanto não há certificado

- **Atualização automática**: o agente baixa a atualização pelo próprio programa, sem a marca da internet que o navegador põe. O problema aparece quando o `.exe` ou o `.zip` é baixado pelo navegador e copiado à mão (kit de instalação, pendrive).
- Para o kit: confira o SHA-256 do `agente.exe` antes de usar (o `instalar.ps1` já confere) e, se o Defender barrar **na hora de copiar**, faça a exclusão do caminho exato **uma vez** (item 3) ou instale por um computador que já recebeu o arquivo pela atualização.
- Nunca desligue a proteção em tempo real.

## Hash do 0.27.0 (build oficial de 2026-11-21, `node scripts/agente.mjs build`)

`34ab9b638ecb48eb9091a8450c1c3613db9c4edf261ec92f935365fe5242430c`

Este hash **vai mudar** em qualquer novo build. Se for enviar à Microsoft, envie o arquivo que for publicado e anote o hash final aqui.
