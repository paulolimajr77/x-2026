/**
 * A organização é a do objeto? Leitura por chave de serviço: a clínica vem da sessão, e o caminho tem de
 * começar por ela. O Storage cola o caminho na URL: recusa escapes e separadores ambíguos, sem normalizar
 * para outro objeto. Porte de `isMediaPathInOrganization` do Deskcomm (o resto do arquivo é o envio, PR D).
 */
export function isMediaPathInOrganization(path: string, orgId: string): boolean {
  const segmentos = path.split('/')
  if (segmentos.length < 2 || segmentos[0] !== orgId) return false
  if (/[%\\?#\p{Cc}]/u.test(path) || path.endsWith(' ')) return false
  return segmentos.every((segmento) => segmento !== '' && segmento !== '.' && segmento !== '..')
}
