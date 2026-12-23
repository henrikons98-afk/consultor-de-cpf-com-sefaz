# cpf-consulta

Sistema interno para fichas de clientes e controle de cheques. Exige login.

    npm run usuario -- maria   # cria o usuário ou troca a senha
    npm start                  # http://localhost:3000
    npm test

Requer Node 22.13+, sem dependências.

- **Cheques:** emitente (CPF ou CNPJ), valor, data e situação. Avisa quando o
  emitente já teve cheque devolvido **registrado neste sistema**.
- **Clientes:** fichas com dados de contato e observações.
- **CNPJ (gratuito):** razão social, situação, telefone, atividade e endereço, pela
  [BrasilAPI](https://brasilapi.com.br). Consulte um por vez; não automatize em massa.
- **Consulta de CPF (opcional):** nome e situação do CPF pela API do Serpro.
  Preencha `.env` a partir de `.env.example`. Exige data de nascimento, motivo e
  confirmação de base legal; cada tentativa fica no histórico.

## Limites

CPF regular não significa cheque com fundos. O sistema não consulta Serasa, SPC
nem o CCF; isso requer contrato com um birô de crédito.

A integração com o Serpro só foi testada com respostas simuladas. Confirme na
documentação a URL, o formato da data e os campos lidos em `serpro.js`.

## Dados pessoais

Tudo fica em `dados.db`, sem criptografia própria: use disco criptografado, faça
backup e nunca envie esse arquivo ao GitHub. Todo usuário vê e altera todos os
registros. Para acesso pela rede, use HTTPS e `HTTPS=1`.
