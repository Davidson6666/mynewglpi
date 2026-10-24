# Certificado de assinatura de código (A2): pesquisa para a cotação

> **Status (2026-10-24):** pesquisa só em fontes públicas. **Ninguém foi contatado e nada foi contratado.** Os preços abaixo vêm de blogs e revendedores, não dos emissores, e variam por promoção: **servem só para saber a ordem de grandeza.** A cotação de verdade (com CNPJ da loja) é com o David.

## O que a pesquisa encontrou

- **Faixa de preço por ano, de OV com assinatura na nuvem ou token:** Sectigo (via revendedor) de uns US$ 220 a US$ 400; DigiCert uns US$ 410 a US$ 440; SSL.com uns US$ 450 de lista (apareceu uma promoção muito mais baixa que precisa ser verificada); Certum, por um relato de blog, cerca de US$ 116 por ano num plano de 3 anos (não confirmado no site da Certum).
- **Chave em hardware é obrigatória** desde junho de 2023: ou token USB do emissor ou assinatura na nuvem (HSM). Não existe mais arquivo `.pfx` baixável. Para assinar no processo de build sem token físico, o plano na nuvem é o caminho (DigiCert KeyLocker, SSL.com eSigner, Sectigo com HSM na nuvem).
- **Serviço de assinatura da Microsoft (Artifact Signing, antes Trusted Signing), cerca de US$ 9,99 por mês:** a página da Microsoft lista organizações dos EUA, Canadá, União Europeia, Reino Unido, Austrália, Nova Zelândia, Japão, Coreia do Sul, Singapura, Suíça, Noruega e Israel. **O Brasil não aparece**; o endpoint "Brazil South" existe, mas é só uma região técnica, não uma regra de elegibilidade. **Provavelmente a loja não se qualifica**; confirmar na página atual da Microsoft antes de descartar.
- Não achei emissor brasileiro (ICP-Brasil) que o Windows aceite para assinatura de código; confirmar com o emissor antes de aceitar qualquer oferta nacional.

## O que o David precisa para pedir a cotação

CNPJ e contrato social da loja, um telefone e endereço verificáveis (a validação confere em fontes públicas), e quem será o representante que aprova o pedido. Pedir a **OV com assinatura na nuvem** (sem token físico), com prazo de validade, custo de renovação e se serve para assinar o instalador **e** o binário do agente. A validação da empresa é a parte lenta (dias a semanas).

## Fontes consultadas

- https://sslinsights.com/digicert-vs-sectigo-code-signing/
- https://sslinsights.com/best-code-signing-certificate-providers
- https://gabrielmoraru.com/obtaining-cheap-ev-ov-certificates-singing-your-application/
- https://learn.microsoft.com/azure/artifact-signing/quickstart
- https://learn.microsoft.com/en-us/answers/questions/2243504/trusted-signing-for-other-countries
