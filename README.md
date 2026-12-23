# consultor-de-cpf-com-sefaz

    npm start    # http://localhost:3000 (Node 22+, sem dependências)
    npm test

- **Sem configuração:** valida os dígitos e mostra a região fiscal, no navegador.
- **Com API oficial:** copie `.env.example` para `.env` e preencha com os dados do
  contrato Serpro. O formulário passa a oferecer nome e situação cadastral.

A integração só foi testada com respostas simuladas. Antes de publicar, confirme
na documentação do Serpro a URL, o formato da data e os campos `nome`,
`nascimento` e `situacao` (lidos em `serpro.js`).

A consulta exige data de nascimento e declaração do titular, tem limite por IP e
por dia, e não grava CPF. Para publicar: use HTTPS, política de privacidade (LGPD)
e um CAPTCHA. Os limites ficam em memória e valem para um único processo.
