// Cria um usuário ou troca a senha: npm run usuario -- maria
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { chmodSync } from 'node:fs';
import { abrirBanco, salvarUsuario } from './db.js';

const usuario = process.argv[2];
if (!usuario) { console.error('Uso: npm run usuario -- nome'); process.exit(1); }
process.stdout.write('Senha (mínimo 10 caracteres, não aparece ao digitar): ');
const mudo = new Writable({ write: (_p, _c, ok) => ok() });
const rl = readline.createInterface({ input: process.stdin, output: mudo, terminal: process.stdin.isTTY });
rl.once('line', async (senha) => {
  rl.close();
  try {
    const caminho = process.env.BANCO || 'dados.db';
    const db = abrirBanco(caminho);
    chmodSync(caminho, 0o600);
    await salvarUsuario(db, usuario, senha);
    console.log(`\nUsuário "${usuario}" salvo.`);
  } catch (e) {
    console.error('\n' + e.message);
    process.exitCode = 1;
  }
});
