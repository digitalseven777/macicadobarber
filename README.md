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

## Pagamento de sinal via Mercado Pago

O formulário inicia uma reserva temporária e encaminha o cliente ao Checkout Pro para pagar 50% do preço atual do serviço. O agendamento só fica ativo depois que o backend consulta o pagamento no Mercado Pago e recebe status aprovado. Reservas sem pagamento expiram após 20 minutos. O cliente precisa aceitar no formulário a regra de não estorno em caso de não comparecimento.

Para ativar em produção:

1. Configure no ambiente Vercel `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_MODE=production`, `MERCADOPAGO_WEBHOOK_SECRET`, `FRONTEND_URL`, `FRONTEND_ORIGINS`, `PUBLIC_API_URL`, `API_BASE_PATH=/api` e `FIREBASE_SERVICE_ACCOUNT_JSON` com credencial Firebase Admin via Secret Manager. Não coloque chaves privadas em arquivos versionados.
2. As dependências da função Vercel são declaradas no `package.json` da raiz; o pacote de desenvolvimento local do backend permanece em `backend/package.json`.
3. Publique o projeto na Vercel e configure o Mercado Pago para enviar notificações de pagamento ao endpoint `/api/pagamentos/webhook`; copie o segredo de assinatura do webhook para `MERCADOPAGO_WEBHOOK_SECRET`.
4. O frontend usa por padrão a API do mesmo domínio (`/api`). Para outra origem, defina `window.BARBERAGENDA_API_URL` antes de carregar `js/agendamento.js`.

Sem essas configurações, o backend responde que o pagamento não está disponível e nenhum agendamento é marcado como confirmado. O `.gitignore` exclui arquivos `.env`, chaves privadas e arquivos de conta de serviço; exemplos sem segredos podem permanecer versionados. O fluxo legado `POST /agendamentos` permanece disponível sem alterações.
