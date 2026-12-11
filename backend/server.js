// server.js
// Servidor principal da aplicação - API REST

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { URL } = require('url');
const admin = require('firebase-admin');
const {
  criarAgendamento,
  listarAgendamentos,
  buscarHorariosOcupados
} = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;
const limiteRequisicoes = new Map();

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_TOKEN_TTL_MINUTES = parseInt(process.env.ADMIN_TOKEN_TTL_MINUTES || '1440', 10);
const adminTokens = new Map();

const pagbankToken = process.env.PAGBANK_TOKEN || '';
const pagbankMode = process.env.PAGBANK_MODE || 'production';
const pagbankWebhookPublicKey = process.env.PAGBANK_WEBHOOK_PUBLIC_KEY || '';
const frontendUrl = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
const publicApiUrl = (process.env.PUBLIC_API_URL || '').replace(/\/$/, '');
const apiBasePath = process.env.API_BASE_PATH || '';
const allowedOrigins = new Set((process.env.FRONTEND_ORIGINS || frontendUrl).split(',').map(value => value.trim()).filter(Boolean));
const firebaseServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
const firebaseAdminCredentialConfigured = Boolean(firebaseServiceAccount || process.env.GOOGLE_APPLICATION_CREDENTIALS);
let firestore = null;
if (firebaseServiceAccount) {
  try {
    const serviceAccount = JSON.parse(firebaseServiceAccount);
    if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
    firestore = admin.firestore();
  } catch (erro) {
    console.error('FIREBASE_SERVICE_ACCOUNT_JSON inválido:', erro.message);
  }
} else {
  try {
    if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.applicationDefault() });
    firestore = admin.firestore();
  } catch (erro) {
    console.warn('Firebase Admin não configurado via ambiente/identidade da plataforma.');
  }
}

// ==================== MIDDLEWARES ====================

// Permite requisições de qualquer origem (frontend)
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  maxAge: 600
}));

// Permite receber JSON no body das requisições
app.use(express.json({ verify: (req, _res, buffer) => { req.rawBody = Buffer.from(buffer); } }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

function exigirHttps(urlString, nome) {
  try {
    const url = new URL(urlString);
    if (url.protocol !== 'https:') throw new Error();
    return url.origin;
  } catch (_) {
    throw new Error(`${nome} precisa ser uma URL HTTPS válida.`);
  }
}

function validarAssinaturaWebhook(req) {
  if (!pagbankWebhookPublicKey || !Buffer.isBuffer(req.rawBody)) return false;
  const valores = req.headers['x-payload-signature'];
  const assinaturas = (Array.isArray(valores) ? valores : String(valores || '').split(','))
    .map(valor => valor.trim()).filter(Boolean);
  if (!assinaturas.length) return false;
  try {
    const linhas = pagbankWebhookPublicKey.match(/.{1,64}/g) || [];
    const chave = `-----BEGIN PUBLIC KEY-----\n${linhas.join('\n')}\n-----END PUBLIC KEY-----`;
    return assinaturas.some(assinatura => {
      try { return crypto.verify('sha256', req.rawBody, chave, Buffer.from(assinatura, 'base64')); }
      catch (_) { return false; }
    });
  } catch (_) { return false; }
}

function limitarRequisicoes({ maximo, janelaMs }) {
  return (req, res, next) => {
    const chave = `${req.ip}:${req.path}`;
    const agora = Date.now();
    const atual = limiteRequisicoes.get(chave);
    if (!atual || agora - atual.inicio >= janelaMs) {
      limiteRequisicoes.set(chave, { inicio: agora, total: 1 });
      return next();
    }
    atual.total += 1;
    if (atual.total > maximo) return res.status(429).json({ mensagem: 'Muitas tentativas. Aguarde um pouco e tente novamente.' });
    return next();
  };
}
setInterval(() => {
  const agora = Date.now();
  for (const [chave, valor] of limiteRequisicoes) if (agora - valor.inicio > 15 * 60 * 1000) limiteRequisicoes.delete(chave);
}, 5 * 60 * 1000).unref();

// Log de todas as requisições recebidas
app.use((req, res, next) => {
  console.log(`${req.method} ${req.url} - ${new Date().toLocaleString('pt-BR')}`);
  next();
});

// ==================== AUTH ADMIN ====================

function emitirTokenAdmin() {
  const token = crypto.randomBytes(24).toString('hex');
  const expiraEm = Date.now() + ADMIN_TOKEN_TTL_MINUTES * 60 * 1000;
  adminTokens.set(token, expiraEm);
  return token;
}

function tokenAdminValido(token) {
  if (!token) return false;
  const expiraEm = adminTokens.get(token);
  if (!expiraEm) return false;
  if (Date.now() > expiraEm) {
    adminTokens.delete(token);
    return false;
  }
  return true;
}

function requireAdminAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  let token = '';

  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  }

  if (!token) {
    token = req.headers['x-admin-token'] || '';
  }

  if (!tokenAdminValido(token)) {
    return res.status(401).json({
      erro: 'Não autorizado',
      mensagem: 'Token inválido ou expirado.'
    });
  }

  return next();
}

