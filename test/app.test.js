import test from 'node:test';
import assert from 'node:assert/strict';
import { formatar, mascarar, validarCnpj, validarCpf } from '../public/documento.js';
import { abrirBanco, salvarUsuario } from '../db.js';
import { criarConsultaCnpj } from '../cnpj.js';
import { criarSerpro, ErroConsulta } from '../serpro.js';
import { criarServidor, dataValida } from '../server.js';

const resposta = (status, corpo) => new Response(JSON.stringify(corpo), { status });
const base = { key: 'k', secret: 's', tokenUrl: 'https://x/token', cpfUrl: 'https://x/cpf/{cpf}/{nascimento}' };
const pessoa = { ni: '11144477735', nome: 'TESTE', nascimento: '01011990', situacao: { codigo: '0', descricao: 'Regular' } };

test('valida CPF, CNPJ e datas', () => {
  assert.ok(validarCpf('111.444.777-35'));
  assert.ok(!validarCpf('111.444.777-36'));
  assert.ok(!validarCpf('11111111111'));
  assert.ok(validarCnpj('00.000.000/0001-91'));
  assert.ok(validarCnpj('12.ABC.345/01DE-35'));
  assert.ok(!validarCnpj('12.ABC.345/01DE-36'));
  assert.equal(formatar('11144477735'), '111.444.777-35');
  assert.equal(mascarar('11144477735'), '***.444.777-**');
  assert.ok(dataValida('2000-02-29'));
  assert.ok(!dataValida('2001-02-29'));
});

test('serpro: renova token após 401 e devolve só o necessário', async () => {
  let tokens = 0, consultas = 0;
  const consultar = criarSerpro({ ...base, fetch: async (url) => {
    if (url.endsWith('/token')) return resposta(200, { access_token: 't' + ++tokens, expires_in: 3600 });
    assert.equal(url, 'https://x/cpf/11144477735/01011990');
    return ++consultas === 1 ? resposta(401, {}) : resposta(200, pessoa);
  } });
  assert.deepEqual(await consultar('11144477735', '01011990'), { nome: 'TESTE', situacao: 'Regular' });
  assert.equal(tokens, 2);
});

test('serpro: nega quando o nascimento diverge ou não pode ser conferido', async () => {
  const com = (corpo, cpfUrl) => criarSerpro({ ...base, cpfUrl, fetch: async (url) =>
    url.endsWith('/token') ? resposta(200, { access_token: 't' }) : resposta(200, corpo) });
  await assert.rejects(com(pessoa, base.cpfUrl)('11144477735', '02011990'), { status: 404 });
  const { nascimento, ...sem } = pessoa;
  await assert.rejects(com(sem, 'https://x/cpf/{cpf}')('11144477735', '01011990'), { status: 502 });
});

async function iniciar(t, opcoes) {
  const db = abrirBanco(':memory:');
  await salvarUsuario(db, 'maria', 'senha-de-teste');
  const s = criarServidor({ db, ...opcoes });
  await new Promise((ok) => s.listen(0, ok));
  t.after(() => s.close());
  let cookie = '';
  return async (metodo, caminho, corpo) => {
    const r = await fetch(`http://localhost:${s.address().port}${caminho}`, {
      method: metodo, headers: { cookie, ...(corpo && { 'Content-Type': 'application/json' }) },
      body: corpo && JSON.stringify(corpo) });
    const novo = r.headers.get('set-cookie');
    if (novo) cookie = novo.split(';')[0];
    return { status: r.status, corpo: await r.json() };
  };
}
const login = { usuario: 'maria', senha: 'senha-de-teste' };
const cliente = { documento: '111.444.777-35', nome: 'Cliente', nascimento: '1990-01-01' };

test('servidor: exige login, encerra sessão e limita tentativas', async (t) => {
  const http = await iniciar(t);
  for (const [m, c] of [['GET', '/api/dados'], ['POST', '/api/clientes'], ['DELETE', '/api/cheques/1']]) {
    assert.equal((await http(m, c, m === 'POST' ? cliente : undefined)).status, 401);
  }
  assert.equal((await http('POST', '/api/login', login)).status, 200);
  assert.equal((await http('GET', '/api/dados')).status, 200);
  assert.equal((await http('POST', '/api/sair')).status, 200);
  assert.equal((await http('GET', '/api/dados')).status, 401);
  for (let i = 0; i < 10; i++) assert.equal((await http('POST', '/api/login', { ...login, senha: 'x' })).status, 401);
  assert.equal((await http('POST', '/api/login', login)).status, 429);
  assert.equal((await http('GET', '/dados.db')).status, 404);
});

