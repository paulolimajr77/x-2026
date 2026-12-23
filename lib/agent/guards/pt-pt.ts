// Grafia de Portugal → a que os padrões do Deskcomm já conhecem (2.13f). SÓ para decidir: o texto
// enviado e o trecho mostrado à equipe são sempre o original.
const TROCAS: readonly [RegExp, string][] = [
  [/(?<!\p{L})equipa(s?)(?!\p{L})/giu, 'equipe$1'],
  [/(?<!\p{L})((?:re)?)contact(?=\p{L})/giu, '$1contat'],
  [/(?<!\p{L})(r)egist(?!r)/giu, '$1egistr'],
  [/(?<!\p{L})rece([çc])([ãa])o(?!\p{L})/giu, 'recep$1$2o'],
  [/(?<!\p{L})reencaminh/giu, 'encaminh'],
  // Ênclise: "ligo-lhe" → "te ligo"; "passe-me" → "me passe".
  [
    /(?<!\p{L})(ligo|ligarei|chamo|chamarei|procuro|procurarei|digo|direi)-lhe(?!\p{L})/giu,
    'te $1',
  ],
  [
    /(?<!\p{L})(passa|passe|transfere|transfira|encaminha|encaminhe|manda|mande|coloca|coloque)-me(?!\p{L})/giu,
    'me $1',
  ],
]

export function paraLexico(texto: string): string {
  return TROCAS.reduce((t, [de, para]) => t.replace(de, para), texto)
}