// ==================== ROTAS DA API ====================

/**
 * GET /
 * Rota de teste para verificar se a API está rodando
 */
app.get('/', (req, res) => {
  res.json({
    mensagem: 'API de Agendamento - BarberAgenda',
    versao: '1.1.0',
    status: 'online'
  });
});

/**
 * POST /admin/login
 * Body: { password }
 */
app.post('/admin/login', (req, res) => {
  const { password } = req.body || {};

  if (!ADMIN_PASSWORD) {
    return res.status(500).json({
      erro: 'Senha admin não configurada',
      mensagem: 'Defina ADMIN_PASSWORD no ambiente do servidor.'
    });
  }

  if (!password || password !== ADMIN_PASSWORD) {
    return res.status(401).json({
      erro: 'Senha inválida',
      mensagem: 'A senha informada está incorreta.'
    });
  }

  const token = emitirTokenAdmin();

  return res.json({
    token,
    expiresInMinutes: ADMIN_TOKEN_TTL_MINUTES
  });
});

// A reserva fica no Firestore; o PagBank é chamado apenas para criar a cobrança hospedada.
app.post('/pagamentos/checkout', limitarRequisicoes({ maximo: 10, janelaMs: 10 * 60 * 1000 }), async (req, res) => {
  let slotRef;
  let agendamentoRef;
  let reservaId;
  try {
    const configuracoesAusentes = [];
    if (!frontendUrl) configuracoesAusentes.push('FRONTEND_URL');
    if (!publicApiUrl) configuracoesAusentes.push('PUBLIC_API_URL');
    if (!firestore || !firebaseAdminCredentialConfigured) configuracoesAusentes.push('FIREBASE_SERVICE_ACCOUNT_JSON');
    if (configuracoesAusentes.length) {
      return res.status(503).json({
        mensagem: `Pagamento ainda não configurado. Verifique na Vercel: ${configuracoesAusentes.join(', ')}.`,
        configuracoesAusentes
      });
    }
    exigirHttps(frontendUrl, 'FRONTEND_URL');
    exigirHttps(publicApiUrl, 'PUBLIC_API_URL');
    const { nome, whatsapp, servico, data, horario } = req.body || {};
    if (typeof nome !== 'string' || nome.trim().length < 2 || nome.trim().length > 100 || typeof whatsapp !== 'string' || whatsapp.replace(/\D/g, '').length < 10 || whatsapp.replace(/\D/g, '').length > 13 || typeof servico !== 'string' || servico.length > 100 || !/^\d{4}-\d{2}-\d{2}$/.test(data || '') || !/^\d{2}:\d{2}$/.test(horario || '')) {
      return res.status(400).json({ mensagem: 'Confira os dados do agendamento.' });
    }
    const dataSolicitada = new Date(`${data}T00:00:00.000Z`);
    if (Number.isNaN(dataSolicitada.getTime()) || dataSolicitada.toISOString().slice(0, 10) !== data) return res.status(400).json({ mensagem: 'Data inválida.' });
    const [hora, minuto] = horario.split(':').map(Number);
    if (hora > 23 || minuto > 59) return res.status(400).json({ mensagem: 'Horário inválido.' });

    const servicosSnap = await firestore.doc('config/barbearia').get();
    const itemServico = (servicosSnap.data()?.servicos || []).find(item => item.nome === servico);
    const preco = Number(itemServico?.preco);
    const valorCentavos = Math.round(preco * 50);
    if (!itemServico || !Number.isFinite(preco) || valorCentavos < 100) {
      return res.status(400).json({ mensagem: 'Serviço inválido ou valor não configurado.' });
    }

    slotRef = firestore.collection('reservas_pagamento').doc(`${data}_${horario.replace(':', '-')}`);
    agendamentoRef = firestore.collection('agendamentos').doc();
    reservaId = crypto.randomUUID();
    const expiraEm = new Date(Date.now() + 20 * 60 * 1000);
    await firestore.runTransaction(async tx => {
      // A deterministic document per date/time is the concurrency lock. Every
      // competing reservation reads and writes this same document, so Firestore
      // retries one transaction after the other commits.
      const slot = await tx.get(slotRef);
      const slotData = slot.data() || {};
      if (slot.exists) {
        if (slotData.permanente) throw new Error('HORARIO_OCUPADO');
        const expiraEmSlot = slotData.expira_em?.toDate?.() || new Date(slotData.expira_em);
        if (!(expiraEmSlot instanceof Date) || Number.isNaN(expiraEmSlot.getTime()) || expiraEmSlot > new Date()) {
          throw new Error('HORARIO_OCUPADO');
        }
      }
      const existentes = await tx.get(firestore.collection('agendamentos').where('data', '==', data).where('horario', '==', horario));
      let ocupado = false;
      existentes.docs.forEach(item => {
        const existente = item.data();
        if (['cancelado', 'remarcado', 'pagamento_nao_aprovado', 'pagamento_expirado', 'pagamento_aprovado_sem_horario'].includes(existente.status)) return;
        if (existente.status === 'aguardando_pagamento') {
          const expiraEmExistente = existente.reserva_expira_em?.toDate?.() || new Date(existente.reserva_expira_em);
          if (expiraEmExistente instanceof Date && !Number.isNaN(expiraEmExistente.getTime()) && expiraEmExistente <= new Date()) {
            tx.update(item.ref, { status: 'pagamento_expirado' });
            return;
          }
        }
        ocupado = true;
      });
      if (ocupado) throw new Error('HORARIO_OCUPADO');
      // Replace stale slot records left by cancelled or expired reservations.
      tx.set(slotRef, { reserva_id: reservaId, expira_em: expiraEm });
      tx.set(agendamentoRef, {
        cliente_nome: String(nome).trim(), cliente_whatsapp: String(whatsapp).trim(),
        servico, servico_preco: preco, valor_entrada: valorCentavos / 100,
        data, horario, status: 'aguardando_pagamento', reserva_id: reservaId,
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        reserva_expira_em: expiraEm
      });
    });

    if (!pagbankToken || !pagbankWebhookPublicKey || !['production', 'sandbox'].includes(pagbankMode)) {
      const faltantes = [!pagbankToken && 'PAGBANK_TOKEN', !pagbankWebhookPublicKey && 'PAGBANK_WEBHOOK_PUBLIC_KEY', !['production', 'sandbox'].includes(pagbankMode) && 'PAGBANK_MODE válido (production ou sandbox)'].filter(Boolean);
      await agendamentoRef.update({ pagamento_status: 'cobranca_indisponivel' });
      return res.json({ reservaId, cobrancaIndisponivel: true, mensagem: `Reserva registrada. Configure no ambiente Vercel: ${faltantes.join(', ')}.` });
    }

    const apiUrl = pagbankMode === 'sandbox' ? 'https://sandbox.api.pagseguro.com/checkouts' : 'https://api.pagseguro.com/checkouts';
    const redirectUrl = `${frontendUrl}/agendar.html?pagamento=retorno&reserva=${encodeURIComponent(reservaId)}`;
    const payload = {
      reference_id: reservaId,
      items: [{ reference_id: `sinal-${reservaId}`, name: `Sinal 50% - ${servico}`.slice(0, 100), quantity: 1, unit_amount: valorCentavos }],
      customer_modifiable: true,
      redirect_url: redirectUrl,
      return_url: redirectUrl,
      notification_urls: [`${publicApiUrl}${apiBasePath}/pagamentos/webhook`],
      payment_notification_urls: [`${publicApiUrl}${apiBasePath}/pagamentos/webhook`]
    };
    const pagbankResponse = await fetch(apiUrl, {
      method: 'POST', headers: { Authorization: `Bearer ${pagbankToken}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload)
    });
    const pagbankData = await pagbankResponse.json().catch(() => ({}));
    const checkoutUrl = pagbankData.links?.find(link => link.rel === 'PAY')?.href;
    if (!pagbankResponse.ok || !checkoutUrl) {
      console.error('PagBank recusou criação do checkout:', pagbankResponse.status, JSON.stringify(pagbankData).slice(0, 1000));
      throw new Error('Falha ao criar checkout no PagBank.');
    }
    const checkoutHost = new URL(checkoutUrl).hostname;
    if (!(checkoutHost === 'pagamento.pagbank.com.br' || checkoutHost.endsWith('.pagbank.com.br') || checkoutHost.endsWith('.pagseguro.uol.com.br'))) throw new Error('URL de checkout inesperada do PagBank.');
    await agendamentoRef.update({ pagamento_checkout_id: pagbankData.id, pagamento_provedor: 'pagbank' });
    return res.json({ checkoutUrl });
  } catch (erro) {
    if (agendamentoRef && reservaId && firestore) {
      try {
        await agendamentoRef.update({ pagamento_status: 'cobranca_indisponivel' });
        console.error('Reserva mantida sem checkout PagBank:', erro.message);
        return res.json({ reservaId, cobrancaIndisponivel: true, mensagem: 'Reserva registrada, mas não foi possível abrir a cobrança PagBank. Entre em contato com a barbearia.' });
      } catch (registroErro) { console.error('Não foi possível atualizar status da cobrança:', registroErro.message); }
    }
    if (slotRef && reservaId && firestore) {
      try {
        await firestore.runTransaction(async tx => {
          const slot = await tx.get(slotRef);
          if (slot.exists && slot.data().reserva_id === reservaId) tx.delete(slotRef);
          if (agendamentoRef) tx.delete(agendamentoRef);
        });
      } catch (limpezaErro) { console.error('Falha ao remover reserva incompleta:', limpezaErro.message); }
    }
    if (erro.message === 'HORARIO_OCUPADO') return res.status(409).json({ mensagem: 'Este horário já está reservado. Escolha outro.' });
    console.error('Erro ao criar checkout:', erro);
    return res.status(500).json({ mensagem: 'Não foi possível iniciar o pagamento.' });
  }
});

// Recebe eventos assinados pelo PagBank e confirma somente cobrança paga e do valor esperado.
app.post('/pagamentos/webhook', async (req, res) => {
  try {
    if (!validarAssinaturaWebhook(req)) return res.sendStatus(401);
    const event = req.body;
    if (!event || !firestore) return res.sendStatus(200);
    const charge = event.charges?.[0];
    const reservaId = event.reference_id;
    if (!reservaId) return res.sendStatus(200);
    const snap = await firestore.collection('agendamentos').where('reserva_id', '==', reservaId).limit(1).get();
    if (snap.empty) return res.sendStatus(200);
    const ref = snap.docs[0].ref;
    const reserva = snap.docs[0].data();
    const expected = Math.round(Number(reserva.valor_entrada) * 100);
    const status = String(charge?.status || event.status || '').toUpperCase();
    const valorPago = Number(charge?.amount?.value);
    const paymentId = charge?.id || event.id;
    if (status === 'PAID' && valorPago === expected && charge?.amount?.currency === 'BRL') {
      const slotRef = firestore.collection('reservas_pagamento').doc(`${reserva.data}_${reserva.horario.replace(':', '-')}`);
      await firestore.runTransaction(async tx => {
        const atual = await tx.get(ref);
        const slot = await tx.get(slotRef);
        if (!atual.exists) return;
        if (atual.data().status !== 'aguardando_pagamento' || atual.data().reserva_expira_em?.toDate?.() <= new Date()) {
          if (['pagamento_expirado', 'pagamento_nao_aprovado'].includes(atual.data().status)) {
            tx.update(ref, { status: 'pagamento_aprovado_sem_horario', pagamento_status: 'aprovado', pagamento_id: String(paymentId) });
          }
          return;
        }
        if (slot.exists && slot.data().reserva_id !== reservaId && slot.data().permanente) {
          tx.update(ref, { status: 'pagamento_aprovado_sem_horario', pagamento_status: 'aprovado', pagamento_id: String(paymentId) });
          return;
        }
        tx.update(ref, { status: 'ativo', pagamento_status: 'aprovado', pagamento_id: String(paymentId), pagamento_aprovado_em: admin.firestore.FieldValue.serverTimestamp() });
        tx.set(slotRef, { reserva_id: reservaId, permanente: true });
      });
    } else if (['DECLINED', 'CANCELED'].includes(status)) {
      const slotRef = firestore.collection('reservas_pagamento').doc(`${reserva.data}_${reserva.horario.replace(':', '-')}`);
      await firestore.runTransaction(async tx => {
        const atual = await tx.get(ref);
        const slot = await tx.get(slotRef);
        if (atual.exists && atual.data().status === 'aguardando_pagamento') tx.update(ref, { status: 'pagamento_nao_aprovado', pagamento_status: status.toLowerCase(), pagamento_id: String(paymentId) });
        if (slot.exists && slot.data().reserva_id === reservaId) tx.delete(slotRef);
      });
    }
    return res.sendStatus(200);
  } catch (erro) {
    console.error('Erro no webhook PagBank:', erro);
    return res.sendStatus(200);
  }
});

app.get('/pagamentos/status/:reservaId', async (req, res) => {
  if (!firestore) return res.status(503).json({ status: 'indisponivel' });
  const reservaId = String(req.params.reservaId || '');
  if (!/^[0-9a-f-]{36}$/i.test(reservaId)) return res.status(400).json({ status: 'id_invalido' });
  try {
    const snap = await firestore.collection('agendamentos').where('reserva_id', '==', reservaId).limit(1).get();
    if (snap.empty) return res.status(404).json({ status: 'nao_encontrado' });
    return res.json({ status: snap.docs[0].data().status || 'desconhecido' });
  } catch (erro) {
    console.error('Erro ao consultar status da reserva:', erro.message);
    return res.status(500).json({ status: 'erro' });
  }
});

setInterval(async () => {
  if (!firestore) return;
  try {
    const expiradas = await firestore.collection('agendamentos')
      .where('status', '==', 'aguardando_pagamento')
      .where('reserva_expira_em', '<=', new Date()).get();
    for (const item of expiradas.docs) {
      const reserva = item.data();
      const slotRef = firestore.collection('reservas_pagamento').doc(`${reserva.data}_${reserva.horario.replace(':', '-')}`);
      await firestore.runTransaction(async tx => {
        const atual = await tx.get(item.ref);
        const slot = await tx.get(slotRef);
        if (atual.exists && atual.data().status === 'aguardando_pagamento' && atual.data().reserva_expira_em?.toDate?.() <= new Date()) {
          tx.update(item.ref, { status: 'pagamento_expirado' });
          if (slot.exists && slot.data().reserva_id === reserva.reserva_id) tx.delete(slotRef);
        }
      });
    }
  } catch (erro) {
    console.error('Erro ao liberar reservas de pagamento expiradas:', erro.message);
  }
}, 60 * 1000).unref();

/**
 * POST /agendamentos
 * Cria um novo agendamento
 * Body: { nome, whatsapp, servico, data, horario }
 */
app.post('/agendamentos', async (req, res) => {
  try {
    const { nome, whatsapp, servico, data, horario } = req.body;

    // Validação: verifica se todos os campos foram enviados
    if (!nome || !whatsapp || !servico || !data || !horario) {
      return res.status(400).json({
        erro: 'Todos os campos são obrigatórios',
        camposObrigatorios: ['nome', 'whatsapp', 'servico', 'data', 'horario']
      });
    }

    // Verifica se o horário já está ocupado naquela data
    const horariosOcupados = await buscarHorariosOcupados(data);
    if (horariosOcupados.includes(horario)) {
      return res.status(409).json({
        erro: 'Horário indisponível',
        mensagem: 'Este horário já está ocupado. Por favor, escolha outro.'
      });
    }

    // Cria o agendamento no banco de dados
    const novoAgendamento = await criarAgendamento(req.body);

    console.log('✅ Novo agendamento criado:', novoAgendamento);

    // Retorna sucesso com status 201 (Created)
    res.status(201).json({
      mensagem: 'Agendamento realizado com sucesso!',
      agendamento: novoAgendamento
    });

  } catch (erro) {
    console.error('❌ Erro ao criar agendamento:', erro);
    res.status(500).json({
      erro: 'Erro interno do servidor',
      mensagem: 'Não foi possível criar o agendamento. Tente novamente.'
    });
  }
});

/**
 * GET /agendamentos
 * Lista todos os agendamentos (ADMIN)
 */
app.get('/agendamentos', requireAdminAuth, async (req, res) => {
  try {
    const agendamentos = await listarAgendamentos();

    res.json({
      total: agendamentos.length,
      agendamentos: agendamentos
    });

  } catch (erro) {
    console.error('❌ Erro ao listar agendamentos:', erro);
    res.status(500).json({
      erro: 'Erro interno do servidor',
      mensagem: 'Não foi possível listar os agendamentos.'
    });
  }
});

/**
 * GET /agendamentos/horarios-ocupados/:data
 * Retorna os horários ocupados em uma data específica
 * Parâmetro: data no formato YYYY-MM-DD
 */
app.get('/agendamentos/horarios-ocupados/:data', async (req, res) => {
  try {
    const { data } = req.params;
    const horariosOcupados = await buscarHorariosOcupados(data);

    res.json({
      data: data,
      horariosOcupados: horariosOcupados
    });

  } catch (erro) {
    console.error('❌ Erro ao buscar horários ocupados:', erro);
    res.status(500).json({
      erro: 'Erro interno do servidor',
      mensagem: 'Não foi possível buscar os horários ocupados.'
    });
  }
});

// ==================== TRATAMENTO DE ERROS ====================

// Rota 404 - Rota não encontrada
app.use((req, res) => {
  res.status(404).json({
    erro: 'Rota não encontrada',
    mensagem: `A rota ${req.url} não existe nesta API.`
  });
});

// ==================== INICIA O SERVIDOR ====================

if (require.main === module) app.listen(PORT, () => {
  console.log(`
╔═════════════════════════════════════════════════════╗
║                                                     ║
║  🚀 Servidor rodando com sucesso!                   ║
║                                                     ║
║  📍 URL: http://localhost:${PORT}                     ║
║  📅 Data: ${new Date().toLocaleDateString('pt-BR')}                          ║
║  🕐 Hora: ${new Date().toLocaleTimeString('pt-BR')}                         ║
║                                                     ║
╚═════════════════════════════════════════════════════╝
  `);

  if (!ADMIN_PASSWORD) {
    console.warn('⚠️  ADMIN_PASSWORD não configurada. Defina no ambiente para proteger o admin.');
  }
});

module.exports = app;
