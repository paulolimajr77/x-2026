// Nome curto do aparelho de uma sessão, a partir do user agent. Só para a pessoa reconhecer o
// próprio aparelho; desconhecido vira texto vazio. Módulo puro.

// A ordem importa: iPhone também diz "Mac OS X"; Android também diz "Linux".
const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
]

// Quase todo navegador também diz "Safari" e muitos dizem "Chrome": os específicos vêm antes.
const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
]

const first = (list: [RegExp, string][], ua: string) =>
  list.find(([pattern]) => pattern.test(ua))?.[1] ?? ''

export function describeUserAgent(ua: string): { os: string; browser: string } {
  return { os: first(SYSTEMS, ua), browser: first(BROWSERS, ua) }
}
