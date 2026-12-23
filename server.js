import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { limpar, mascarar, validar, validarCnpj, validarCpf } from './public/documento.js';
import { abrirBanco, conferirSenha, gerarHash } from './db.js';
import { criarConsultaCnpj } from './cnpj.js';
import { criarSerpro, ErroConsulta as Erro } from './serpro.js';

const ARQUIVOS = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/documento.js': ['documento.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};
const MOTIVOS = ['Cadastro de cliente', 'Recebimento de cheque', 'Análise de crédito'];
const STATUS = ['em carteira', 'depositado', 'compensado', 'devolvido'];
const DURACAO = 12 * 3.6e6;
const sha = (t) => createHash('sha256').update(t).digest('hex');

export function dataValida(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(iso + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().startsWith(iso);
}

const texto = (v, nome, max, obrigatorio = true) => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t && obrigatorio) throw new Erro(400, `Preencha: ${nome}.`);
  if (t.length > max) throw new Erro(400, `Texto muito longo: ${nome}.`);
  return t || null;
};
const documento = (v) => {
  if (!validar(v)) throw new Erro(400, 'CPF ou CNPJ inválido.');
  return limpar(v);
};
const numerico = (v, nome, max) => {
  const t = texto(v, nome, max);
  if (!/^[0-9Xx-]+$/.test(t)) throw new Erro(400, `Use só números: ${nome}.`);
  // Sem hífen e zeros à esquerda, para reconhecer o mesmo cheque digitado de outro jeito.
  return t.toUpperCase().replace(/-/g, '').replace(/^0+(?=.)/, '') || '0';
};

function lerCliente(c) {
  const nascimento = c.nascimento || null;
  if (nascimento && (!dataValida(nascimento) || new Date(nascimento) > new Date())) {
    throw new Erro(400, 'Data de nascimento inválida.');
  }
  return [documento(c.documento), texto(c.nome, 'nome', 120), nascimento,
    texto(c.telefone, 'telefone', 30, false), texto(c.observacoes, 'observações', 1000, false)];
}

async function lerJson(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new Erro(415, 'Envie JSON.');
  let corpo = '';
  for await (const parte of req) {
    corpo += parte;
    if (corpo.length > 10000) throw new Erro(413, 'Requisição muito grande.');
  }
  let j;
  try { j = JSON.parse(corpo); } catch { throw new Erro(400, 'JSON inválido.'); }
  if (!j || typeof j !== 'object') throw new Erro(400, 'JSON inválido.');
  return j;
}

