import { formatar, limpar, validar, validarCnpj, validarCpf } from './documento.js';

const $ = (id) => document.getElementById(id);
let dados;
let editando = null;
let consultando = null;

const el = (tag, texto, classe = '') => {
  const e = document.createElement(tag);
  if (texto != null) e.textContent = texto;
  e.className = classe;
  return e;
};
const botao = (texto, acao) => {
  const b = el('button', texto, 'leve');
  b.addEventListener('click', () => executar(acao, b));
  return b;
};
const reais = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const data = (iso) => iso.split('-').reverse().join('/');
const campos = (form) => Object.fromEntries(new FormData(form));
const total = (lista) => lista.reduce((s, c) => s + c.centavos, 0);
const contem = (busca, ...textos) => {
  const doc = limpar(busca);
  return textos.some((t) => String(t).toLowerCase().includes(busca.toLowerCase().trim())
    || (/\d/.test(doc) && limpar(t).includes(doc)));
};

let relogio;
function avisar(texto, erro = false) {
  $('mensagem').textContent = texto;
  $('mensagem').className = erro ? 'erro' : '';
  clearTimeout(relogio);
  relogio = setTimeout(() => { $('mensagem').textContent = ''; }, 6000);
}

async function api(metodo, caminho, corpo) {
  const r = await fetch('/api/' + caminho, {
    method: metodo,
    headers: corpo && { 'Content-Type': 'application/json' },
    body: corpo && JSON.stringify(corpo),
  }).catch(() => { throw new Error('Sem conexão com o servidor.'); });
  const j = await r.json();
  if (r.status === 401 && caminho !== 'login') { dados = null; mostrarTela(); }
  if (!r.ok) throw new Error(j.erro);
  return j;
}

async function executar(acao, b) {
  if (b) b.disabled = true;
  try { await acao(); } catch (e) { avisar(e.message, true); } finally { if (b) b.disabled = false; }
}
const aoEnviar = (id, acao) => $(id).addEventListener('submit', (e) => {
  e.preventDefault();
  executar(() => acao(e.target), e.target.querySelector('button'));
});

function mostrarTela() {
  $('login').hidden = !!dados;
  $('app').hidden = !dados;
  if (!dados) {
    if ($('consulta').open) $('consulta').close();
    for (const id of ['lista-cheques', 'lista-clientes', 'lista-historico']) $(id).replaceChildren();
    for (const f of document.forms) f.reset();
  }
}

async function carregar() {
  dados = await api('GET', 'dados');
  mostrarTela();
  desenhar();
}

const chequesDe = (doc) => dados.cheques.filter((c) => c.documento === doc);
function resumo(doc) {
  const lista = chequesDe(doc);
  const devolvidos = lista.filter((c) => c.status === 'devolvido');
  const abertos = lista.filter((c) => ['em carteira', 'depositado'].includes(c.status));
  if (devolvidos.length) {
    return [`Atenção: ${devolvidos.length} cheque(s) devolvido(s) deste emitente, ${reais(total(devolvidos))}. Em aberto: ${reais(total(abertos))}.`, 'erro'];
  }
  if (lista.length) return [`${lista.length} cheque(s) registrado(s), nenhum devolvido. Em aberto: ${reais(total(abertos))}.`, ''];
  return ['Nenhum cheque deste emitente registrado aqui.', ''];
}

function desenharCheques() {
  const vistos = dados.cheques.filter((c) =>
    contem($('busca-cheque').value, c.emitente, formatar(c.documento), c.numero));
  $('total').textContent = `Em carteira: ${reais(total(vistos.filter((c) => c.status === 'em carteira')))}`;
  $('lista-cheques').replaceChildren(...vistos.map((c) => {
    const li = el('li');
    const cliente = dados.clientes.find((x) => x.id === c.cliente_id);
    const status = el('select');
    status.setAttribute('aria-label', `Situação do cheque ${c.numero}`);
    status.append(...dados.status.map((s) => new Option(s, s, false, s === c.status)));
    status.addEventListener('change', () => executar(async () => {
      try { await api('PATCH', `cheques/${c.id}`, { status: status.value }); } finally { if (dados) await carregar(); }
    }));
    const acoes = el('div', null, 'acoes');
    acoes.append(status, botao('Excluir', async () => {
      if (!confirm(`Excluir o cheque ${c.numero} de ${c.emitente}?`)) return;
      await api('DELETE', `cheques/${c.id}`);
      await carregar();
    }));
    li.append(el('strong', `${c.emitente}: ${reais(c.centavos)}`),
      el('span', `Bom para ${data(c.bom_para)}. Cheque ${c.numero}, banco ${c.banco.padStart(3, '0')}, ag. ${c.agencia}, conta ${c.conta}`),
      el('span', formatar(c.documento) + (cliente ? `. Recebido de ${cliente.nome}` : '')), acoes);
    if (chequesDe(c.documento).some((x) => x.status === 'devolvido')) li.append(el('span', resumo(c.documento)[0], 'erro'));
    return li;
  }));
  if (!vistos.length) $('lista-cheques').append(el('li', 'Nenhum cheque encontrado.'));
}

