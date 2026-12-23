import test from 'node:test';
import assert from 'node:assert/strict';
import { formatar, regiao, validar } from '../public/cpf.js';
import { criarSerpro } from '../serpro.js';
import { criarServidor, dataValida } from '../server.js';

const resposta = (status, corpo) => new Response(JSON.stringify(corpo), { status });
const base = { key: 'k', secret: 's', tokenUrl: 'https://x/token', cpfUrl: 'https://x/cpf/{cpf}/{nascimento}' };
const pessoa = { ni: '11144477735', nome: 'TESTE', nascimento: '01011990', situacao: { codigo: '0', descricao: 'Regular' } };

test('valida, formata e identifica a região', () => {
  assert.ok(validar('111.444.777-35'));
  assert.ok(!validar('111.444.777-36'));
  assert.ok(!validar('11111111111'));
  assert.ok(!validar('123'));
  assert.equal(formatar('11144477735'), '111.444.777-35');
  assert.equal(regiao('11144477735'), 'ES, RJ');
  assert.ok(dataValida('2000-02-29'));
  assert.ok(!dataValida('2001-02-29'));
  assert.ok(!dataValida('2001-13-01'));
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

test('servidor: exige titularidade, valida e limita consultas', async (t) => {
  const s = criarServidor({ limiteIp: 1, consultar: async () => ({ nome: 'TESTE', situacao: 'Regular' }) });
  await new Promise((ok) => s.listen(0, ok));
  t.after(() => s.close());
  const url = `http://localhost:${s.address().port}`;
  const post = async (corpo) => (await fetch(url + '/api/consulta', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) })).status;
  const ok = { cpf: '11144477735', nascimento: '1990-01-01', titular: true };
  assert.equal(await post({ ...ok, titular: false }), 400);
  assert.equal(await post({ ...ok, cpf: '1' }), 400);
  assert.equal(await post(null), 400);
  assert.equal(await post(ok), 200);
  assert.equal(await post(ok), 429);
  assert.equal((await fetch(url + '/server.js')).status, 404);
});