export function criarServidor({ db, consultar, consultarCnpj, limiteUsuario = 20, limiteDia = 100, https = false, confiarProxy = false }) {
  const falhas = new Map(); // tentativas de login por IP, em memória
  const hashFalso = gerarHash('inexistente');
  const mudar = (sql, ...v) => {
    try { return db.prepare(sql).run(...v); } catch (e) {
      if (/UNIQUE/.test(e.message)) throw new Erro(409, 'Esse cadastro já existe.');
      if (/FOREIGN KEY/.test(e.message)) throw new Erro(400, 'Cliente não encontrado.');
      throw e;
    }
  };
  const existir = (r) => { if (!r.changes) throw new Erro(404, 'Não encontrado.'); return {}; };
  const cookie = (valor, idade) =>
    `sessao=${valor}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${idade}${https ? '; Secure' : ''}`;
  const tokenDe = (req) => /(?:^|;\s*)sessao=([0-9a-f]{64})/.exec(req.headers.cookie ?? '')?.[1];

  async function entrar(req, res) {
    const { usuario, senha } = await lerJson(req);
    const ip = (confiarProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
    const agora = Date.now();
    for (const [k, f] of falhas) if (f.ate < agora) falhas.delete(k);
    const f = falhas.get(ip) ?? { n: 0, ate: agora + 15 * 60000 };
    if (f.n >= 10) throw new Erro(429, 'Muitas tentativas. Aguarde 15 minutos.');
    f.n++; // conta antes de conferir, para valer também em tentativas simultâneas
    falhas.set(ip, f);
    const u = db.prepare('SELECT * FROM usuarios WHERE usuario = ?').get(String(usuario));
    const certa = await conferirSenha(String(senha).slice(0, 200), u?.senha ?? await hashFalso);
    if (!u || !certa) throw new Erro(401, 'Usuário ou senha incorretos.');
    falhas.delete(ip);
    const token = randomBytes(32).toString('hex');
    db.prepare('DELETE FROM sessoes WHERE expira < ?').run(agora);
    db.prepare('INSERT INTO sessoes VALUES (?, ?, ?)').run(sha(token), agora + DURACAO, u.id);
    res.setHeader('Set-Cookie', cookie(token, DURACAO / 1000));
    return {};
  }

  async function consultarCliente(id, usuario, { motivo, autorizado }) {
    if (!consultar) throw new Erro(503, 'Consulta oficial não configurada.');
    if (!MOTIVOS.includes(motivo)) throw new Erro(400, 'Escolha o motivo da consulta.');
    if (autorizado !== true) throw new Erro(400, 'Confirme que há autorização ou base legal.');
    const c = db.prepare('SELECT * FROM clientes WHERE id = ?').get(id);
    if (!c) throw new Erro(404, 'Não encontrado.');
    if (!validarCpf(c.documento)) throw new Erro(400, 'A consulta oficial é só para CPF.');
    if (!c.nascimento) throw new Erro(400, 'Preencha a data de nascimento na ficha.');
    const agora = Date.now();
    const contar = (sql, ...v) => db.prepare(`SELECT count(*) n FROM consultas WHERE ${sql}`).get(...v).n;
    if (contar('usuario = ? AND quando > ?', usuario, agora - 3.6e6) >= limiteUsuario
      || contar('quando > ?', agora - 8.64e7) >= limiteDia) throw new Erro(429, 'Limite de consultas atingido.');
    // Registra antes de chamar: toda tentativa fica no histórico.
    const reg = db.prepare('INSERT INTO consultas (quando, usuario, cpf_mascarado, motivo, resultado) VALUES (?, ?, ?, ?, ?)')
      .run(agora, usuario, mascarar(c.documento), motivo, 'iniciada').lastInsertRowid;
    const concluir = (r) => db.prepare('UPDATE consultas SET resultado = ? WHERE id = ?').run(r, reg);
    try {
      const r = await consultar(c.documento, c.nascimento.split('-').reverse().join(''));
      db.prepare(`UPDATE clientes SET situacao = ?, nome_oficial = ?, consultado_em = ?
        WHERE id = ? AND documento = ? AND nascimento = ?`)
        .run(r.situacao, r.nome, agora, id, c.documento, c.nascimento);
      concluir('concluída');
      return r;
    } catch (e) {
      concluir(e instanceof Erro ? e.message : 'erro interno');
      throw e;
    }
  }

  async function atualizarCnpj(id) {
    const c = db.prepare('SELECT documento FROM clientes WHERE id = ?').get(id);
    if (!c) throw new Erro(404, 'Não encontrado.');
    if (!validarCnpj(c.documento)) throw new Erro(400, 'Esta ficha não é de CNPJ.');
    const r = await consultarCnpj(c.documento);
    db.prepare('UPDATE clientes SET situacao = ?, nome_oficial = ?, consultado_em = ? WHERE id = ? AND documento = ?')
      .run(r.situacao, r.nome, Date.now(), id, c.documento);
    return r;
  }

  async function api(req, res, caminho) {
    const rota = `${req.method} ${caminho.replace(/\/\d+(?=\/|$)/, '/:id')}`;
    const id = Number(/\/(\d+)(?=\/|$)/.exec(caminho)?.[1]);
    if (rota === 'POST /api/login') return entrar(req, res);

    const token = tokenDe(req);
    const usuario = token && db.prepare(`SELECT usuario FROM sessoes JOIN usuarios ON usuarios.id = usuario_id
      WHERE token = ? AND expira > ?`).get(sha(token), Date.now())?.usuario;
    if (!usuario) throw new Erro(401, 'Entre para continuar.');

    switch (rota) {
      case 'POST /api/sair':
        db.prepare('DELETE FROM sessoes WHERE token = ?').run(sha(token));
        res.setHeader('Set-Cookie', cookie('', 0));
        return {};
      case 'GET /api/dados':
        return {
          usuario, oficial: !!consultar, motivos: MOTIVOS, status: STATUS,
          clientes: db.prepare('SELECT * FROM clientes ORDER BY nome').all(),
          cheques: db.prepare('SELECT * FROM cheques ORDER BY bom_para').all(),
          consultas: db.prepare('SELECT * FROM consultas ORDER BY id DESC LIMIT 200').all(),
        };
      case 'POST /api/clientes':
        mudar('INSERT INTO clientes (documento, nome, nascimento, telefone, observacoes) VALUES (?, ?, ?, ?, ?)',
          ...lerCliente(await lerJson(req)));
        return {};
      case 'PUT /api/clientes/:id': {
        const v = lerCliente(await lerJson(req));
        const antes = db.prepare('SELECT documento, nascimento FROM clientes WHERE id = ?').get(id);
        // Mudou a identificação: o resultado oficial anterior não vale mais.
        if (antes && (antes.documento !== v[0] || antes.nascimento !== v[2])) {
          const r = mudar(`UPDATE clientes SET documento = ?, nome = ?, nascimento = ?, telefone = ?, observacoes = ?,
            situacao = NULL, nome_oficial = NULL, consultado_em = NULL WHERE id = ?`, ...v, id);
          return existir(r);
        }
        return existir(mudar(`UPDATE clientes SET documento = ?, nome = ?, nascimento = ?, telefone = ?, observacoes = ?
          WHERE id = ?`, ...v, id));
      }
      case 'DELETE /api/clientes/:id':
        return existir(mudar('DELETE FROM clientes WHERE id = ?', id));
      case 'POST /api/clientes/:id/consulta':
        return consultarCliente(id, usuario, await lerJson(req));
      case 'POST /api/clientes/:id/cnpj':
        return atualizarCnpj(id);
      case 'POST /api/cnpj': {
        const { documento: doc } = await lerJson(req);
        if (!validarCnpj(doc)) throw new Erro(400, 'CNPJ inválido.');
        return consultarCnpj(limpar(doc));
      }
      case 'POST /api/cheques': {
        const c = await lerJson(req);
        if (!Number.isSafeInteger(c.centavos) || c.centavos <= 0) throw new Erro(400, 'Valor inválido.');
        if (!dataValida(c.bom_para)) throw new Erro(400, 'Data do cheque inválida.');
        mudar(`INSERT INTO cheques (documento, emitente, banco, agencia, conta, numero, centavos, bom_para, cliente_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, documento(c.documento), texto(c.emitente, 'emitente', 120),
        numerico(c.banco, 'banco', 5), numerico(c.agencia, 'agência', 10), numerico(c.conta, 'conta', 20),
        numerico(c.numero, 'número', 15), c.centavos, c.bom_para, Number(c.cliente_id) || null);
        return {};
      }
      case 'PATCH /api/cheques/:id': {
        const { status } = await lerJson(req);
        if (!STATUS.includes(status)) throw new Erro(400, 'Situação inválida.');
        return existir(mudar('UPDATE cheques SET status = ? WHERE id = ?', status, id));
      }
      case 'DELETE /api/cheques/:id':
        return existir(mudar('DELETE FROM cheques WHERE id = ?', id));
      default:
        throw new Erro(404, 'Não encontrado.');
    }
  }

  return http.createServer(async (req, res) => {
    const json = (status, corpo) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(corpo));
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const caminho = req.url.split('?')[0];
      if (caminho.startsWith('/api/')) return json(200, await api(req, res, caminho));
      if (caminho === '/favicon.ico') { res.writeHead(204); return res.end(); }
      const arquivo = req.method === 'GET' && Object.hasOwn(ARQUIVOS, caminho) && ARQUIVOS[caminho];
      if (!arquivo) return json(404, { erro: 'Não encontrado.' });
      const dados = await readFile(new URL('./public/' + arquivo[0], import.meta.url));
      res.writeHead(200, { 'Content-Type': arquivo[1] + '; charset=utf-8' });
      res.end(dados);
    } catch (e) {
      // Nunca registrar documentos ou o corpo da requisição.
      if (e instanceof Erro) return json(e.status, { erro: e.message });
      console.error('Erro interno:', e.name, e.code ?? '');
      json(500, { erro: 'Erro interno.' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const db = abrirBanco(env.BANCO || 'dados.db');
  if (!db.prepare('SELECT 1 FROM usuarios').get()) {
    console.error('Crie o primeiro usuário antes: npm run usuario -- nome');
    process.exit(1);
  }
  const consultar = criarSerpro({
    key: env.SERPRO_KEY, secret: env.SERPRO_SECRET,
    tokenUrl: env.SERPRO_TOKEN_URL, cpfUrl: env.SERPRO_CPF_URL,
  });
  const porta = Number(env.PORT) || 3000;
  const host = env.HOST || '127.0.0.1';
  criarServidor({
    db, consultar, consultarCnpj: criarConsultaCnpj(),
    limiteUsuario: Number(env.LIMITE_USUARIO_HORA) || 20,
    limiteDia: Number(env.LIMITE_DIA) || 100,
    https: env.HTTPS === '1',
    confiarProxy: env.CONFIAR_PROXY === '1',
  }).listen(porta, host, () => console.log(
    `http://${host}:${porta} (consulta oficial ${consultar ? 'ativa' : 'não configurada'})`));
}