function desenharClientes() {
  const vistos = dados.clientes.filter((c) => contem($('busca-cliente').value, c.nome, formatar(c.documento)));
  $('lista-clientes').replaceChildren(...vistos.map((c) => {
    const li = el('li');
    li.append(el('strong', c.nome), el('span', [formatar(c.documento), c.telefone].filter(Boolean).join(' | ')));
    if (c.observacoes) li.append(el('span', c.observacoes));
    if (c.situacao) {
      li.append(el('span', `Situação do ${validarCpf(c.documento) ? 'CPF' : 'CNPJ'}: ${c.situacao}${c.nome_oficial ? `, em nome de ${c.nome_oficial}` : ''} (${new Date(c.consultado_em).toLocaleDateString('pt-BR')})`));
    }
    li.append(el('span', ...resumo(c.documento)));
    const acoes = el('div', null, 'acoes');
    if (dados.oficial && validarCpf(c.documento)) {
      acoes.append(botao('Consultar CPF', () => {
        consultando = c.id;
        $('form-consulta').reset();
        $('consulta-nome').textContent = `${c.nome}, ${formatar(c.documento)}`;
        $('consulta').showModal();
      }));
    }
    if (validarCnpj(c.documento)) {
      acoes.append(botao('Consultar CNPJ', async () => {
        await api('POST', `clientes/${c.id}/cnpj`);
        await carregar();
        avisar('Situação do CNPJ atualizada.');
      }));
    }
    acoes.append(botao('Editar', () => {
      const f = $('form-cliente');
      f.reset();
      for (const k of ['nome', 'nascimento', 'telefone', 'observacoes']) f.elements[k].value = c[k] ?? '';
      f.elements.documento.value = formatar(c.documento);
      editando = c.id;
      aoMudarDocumento();
      $('ficha').querySelector('summary').textContent = 'Editar ficha';
      $('ficha').open = true;
      f.elements.nome.focus();
    }), botao('Excluir', async () => {
      if (!confirm(`Excluir a ficha de ${c.nome}? Os cheques continuam registrados.`)) return;
      await api('DELETE', `clientes/${c.id}`);
      if (editando === c.id) $('form-cliente').reset();
      await carregar();
    }));
    li.append(acoes);
    return li;
  }));
  if (!vistos.length) $('lista-clientes').append(el('li', 'Nenhum cliente encontrado.'));
}

function desenhar() {
  desenharCheques();
  desenharClientes();
  const escolhido = $('form-cheque').elements.cliente_id.value;
  $('form-cheque').elements.cliente_id.replaceChildren(new Option('Não informado', ''),
    ...dados.clientes.map((c) => new Option(`${c.nome} (${formatar(c.documento)})`, c.id)));
  $('form-cheque').elements.cliente_id.value = dados.clientes.some((c) => c.id === +escolhido) ? escolhido : '';
  $('form-consulta').elements.motivo.replaceChildren(new Option('Escolha', ''), ...dados.motivos.map((m) => new Option(m, m)));
  $('lista-historico').replaceChildren(...dados.consultas.map((c) => {
    const li = el('li');
    li.append(el('strong', `${c.cpf_mascarado}: ${c.motivo}`),
      el('span', `${new Date(c.quando).toLocaleString('pt-BR')}, por ${c.usuario}. ${c.resultado}`));
    return li;
  }));
  if (!dados.consultas.length) $('lista-historico').append(el('li', 'Nenhuma consulta feita.'));
}

function abrirAba(nome) {
  for (const b of document.querySelectorAll('nav button')) {
    $(b.dataset.aba).hidden = b.dataset.aba !== nome;
    b.toggleAttribute('aria-current', b.dataset.aba === nome);
  }
}
for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => abrirAba(b.dataset.aba));
abrirAba('clientes');

