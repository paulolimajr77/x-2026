// Validação de documento fiscal por dígito verificador: CPF e CNPJ (Brasil), NIF (Portugal).
export type TaxIdKind = 'cpf' | 'cnpj' | 'nif'

const digitsOf = (value: string) => value.replace(/[\s.\-/]/g, '')

function cpf(raw: string): boolean {
  const d = digitsOf(raw)
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false
  const check = (len: number) => {
    let sum = 0
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i)
    const r = (sum * 10) % 11
    return r === 10 ? 0 : r
  }
  return check(9) === Number(d[9]) && check(10) === Number(d[10])
}

// Desde jul/2026 o CNPJ pode ter letras (A-Z) nas 12 primeiras posições (IN RFB 2.229/2024);
// os 2 dígitos verificadores continuam numéricos. Valor de cada posição = código ASCII - 48.
function cnpj(raw: string): boolean {
  const d = digitsOf(raw).toUpperCase()
  if (!/^[A-Z\d]{12}\d{2}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false
  const value = (i: number) => d.charCodeAt(i) - 48
  const check = (len: number) => {
    const weights =
      len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    let sum = 0
    for (let i = 0; i < len; i++) sum += value(i) * weights[i]
    const r = sum % 11
    return r < 2 ? 0 : 11 - r
  }
  return check(12) === Number(d[12]) && check(13) === Number(d[13])
}

function nif(raw: string): boolean {
  const d = digitsOf(raw)
  if (!/^\d{9}$/.test(d)) return false
  // Prefixos em uso: 1,2,3 (pessoa singular), 45, 5, 6, 70-72, 74, 75, 77-79, 8, 90, 91, 98, 99.
  if (!/^(1|2|3|45|5|6|7[0-24-57-9]|8|9[0189])/.test(d)) return false
  let sum = 0
  for (let i = 0; i < 8; i++) sum += Number(d[i]) * (9 - i)
  const r = 11 - (sum % 11)
  return (r >= 10 ? 0 : r) === Number(d[8])
}

export function validateTaxId(kind: TaxIdKind, value: string): boolean {
  if (typeof value !== 'string') return false
  switch (kind) {
    case 'cpf':
      return cpf(value)
    case 'cnpj':
      return cnpj(value)
    case 'nif':
      return nif(value)
    default:
      return false
  }
}
