import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derivar = promisify(scrypt);

export function abrirBanco(caminho) {
  const db = new DatabaseSync(caminho);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY, usuario TEXT NOT NULL UNIQUE, senha TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessoes (
      token TEXT PRIMARY KEY, expira INTEGER NOT NULL,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS clientes (
      id INTEGER PRIMARY KEY, documento TEXT NOT NULL UNIQUE, nome TEXT NOT NULL,
      nascimento TEXT, telefone TEXT, observacoes TEXT,
      situacao TEXT, nome_oficial TEXT, consultado_em INTEGER);
    CREATE TABLE IF NOT EXISTS cheques (
      id INTEGER PRIMARY KEY, documento TEXT NOT NULL, emitente TEXT NOT NULL,
      banco TEXT NOT NULL, agencia TEXT NOT NULL, conta TEXT NOT NULL, numero TEXT NOT NULL,
      centavos INTEGER NOT NULL, bom_para TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'em carteira',
      cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
      UNIQUE (banco, agencia, conta, numero));
    CREATE TABLE IF NOT EXISTS consultas (
      id INTEGER PRIMARY KEY, quando INTEGER NOT NULL, usuario TEXT NOT NULL,
      cpf_mascarado TEXT NOT NULL, motivo TEXT NOT NULL, resultado TEXT NOT NULL);
  `);
  return db;
}

export async function gerarHash(senha) {
  const sal = randomBytes(16);
  return `${sal.toString('hex')}:${(await derivar(senha, sal, 64)).toString('hex')}`;
}

export async function conferirSenha(senha, guardada) {
  const [sal, hash] = guardada.split(':').map((h) => Buffer.from(h, 'hex'));
  return timingSafeEqual(await derivar(senha, sal, 64), hash);
}

export async function salvarUsuario(db, usuario, senha) {
  if (!/^[a-z0-9._-]{2,40}$/.test(usuario)) throw new Error('Usuário: 2 a 40 letras minúsculas, números, ponto, _ ou -.');
  if (senha.length < 10) throw new Error('A senha precisa ter pelo menos 10 caracteres.');
  const hash = await gerarHash(senha);
  db.prepare(`INSERT INTO usuarios (usuario, senha) VALUES (?, ?)
    ON CONFLICT (usuario) DO UPDATE SET senha = excluded.senha`).run(usuario, hash);
  // Trocar a senha encerra as sessões abertas.
  db.prepare('DELETE FROM sessoes WHERE usuario_id = (SELECT id FROM usuarios WHERE usuario = ?)').run(usuario);
}