for (const id of ['form-cheque', 'form-cliente']) {
  $(id).elements.documento.addEventListener('change', (e) => { e.target.value = formatar(e.target.value); });
}
$('form-cheque').elements.documento.addEventListener('input', (e) => {
  const doc = limpar(e.target.value);
  const [t, classe] = validar(doc) ? resumo(doc)
    : doc.length >= 14 || doc.length === 11 ? ['CPF ou CNPJ inválido.', 'erro'] : ['', ''];
  $('aviso-emitente').textContent = t;
  $('aviso-emitente').className = `largo ${classe}`;
});
$('form-cheque').addEventListener('reset', () => { $('aviso-emitente').textContent = ''; });
function mostrarAviso(texto, erro = false) {
  $('aviso-documento').textContent = texto;
  $('aviso-documento').className = erro ? 'largo erro' : 'largo';
}
function aoMudarDocumento() {
  const doc = limpar($('form-cliente').elements.documento.value);
  $('buscar-cnpj').hidden = !validarCnpj(doc);
  $('site-receita').hidden = !validarCpf(doc);
  mostrarAviso('');
  if (!validar(doc)) {
    if (doc.length === 11 || doc.length >= 14) mostrarAviso('CPF ou CNPJ inválido. Confira os números.', true);
    return;
  }
  const existente = dados.clientes.find((c) => c.documento === doc && c.id !== editando);
  if (existente) return mostrarAviso(`Já existe ficha deste documento: ${existente.nome}.`, true);
  if (validarCnpj(doc)) { if (!editando) executar(buscarCnpj, $('buscar-cnpj')); return; }
  mostrarAviso(`Número de CPF válido. ${resumo(doc)[0]} ${dados.oficial
    ? 'Salve a ficha com a data de nascimento para consultar nome e situação.'
    : 'Nome e situação: consulte no site da Receita.'}`);
}
$('form-cliente').elements.documento.addEventListener('input', aoMudarDocumento);
$('form-cliente').addEventListener('reset', () => {
  editando = null;
  $('ficha').querySelector('summary').textContent = 'Nova ficha';
  $('buscar-cnpj').hidden = true;
  $('site-receita').hidden = true;
  mostrarAviso('');
});
async function buscarCnpj() {
  mostrarAviso('Buscando dados do CNPJ...');
  const f = $('form-cliente').elements;
  const doc = f.documento.value;
  let r;
  try { r = await api('POST', 'cnpj', { documento: doc }); } catch (e) {
    if (limpar(f.documento.value) === limpar(doc)) mostrarAviso(e.message, true);
    return;
  }
  if (limpar(f.documento.value) !== limpar(doc)) return; // o documento mudou durante a busca
  // Preenche só o que está vazio, para não apagar o que já foi digitado.
  const preencher = (campo, valor) => { if (valor && !campo.value.trim()) campo.value = valor; };
  preencher(f.nome, r.nome);
  preencher(f.telefone, r.telefone);
  preencher(f.observacoes, [r.fantasia && `Nome fantasia: ${r.fantasia}`, r.atividade && `Atividade: ${r.atividade}`,
    r.endereco && `Endereço: ${r.endereco}`].filter(Boolean).join('\n'));
  mostrarAviso(`${r.nome}. Situação: ${r.situacao}`, r.situacao !== 'ATIVA');
}
$('buscar-cnpj').addEventListener('click', (e) => executar(buscarCnpj, e.currentTarget));
$('busca-cheque').addEventListener('input', desenharCheques);
$('busca-cliente').addEventListener('input', desenharClientes);
$('cancelar').addEventListener('click', () => $('consulta').close());
$('sair').addEventListener('click', () => executar(async () => { await api('POST', 'sair'); dados = null; mostrarTela(); }));

aoEnviar('form-login', async (f) => { await api('POST', 'login', campos(f)); f.reset(); await carregar(); });
aoEnviar('form-cheque', async (f) => {
  const { valor, ...c } = campos(f);
  // Aceita 1234,56 e 1.234,56.
  if (!/^(\d+|\d{1,3}(\.\d{3})+)(,\d{1,2})?$/.test(valor.trim())) throw new Error('Valor inválido. Use o formato 1.234,56.');
  c.centavos = Math.round(Number(valor.trim().replace(/\./g, '').replace(',', '.')) * 100);
  await api('POST', 'cheques', c);
  f.reset();
  await carregar();
  avisar('Cheque salvo.');
});
aoEnviar('form-cliente', async (f) => {
  await api(editando ? 'PUT' : 'POST', editando ? `clientes/${editando}` : 'clientes', campos(f));
  f.reset();
  $('ficha').open = false;
  await carregar();
  avisar('Ficha salva.');
});
aoEnviar('form-consulta', async (f) => {
  try {
    await api('POST', `clientes/${consultando}/consulta`, { motivo: f.elements.motivo.value, autorizado: f.elements.autorizado.checked });
    avisar('Consulta concluída.');
  } finally {
    $('consulta').close();
    if (dados) await carregar();
  }
});

carregar().catch(() => mostrarTela());
