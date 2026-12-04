// agendamento.js
// Lógica completa do formulário de agendamento

import { db } from './firebase.js';
import {
    collection,
    getDocs,
    query,
    where,
    doc,
    getDoc,
    setDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const API_PAGAMENTOS_URL = window.BARBERAGENDA_API_URL || `${window.location.origin}/api`;

const DEFAULT_CONFIG = {
    horario_inicio: '09:00',
    horario_fim: '18:30',
    intervalo_minutos: 30,
    dias_funcionamento: [1, 2, 3, 4, 5, 6],
    servicos: [
        { nome: 'Corte Tradicional', preco: 60 },
        { nome: 'Barba Completa', preco: 45 },
        { nome: 'Corte + Barba', preco: 95 },
        { nome: 'Degradê Premium', preco: 75 },
        { nome: 'Pigmentação de Barba', preco: 55 },
        { nome: 'Tratamento Capilar', preco: 50 }
    ]
};

let horarioSelecionado = null;
let horariosOcupados = [];
let configAtual = null;

// ==================== INICIALIZAÇÃO ====================

document.addEventListener('DOMContentLoaded', () => {
    configurarData();
    aplicarMascaraWhatsApp();
    configurarEventos();
    carregarConfiguracao();
    tratarRetornoPagamento();
});

async function tratarRetornoPagamento() {
    const parametros = new URLSearchParams(window.location.search);
    if (parametros.get('pagamento') !== 'retorno') return;
    const reservaId = parametros.get('reserva');
    const statusPagamento = document.getElementById('statusPagamento');
    if (!reservaId) {
        exibirMensagem('Retorno do checkout recebido. Consulte o agendamento pelo WhatsApp para confirmar o status.', 'sucesso');
        return;
    }
    statusPagamento.hidden = false;
    statusPagamento.textContent = 'Estamos confirmando o pagamento com o PagBank...';
    try {
        for (let tentativa = 0; tentativa < 6; tentativa += 1) {
            const resposta = await fetch(`${API_PAGAMENTOS_URL}/pagamentos/status?reservaId=${encodeURIComponent(reservaId)}`);
            const dados = await resposta.json();
            if (dados.status === 'ativo') {
                statusPagamento.textContent = 'Pagamento aprovado. Agendamento confirmado!';
                break;
            }
            if (['pagamento_nao_aprovado', 'pagamento_expirado', 'pagamento_aprovado_sem_horario'].includes(dados.status)) {
                statusPagamento.textContent = dados.status === 'pagamento_aprovado_sem_horario'
                    ? 'O pagamento foi aprovado, mas o horário ficou indisponível. Entre em contato com a barbearia para resolver.'
                    : 'O pagamento não foi confirmado. Consulte outro horário e tente novamente.';
                break;
            }
            statusPagamento.textContent = 'Pagamento ainda pendente. Aguarde a confirmação ou consulte novamente em instantes.';
            await new Promise(resolve => setTimeout(resolve, 2500));
        }
    } catch (_) {
        statusPagamento.textContent = 'Não foi possível consultar agora. Confirme o status com a barbearia antes de pagar novamente.';
    }
    parametros.delete('pagamento');
    parametros.delete('reserva');
    const novaUrl = `${window.location.pathname}${parametros.toString() ? `?${parametros}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', novaUrl);
}

// ==================== CONFIGURAÇÃO DA DATA ====================

/**
 * Define a data mínima como hoje e máxima como 30 dias à frente
 */
function configurarData() {
    const inputData = document.getElementById('data');
    const hoje = new Date();
    const dataMaxima = new Date();
    dataMaxima.setDate(hoje.getDate() + 30);
    
    // Formata datas para o formato YYYY-MM-DD
    inputData.min = formatarDataParaInput(hoje);
    inputData.max = formatarDataParaInput(dataMaxima);
}

/**
 * Converte Date para formato YYYY-MM-DD
 */
function formatarDataParaInput(data) {
    const ano = data.getFullYear();
    const mes = String(data.getMonth() + 1).padStart(2, '0');
    const dia = String(data.getDate()).padStart(2, '0');
    return `${ano}-${mes}-${dia}`;
}

// ==================== CONFIGURAÇÃO DINÂMICA ====================

async function carregarConfiguracao() {
    try {
        const ref = doc(db, 'config', 'barbearia');
        const snapshot = await getDoc(ref);
        if (!snapshot.exists()) {
            await setDoc(ref, DEFAULT_CONFIG);
            configAtual = { ...DEFAULT_CONFIG };
        } else {
            configAtual = { ...DEFAULT_CONFIG, ...snapshot.data() };
        }
    } catch (erro) {
        console.error('Erro ao carregar configuração:', erro);
        configAtual = { ...DEFAULT_CONFIG };
    }

    renderizarServicos();
}

function renderizarServicos() {
    const select = document.getElementById('servico');
    if (!select) return;

    select.innerHTML = '<option value="">Selecione um serviço</option>';
    const servicos = (configAtual && configAtual.servicos) ? configAtual.servicos : DEFAULT_CONFIG.servicos;

    servicos.forEach(servico => {
        const option = document.createElement('option');
        option.value = servico.nome;
        option.dataset.preco = String(servico.preco ?? 0);
        option.textContent = `${servico.nome} - ${formatarPreco(servico.preco)}`;
        select.appendChild(option);
    });
}

function formatarPreco(valor) {
    const numero = Number(valor ?? 0);
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(numero);
}

// ==================== MÁSCARA DE WHATSAPP ====================

/**
 * Aplica máscara no campo WhatsApp: (XX) XXXXX-XXXX
 */
function aplicarMascaraWhatsApp() {
    const inputWhatsApp = document.getElementById('whatsapp');
    
    inputWhatsApp.addEventListener('input', (e) => {
        let valor = e.target.value.replace(/\D/g, ''); // Remove não-numéricos
        
        if (valor.length > 0) {
            valor = valor.replace(/^(\d{2})(\d)/g, '($1) $2');
            valor = valor.replace(/(\d)(\d{4})$/, '$1-$2');
        }
        
        e.target.value = valor;
    });
}

// ==================== EVENTOS ====================

/**
 * Configura todos os event listeners
 */
function configurarEventos() {
    const inputData = document.getElementById('data');
    const form = document.getElementById('formAgendamento');
    
    // Quando a data mudar, carrega os horários
    inputData.addEventListener('change', carregarHorarios);
    
    // Quando o formulário for submetido
    form.addEventListener('submit', enviarAgendamento);

    const formConsulta = document.getElementById('formConsultaAgendamento');
    if (formConsulta) formConsulta.addEventListener('submit', consultarAgendamentos);
}

function normalizarTelefone(valor) {
    return String(valor || '').replace(/\D/g, '');
}

async function consultarAgendamentos(evento) {
    evento.preventDefault();
    const resultado = document.getElementById('resultadoConsulta');
    const telefone = normalizarTelefone(document.getElementById('telefoneConsulta').value);
    if (telefone.length < 10) {
        resultado.textContent = 'Informe um número de WhatsApp válido com DDD.';
        resultado.className = 'consulta-resultados mensagem erro';
        return;
    }

    resultado.textContent = 'Consultando...';
    resultado.className = 'consulta-resultados';
    try {
        // Busca os próximos 30 dias, janela permitida no formulário; compara telefone sem máscara
        // para localizar tanto registros novos quanto dados antigos em formatos diferentes.
        const inicio = formatarDataParaInput(new Date());
        const limite = new Date();
        limite.setDate(limite.getDate() + 30);
        const q = query(
            collection(db, 'agendamentos'),
            where('data', '>=', inicio),
            where('data', '<=', formatarDataParaInput(limite))
        );
        const snapshot = await getDocs(q);
        const agendamentos = snapshot.docs.map(item => item.data())
            .filter(item => normalizarTelefone(item.cliente_whatsapp) === telefone)
            .filter(item => item.status !== 'cancelado' && item.status !== 'remarcado')
            .sort((a, b) => `${a.data || ''} ${a.horario || ''}`.localeCompare(`${b.data || ''} ${b.horario || ''}`));

        resultado.innerHTML = '';
        if (!agendamentos.length) {
            resultado.textContent = 'Não encontramos agendamentos futuros com esse WhatsApp.';
            resultado.className = 'consulta-resultados mensagem';
            return;
        }

        agendamentos.forEach(item => {
            const card = document.createElement('article');
            card.className = 'consulta-item';
            const data = document.createElement('strong');
            data.textContent = `${formatarDataBR(item.data)} às ${item.horario || ''}`;
            const servico = document.createElement('span');
            servico.textContent = item.servico || 'Serviço';
            card.append(data, servico);
            resultado.appendChild(card);
        });
        resultado.className = 'consulta-resultados';
    } catch (erro) {
        console.error('Erro ao consultar agendamentos:', erro);
        resultado.textContent = 'Não foi possível consultar agora. Tente novamente mais tarde.';
        resultado.className = 'consulta-resultados mensagem erro';
    }
}

// ==================== HORÁRIOS ====================

/**
 * Carrega os horários disponíveis para a data selecionada
 */
async function carregarHorarios() {
    const data = document.getElementById('data').value;
    
    if (!data) return;

    horarioSelecionado = null;
    document.getElementById('horario').value = '';

    if (!configAtual) {
        await carregarConfiguracao();
    }

    if (!dataAberta(data)) {
        horariosOcupados = [];
        renderizarHorarios();
        exibirMensagem('Este dia está fora do horário de funcionamento.', 'erro');
        return;
    }
    
    try {
        const snapshot = await getDocs(query(
            collection(db, 'agendamentos'),
            where('data', '==', data)
        ));
        const estadosLiberados = new Set([
            'cancelado',
            'remarcado',
            'pagamento_nao_aprovado',
            'pagamento_expirado',
            'pagamento_aprovado_sem_horario'
        ]);
        const agora = Date.now();
        horariosOcupados = snapshot.docs.flatMap(item => {
            const agendamento = item.data();
            if (!agendamento.horario || estadosLiberados.has(agendamento.status)) return [];
            if (agendamento.status === 'aguardando_pagamento') {
                const expiraEm = agendamento.reserva_expira_em?.toDate?.()
                    || new Date(agendamento.reserva_expira_em);
                if (Number.isNaN(expiraEm.getTime()) || expiraEm.getTime() <= agora) return [];
            }
            return [agendamento.horario];
        });
        renderizarHorarios();
    } catch (erro) {
        console.error('Erro ao carregar horários ocupados:', erro);
        horariosOcupados = [];
        renderizarHorarios();
        exibirMensagem('Não foi possível consultar os horários ocupados. Tente novamente.', 'erro');
    }
}

/**
 * Renderiza os botões de horário na tela
 */
function renderizarHorarios() {
    const grid = document.getElementById('horariosGrid');
    grid.innerHTML = ''; // Limpa grid

    const horarios = gerarHorarios(
        configAtual?.horario_inicio || DEFAULT_CONFIG.horario_inicio,
        configAtual?.horario_fim || DEFAULT_CONFIG.horario_fim,
        configAtual?.intervalo_minutos || DEFAULT_CONFIG.intervalo_minutos
    );
    
    horarios.forEach(horario => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'horario-btn';
        btn.textContent = horario;
        
        // Verifica se o horário está ocupado
        if (horariosOcupados.includes(horario)) {
            btn.classList.add('ocupado');
            btn.disabled = true;
        } else {
            btn.addEventListener('click', () => selecionarHorario(horario, btn));
        }
        
        grid.appendChild(btn);
    });
}

