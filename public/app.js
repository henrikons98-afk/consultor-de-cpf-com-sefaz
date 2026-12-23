import { formatar, regiao, validar } from './cpf.js';

const $ = (id) => document.getElementById(id);
const mostrar = (texto, classe = '') => {
  const p = document.createElement('p');
  p.textContent = texto;
  p.className = classe;
  $('resultado').append(p);
};

$('cpf').addEventListener('input', (e) => {
  e.target.value = formatar(e.target.value);
  $('resultado').replaceChildren();
});

fetch('/api/status').then((r) => r.json()).then((s) => { $('oficial').hidden = !s.oficial; }).catch(() => {});

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('resultado').replaceChildren();
  const cpf = $('cpf').value;
  if (!validar(cpf)) return mostrar('CPF inválido. Confira os números digitados.', 'erro');
  mostrar('Número de CPF válido.', 'ok');
  mostrar(`Região fiscal de emissão: ${regiao(cpf)}`);

  const nascimento = $('nascimento').value;
  const titular = $('titular').checked;
  if ($('oficial').hidden || (!nascimento && !titular)) {
    return mostrar('Isso confirma apenas os dígitos, não a situação cadastral.');
  }
  if (!nascimento || !titular) {
    return mostrar('Para ver a situação cadastral, informe a data de nascimento e marque a autorização.', 'erro');
  }
  const botao = e.target.querySelector('button');
  botao.disabled = true;
  try {
    const r = await fetch('/api/consulta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cpf, nascimento, titular }),
    });
    const j = await r.json();
    if (!r.ok) return mostrar(j.erro, 'erro');
    if (j.nome) mostrar(`Nome: ${j.nome}`);
    mostrar(`Situação cadastral: ${j.situacao}`);
  } catch {
    mostrar('Não foi possível concluir a consulta. Tente novamente.', 'erro');
  } finally {
    botao.disabled = false;
  }
});
