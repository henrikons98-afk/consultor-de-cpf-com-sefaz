// Usado no navegador e no servidor. Aceita CPF e CNPJ (inclusive alfanumérico).
export const limpar = (v) => String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');

const digito = (d, n, pesoMax) => {
  let soma = 0;
  for (let i = n - 1, peso = 2; i >= 0; i--) {
    soma += (d.charCodeAt(i) - 48) * peso;
    peso = peso === pesoMax ? 2 : peso + 1;
  }
  const r = soma % 11;
  return r < 2 ? 0 : 11 - r;
};

const conferir = (d, n, pesoMax) => !/^(.)\1+$/.test(d)
  && digito(d, n, pesoMax) === +d[n] && digito(d, n + 1, pesoMax) === +d[n + 1];

export function validarCpf(v) {
  const d = limpar(v);
  return /^\d{11}$/.test(d) && conferir(d, 9, 11);
}

export function validarCnpj(v) {
  const d = limpar(v);
  return /^[0-9A-Z]{12}\d{2}$/.test(d) && conferir(d, 12, 9);
}

export const validar = (v) => validarCpf(v) || validarCnpj(v);

export function formatar(v) {
  const d = limpar(v);
  if (/^\d{11}$/.test(d)) return d.replace(/(...)(...)(...)(..)/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(..)(...)(...)(....)(..)/, '$1.$2.$3/$4-$5');
  return d;
}

export const mascarar = (cpf) => limpar(cpf).replace(/^...(...)(...)..$/, '***.$1.$2-**');