test('servidor: fichas, cheques e consulta com histórico', async (t) => {
  let falhar = false;
  const http = await iniciar(t, { limiteUsuario: 2, consultar: async (cpf, nasc) => {
    assert.deepEqual([cpf, nasc], ['11144477735', '01011990']);
    if (falhar) throw new ErroConsulta(502, 'fora do ar');
    return { nome: 'TESTE', situacao: 'Regular' };
  } });
  await http('POST', '/api/login', login);
  assert.equal((await http('POST', '/api/clientes', cliente)).status, 200);
  assert.equal((await http('POST', '/api/clientes', cliente)).status, 409);
  assert.equal((await http('POST', '/api/clientes', { ...cliente, documento: '1' })).status, 400);

  const cheque = { documento: '00000000000191', emitente: 'Loja', banco: '001', agencia: '1234-5', conta: '99-X',
    numero: '000123', centavos: 15050, bom_para: '2027-01-10', cliente_id: '1' };
  assert.equal((await http('POST', '/api/cheques', cheque)).status, 200);
  assert.equal((await http('POST', '/api/cheques', { ...cheque, numero: '123' })).status, 409);
  assert.equal((await http('POST', '/api/cheques', { ...cheque, numero: '9', cliente_id: 99 })).status, 400);
  assert.equal((await http('POST', '/api/cheques', { ...cheque, numero: '9', centavos: 1.5 })).status, 400);
  assert.equal((await http('PATCH', '/api/cheques/1', { status: 'devolvido' })).status, 200);
  assert.equal((await http('PATCH', '/api/cheques/9', { status: 'devolvido' })).status, 404);

  const pedido = { motivo: 'Recebimento de cheque', autorizado: true };
  assert.equal((await http('POST', '/api/clientes/1/consulta', { ...pedido, autorizado: false })).status, 400);
  assert.equal((await http('POST', '/api/clientes/1/consulta', { ...pedido, motivo: 'x' })).status, 400);
  assert.equal((await http('POST', '/api/clientes/1/consulta', pedido)).status, 200);
  falhar = true;
  assert.equal((await http('POST', '/api/clientes/1/consulta', pedido)).status, 502);
  assert.equal((await http('POST', '/api/clientes/1/consulta', pedido)).status, 429);

  let d = (await http('GET', '/api/dados')).corpo;
  assert.equal(d.clientes[0].situacao, 'Regular');
  assert.deepEqual(d.consultas.map((c) => [c.cpf_mascarado, c.usuario, c.resultado]),
    [['***.444.777-**', 'maria', 'fora do ar'], ['***.444.777-**', 'maria', 'concluída']]);

  await http('PUT', '/api/clientes/1', { ...cliente, nascimento: '1991-01-01' });
  assert.equal((await http('GET', '/api/dados')).corpo.clientes[0].situacao, null);
  assert.equal((await http('DELETE', '/api/clientes/1')).status, 200);
  d = (await http('GET', '/api/dados')).corpo;
  assert.equal(d.cheques[0].status, 'devolvido');
  assert.equal(d.cheques[0].cliente_id, null);
});

test('CNPJ: resume a resposta, trata erros e atualiza a ficha', async (t) => {
  const com = (status, corpo) => criarConsultaCnpj({ fetch: async (url) => {
    assert.equal(url, 'https://brasilapi.com.br/api/cnpj/v1/00000000000191');
    return resposta(status, corpo);
  } });
  await assert.rejects(com(404, {})('00000000000191'), { status: 404 });
  await assert.rejects(com(503, {})('00000000000191'), { status: 502 });
  await assert.rejects(com(200, {})('00000000000191'), { status: 502 });
  const consultarCnpj = com(200, { razao_social: 'LOJA SA', descricao_situacao_cadastral: 'BAIXADA',
    descricao_tipo_de_logradouro: 'RUA', logradouro: 'UM', numero: '2', municipio: 'BRASILIA', uf: 'DF', qsa: [{ nome_socio: 'X' }] });
  assert.deepEqual(await consultarCnpj('00000000000191'), { nome: 'LOJA SA', situacao: 'BAIXADA', fantasia: null,
    telefone: null, atividade: null, endereco: 'RUA UM, 2, BRASILIA, DF' });

  const http = await iniciar(t, { consultarCnpj });
  assert.equal((await http('POST', '/api/cnpj', { documento: '00000000000191' })).status, 401);
  await http('POST', '/api/login', login);
  assert.equal((await http('POST', '/api/cnpj', { documento: '11144477735' })).status, 400);
  await http('POST', '/api/clientes', { documento: '00.000.000/0001-91', nome: 'Loja' });
  await http('POST', '/api/clientes', cliente);
  assert.equal((await http('POST', '/api/clientes/1/cnpj')).status, 200);
  assert.equal((await http('POST', '/api/clientes/2/cnpj')).status, 400);
  assert.equal((await http('GET', '/api/dados')).corpo.clientes.find((c) => c.id === 1).situacao, 'BAIXADA');
});
