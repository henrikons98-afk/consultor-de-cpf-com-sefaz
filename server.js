import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { limpar, validar } from './public/cpf.js';
import { criarSerpro, ErroConsulta } from './serpro.js';

const ARQUIVOS = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/cpf.js': ['cpf.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

export function dataValida(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '')) return false;
  const d = new Date(iso + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().startsWith(iso) && d <= new Date();
}

async function lerJson(req) {
  let corpo = '';
  for await (const parte of req) {
    corpo += parte;
    if (corpo.length > 1000) throw new ErroConsulta(413, 'Requisição muito grande.');
  }
  try { return JSON.parse(corpo) ?? {}; } catch { throw new ErroConsulta(400, 'JSON inválido.'); }
}

export function criarServidor({ consultar, limiteIp = 5, limiteDia = 100, confiarProxy = false }) {
  // Contadores em memória: servem para um único processo.
  let hora, dia, totalDia, porIp;
  function limitar(ip) {
    const agora = Date.now();
    const h = Math.floor(agora / 3.6e6);
    const d = Math.floor(agora / 8.64e7);
    if (h !== hora) { hora = h; porIp = new Map(); }
    if (d !== dia) { dia = d; totalDia = 0; }
    const n = porIp.get(ip) ?? 0;
    if (n >= limiteIp || totalDia >= limiteDia) {
      throw new ErroConsulta(429, 'Limite de consultas atingido. Tente mais tarde.');
    }
    porIp.set(ip, n + 1);
    totalDia++;
  }

  async function api(req) {
    if (!consultar) throw new ErroConsulta(503, 'Consulta oficial não configurada.');
    if (!req.headers['content-type']?.startsWith('application/json')) {
      throw new ErroConsulta(415, 'Envie JSON.');
    }
    const { cpf, nascimento, titular } = await lerJson(req);
    if (titular !== true) throw new ErroConsulta(400, 'Confirme que você é o titular do CPF.');
    if (!validar(cpf)) throw new ErroConsulta(400, 'CPF inválido.');
    if (!dataValida(nascimento)) throw new ErroConsulta(400, 'Data de nascimento inválida.');
    const encaminhado = req.headers['x-forwarded-for']?.split(',').at(-1).trim();
    limitar((confiarProxy && encaminhado) || req.socket.remoteAddress);
    return consultar(limpar(cpf), nascimento.split('-').reverse().join(''));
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
      if (req.method === 'GET' && caminho === '/api/status') return json(200, { oficial: !!consultar });
      if (req.method === 'POST' && caminho === '/api/consulta') return json(200, await api(req));
      const arquivo = req.method === 'GET' && Object.hasOwn(ARQUIVOS, caminho) && ARQUIVOS[caminho];
      if (caminho === '/favicon.ico') { res.writeHead(204); return res.end(); }
      if (!arquivo) return json(404, { erro: 'Não encontrado.' });
      const dados = await readFile(new URL('./public/' + arquivo[0], import.meta.url));
      res.writeHead(200, { 'Content-Type': arquivo[1] + '; charset=utf-8' });
      res.end(dados);
    } catch (e) {
      // Nunca registrar CPF, nascimento ou corpo da requisição.
      if (e instanceof ErroConsulta) return json(e.status, { erro: e.message });
      console.error('Erro interno:', e.name);
      json(500, { erro: 'Erro interno.' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const consultar = criarSerpro({
    key: env.SERPRO_KEY, secret: env.SERPRO_SECRET,
    tokenUrl: env.SERPRO_TOKEN_URL, cpfUrl: env.SERPRO_CPF_URL,
  });
  const porta = Number(env.PORT) || 3000;
  criarServidor({
    consultar,
    limiteIp: Number(env.LIMITE_IP_HORA) || 5,
    limiteDia: Number(env.LIMITE_DIA) || 100,
    confiarProxy: env.CONFIAR_PROXY === '1',
  }).listen(porta, () => console.log(
    `http://localhost:${porta} (consulta oficial ${consultar ? 'ativa' : 'não configurada'})`));
}
