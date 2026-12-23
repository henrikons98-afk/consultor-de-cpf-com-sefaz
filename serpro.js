export class ErroConsulta extends Error {
  constructor(status, mensagem) { super(mensagem); this.status = status; }
}

export function criarSerpro({ key, secret, tokenUrl, cpfUrl, fetch = globalThis.fetch }) {
  if (!key || !secret || !tokenUrl || !cpfUrl) return null;
  if (!cpfUrl.includes('{cpf}')) throw new Error('SERPRO_CPF_URL precisa conter {cpf}');
  let token = null;
  let expira = 0;

  const chamar = async (url, opcoes) => {
    try {
      return await fetch(url, { ...opcoes, signal: AbortSignal.timeout(15000) });
    } catch {
      throw new ErroConsulta(502, 'Serviço oficial indisponível.');
    }
  };

  async function obterToken() {
    if (token && Date.now() < expira) return token;
    const r = await chamar(tokenUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${key}:${secret}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    const j = r.ok ? await r.json().catch(() => null) : null;
    if (!j?.access_token) throw new ErroConsulta(502, 'Falha ao autenticar no serviço oficial.');
    token = j.access_token;
    expira = Date.now() + Math.max(0, (j.expires_in ?? 300) - 60) * 1000;
    return token;
  }

  // nascimento: DDMMAAAA
  return async function consultar(cpf, nascimento) {
    const url = cpfUrl.replace('{cpf}', cpf).replace('{nascimento}', nascimento);
    const buscar = async () => chamar(url, {
      headers: { Authorization: `Bearer ${await obterToken()}`, Accept: 'application/json' },
    });
    let r = await buscar();
    if (r.status === 401) { token = null; r = await buscar(); }

    const naoConfere = () => new ErroConsulta(404, 'CPF e data de nascimento não conferem.');
    if (r.status === 404) throw naoConfere();
    if (!r.ok) throw new ErroConsulta(502, `Serviço oficial respondeu com erro (${r.status}).`);
    const j = await r.json().catch(() => null);
    if (!j?.situacao) throw new ErroConsulta(502, 'Resposta inesperada do serviço oficial.');

    // Só libera dados se a data de nascimento foi conferida; na dúvida, nega.
    if (j.nascimento) {
      if (String(j.nascimento).replace(/\D/g, '') !== nascimento) throw naoConfere();
    } else if (!cpfUrl.includes('{nascimento}')) {
      throw new ErroConsulta(502, 'Não foi possível conferir a data de nascimento.');
    }
    return { nome: j.nome ?? null, situacao: j.situacao.descricao ?? String(j.situacao.codigo) };
  };
}
