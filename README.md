# Sistema de Agendamento - BarberAgenda

Sistema completo de agendamento online para barbearias, com painel administrativo protegido por senha.

## Tecnologias Utilizadas

Frontend
- HTML5
- CSS3
- JavaScript Vanilla
- Firebase (Firestore)

## Estrutura do Projeto

barberagenda/
|-- index.html
|-- agendar.html
|-- admin.html
|-- privacidade.html
|-- css/style.css
|-- js/agendamento.js
|-- js/admin.js
|-- js/firebase.js
|
|-- README.md

## Instalação e Configuração (local)

1. Abra o projeto
   Opção A: Live Server no VSCode
   Opção B: Servidor simples
   cd .
   npx http-server -p 8000

Acesse: http://localhost:8000

## Acesso ao Admin

Abra admin.html e faça login com:
- Usuário: admin
- Senha: danmacicado

## Observações

- O painel admin agora é protegido por login simples no frontend.
- Os agendamentos são gravados no Firebase Firestore.

## Pagamento de sinal via PagBank

O agendamento é gravado no Firestore antes da tentativa de cobrança. O PagBank é usado somente para criar o checkout hospedado do sinal de 50%; o app não armazena nem processa dados de cartão. Quando o PagBank está indisponível ou ainda não foi configurado, o horário continua reservado por até 20 minutos como `aguardando_pagamento`, e a página orienta o cliente a falar com a barbearia. O agendamento só passa para `ativo` após webhook válido indicando pagamento `PAID` pelo valor esperado. A aplicação continua servindo as páginas, horários e consultas sem credenciais PagBank; para proteger o token, a criação do checkout e a confirmação assinada passam pela função backend da Vercel.

### Configuração na Vercel

Em **Project → Settings → Environment Variables**, configure as variáveis abaixo para Production (e Preview, se for testar):

- `PAGBANK_TOKEN`: token de autenticação PagBank. Produção é gerado na conta PagBank em **Vendas → Integrações → Gerar Token**; sandbox usa o token do Portal do Desenvolvedor.
- `PAGBANK_MODE`: `production` ou `sandbox`.
- `PAGBANK_WEBHOOK_PUBLIC_KEY`: chave pública Base64 de webhook, criada/consultada em `/public-keys` (produção: `https://api.pagseguro.com`; sandbox: `https://sandbox.api.pagseguro.com`) com `type=webhook` e token do mesmo ambiente.
- `FRONTEND_URL`: URL HTTPS do site, por exemplo `https://seu-dominio.vercel.app`.
- `FRONTEND_ORIGINS`: origens permitidas, separadas por vírgula.
- `PUBLIC_API_URL`: URL pública HTTPS do projeto.
- `API_BASE_PATH`: `/api` na Vercel.
- `FIREBASE_SERVICE_ACCOUNT_JSON`: credencial Firebase Admin em formato JSON, armazenada somente como variável secreta.

`PAGBANK_TOKEN` e `PAGBANK_WEBHOOK_PUBLIC_KEY` ficam somente no backend. Não os inclua em arquivos frontend ou commit. Salve as variáveis e faça **Redeploy** para aplicar as mudanças.

O endpoint de retorno/notificação enviado em cada checkout é `https://SEU-DOMINIO/api/pagamentos/webhook`; não é necessário cadastrar webhook global na conta. O endpoint recebe assinaturas `x-payload-signature` e valida o corpo bruto com a chave pública PagBank. O retorno do navegador nunca é tratado como prova de pagamento.

Para testes, use credenciais sandbox em `PAGBANK_MODE=sandbox` e um Preview. A API de produção exige liberação/homologação PagBank; depois da aprovação, use token e chave pública de produção e `PAGBANK_MODE=production`. Dependências da função Vercel estão no `package.json` raiz. O frontend usa a função no mesmo domínio (`/api`); `window.BARBERAGENDA_API_URL` permite apontar para outra origem quando necessário. O `.gitignore` exclui arquivos `.env`, chaves privadas e contas de serviço.
