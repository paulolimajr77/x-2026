// Tamanho de arquivo para a tela ("8 KB", "3,2 MB"). pt-BR e pt-PT usam vírgula decimal; se um
// idioma com outro separador entrar, trocar por lib/money.ts.
const KB = 1024
const MB = 1024 * 1024

export function formatSize(bytes: number): string {
  if (bytes < KB) return `${bytes} B`
  if (bytes < MB) return `${Math.round(bytes / KB)} KB`
  return `${(bytes / MB).toFixed(1).replace('.', ',')} MB`
}
