import { ErroConsulta } from './serpro.js';

// BrasilAPI: gratuita e sem chave. Uso manual, um CNPJ por vez, conforme os termos deles.
// Ela recusa (403) o User-Agent padrão do Node, por isso o app se identifica.
export function criarConsultaCnpj({ url = 'https://brasilapi.com.br/api/cnpj/v1/{cnpj}', fetch = globalThis.fetch } = {}) {
  return async function consultarCnpj(cnpj) {
    let r;
    try {
      r = await fetch(url.replace('{cnpj}', cnpj), {
        headers: { Accept: 'application/json', 'User-Agent': 'cpf-consulta/0.1' }, signal: AbortSignal.timeout(10000) });
    } catch {
      throw new ErroConsulta(502, 'Consulta de CNPJ indisponível. Tente mais tarde.');
    }
    if (r.status === 404) throw new ErroConsulta(404, 'CNPJ não encontrado na base pública.');
    if (r.status === 429) throw new ErroConsulta(429, 'Muitas consultas de CNPJ. Aguarde um pouco.');
    if (!r.ok) throw new ErroConsulta(502, `Consulta de CNPJ respondeu com erro (${r.status}).`);
    const j = await r.json().catch(() => null);
    if (!j?.razao_social || !j.descricao_situacao_cadastral) {
      throw new ErroConsulta(502, 'Resposta inesperada da consulta de CNPJ.');
    }
    const juntar = (...partes) => partes.filter(Boolean).join(', ');
    return {
      nome: j.razao_social,
      situacao: j.descricao_situacao_cadastral,
      fantasia: j.nome_fantasia || null,
      telefone: j.ddd_telefone_1 || null,
      atividade: j.cnae_fiscal_descricao || null,
      endereco: juntar([j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(' '), j.numero, j.bairro, j.municipio, j.uf) || null,
    };
  };
}
