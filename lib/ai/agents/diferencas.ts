// Porte do diffLines/diffArr de VersionDiff.tsx do DeskcommCRM: comparação linha a linha das
// instruções (LCS) e do que entrou e saiu numa lista.

export type LinhaDaDiferenca = { kind: 'ctx' | 'add' | 'del'; text: string }

/** Diferença linha a linha; acima de 600 linhas mostra tudo como trocado (custo do LCS). */
export function diffLines(a: string, b: string): LinhaDaDiferenca[] {
  const A = a.split('\n')
  const B = b.split('\n')
  const m = A.length
  const n = B.length
  const CAP = 600
  if (m > CAP || n > CAP) {
    return [
      { kind: 'del', text: a },
      { kind: 'add', text: b },
    ]
  }
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: LinhaDaDiferenca[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (A[i] === B[j]) {
      out.push({ kind: 'ctx', text: A[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'del', text: A[i++] })
    } else {
      out.push({ kind: 'add', text: B[j++] })
    }
  }
  while (i < m) out.push({ kind: 'del', text: A[i++] })
  while (j < n) out.push({ kind: 'add', text: B[j++] })
  return out
}

export function diffArr(prev: readonly string[], next: readonly string[]) {
  return {
    added: next.filter((x) => !prev.includes(x)),
    removed: prev.filter((x) => !next.includes(x)),
  }
}
