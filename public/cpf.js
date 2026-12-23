// Usado no navegador e no servidor.
const REGIOES = ['RS', 'DF, GO, MS, MT, TO', 'AC, AM, AP, PA, RO, RR', 'CE, MA, PI',
  'AL, PB, PE, RN', 'BA, SE', 'MG', 'ES, RJ', 'SP', 'PR, SC'];

export const limpar = (v) => String(v ?? '').replace(/\D/g, '');

export const formatar = (v) => limpar(v).slice(0, 11)
  .replace(/^(\d{3})(\d)/, '$1.$2')
  .replace(/^(\d{3}\.\d{3})(\d)/, '$1.$2')
  .replace(/^(\d{3}\.\d{3}\.\d{3})(\d)/, '$1-$2');

export function validar(v) {
  const d = limpar(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const digito = (n) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += d[i] * (n + 1 - i);
    return ((soma * 10) % 11) % 10;
  };
  return digito(9) === +d[9] && digito(10) === +d[10];
}

// O 9º dígito indica a região fiscal onde o CPF foi emitido.
export const regiao = (v) => REGIOES[limpar(v)[8]];