/**
 * Seleciona um horário
 */
function selecionarHorario(horario, botao) {
    // Remove seleção anterior
    document.querySelectorAll('.horario-btn').forEach(btn => {
        btn.classList.remove('selected');
    });
    
    // Adiciona seleção ao botão clicado
    botao.classList.add('selected');
    horarioSelecionado = horario;
    
    // Atualiza campo hidden
    document.getElementById('horario').value = horario;
}

// ==================== ENVIO DO FORMULÁRIO ====================

/**
 * Envia o agendamento para a API
 */
async function enviarAgendamento(e) {
    e.preventDefault(); // Evita reload da página
    
    // Validação: verifica se horário foi selecionado
    if (!horarioSelecionado) {
        exibirMensagem('Por favor, selecione um horário', 'erro');
        return;
    }
    
    // Coleta os dados do formulário
    const selectServico = document.getElementById('servico');
    const servicoNome = selectServico.value;
    const servicoPreco = Number(selectServico.selectedOptions[0]?.dataset?.preco ?? 0);

    const dados = {
        nome: document.getElementById('nome').value,
        whatsapp: document.getElementById('whatsapp').value,
        servico: servicoNome,
        servico_preco: servicoPreco,
        data: document.getElementById('data').value,
        horario: horarioSelecionado
    };

    if (!document.getElementById('aceitePagamento').checked) {
        exibirMensagem('Confirme que leu e concorda com a condição de pagamento e não comparecimento.', 'erro');
        return;
    }
    
    // Desabilita botão durante envio
    const btnSubmit = document.getElementById('btnSubmit');
    const textoOriginal = btnSubmit.textContent;
    btnSubmit.disabled = true;
    btnSubmit.innerHTML = '<span class="loading"></span> Preparando pagamento...';
    
    try {
        const resposta = await fetch(`${API_PAGAMENTOS_URL}/pagamentos/checkout`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(dados)
        });
        const checkout = await resposta.json().catch(() => ({}));
        if (!resposta.ok) {
            throw new Error(checkout.mensagem || 'Não foi possível iniciar o pagamento.');
        }

        if (checkout.cobrancaIndisponivel || !checkout.checkoutUrl) {
            document.getElementById('statusPagamento').hidden = false;
            document.getElementById('statusPagamento').textContent = checkout.mensagem || 'Seu horário foi registrado, mas não foi possível abrir a cobrança agora. Entre em contato com a barbearia para combinar o pagamento.';
            document.getElementById('formAgendamento').reset();
            horarioSelecionado = null;
            document.getElementById('horario').value = '';
            return;
        }

        window.location.assign(checkout.checkoutUrl);
        
    } catch (erro) {
        console.error('Erro ao enviar agendamento:', erro);
        exibirMensagem(erro.message || 'Não foi possível iniciar o pagamento. Tente novamente.', 'erro');
    } finally {
        // Reabilita botão
        btnSubmit.disabled = false;
        btnSubmit.textContent = textoOriginal;
    }
}

// ==================== UTILITÁRIOS ====================

function dataAberta(data) {
    const dias = configAtual?.dias_funcionamento || DEFAULT_CONFIG.dias_funcionamento;
    const diaSemana = new Date(`${data}T00:00:00`).getDay();
    return dias.includes(diaSemana);
}

function gerarHorarios(inicio, fim, intervaloMinutos) {
    const paraMinutos = (horaStr) => {
        const [h, m] = horaStr.split(':').map(Number);
        return h * 60 + m;
    };

    const paraHora = (minutos) => {
        const h = String(Math.floor(minutos / 60)).padStart(2, '0');
        const m = String(minutos % 60).padStart(2, '0');
        return `${h}:${m}`;
    };

    const horarios = [];
    const inicioMin = paraMinutos(inicio);
    const fimMin = paraMinutos(fim);
    const passo = Number(intervaloMinutos) || 30;

    for (let t = inicioMin; t <= fimMin; t += passo) {
        horarios.push(paraHora(t));
    }
    return horarios;
}

/**
 * Exibe mensagem de feedback para o usuário
 */
function exibirMensagem(texto, tipo) {
    const divMensagem = document.getElementById('mensagem');
    divMensagem.textContent = texto;
    divMensagem.className = `mensagem ${tipo}`;
    divMensagem.style.display = 'block';
    
    // Rola para a mensagem
    divMensagem.scrollIntoView({ behavior: 'smooth', block: 'start' });
    
    // Mantém a confirmação visível para que o cliente consiga ler o resultado.
    setTimeout(() => {
        if (tipo !== 'sucesso') divMensagem.style.display = 'none';
    }, 7000);
}

/**
 * Formata data de YYYY-MM-DD para DD/MM/YYYY
 */
function formatarDataBR(data) {
    const [ano, mes, dia] = data.split('-');
    return `${dia}/${mes}/${ano}`;
}
