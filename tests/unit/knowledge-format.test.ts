import { describe, expect, it } from 'vitest'
import { formatSize } from '@/lib/knowledge/format'

describe('formatSize', () => {
  it.each([
    [0, '0 B'],
    [1023, '1023 B'],
    [8 * 1024, '8 KB'],
    [14 * 1024 + 300, '14 KB'],
    [Math.round(3.2 * 1024 * 1024), '3,2 MB'],
    [20 * 1024 * 1024, '20,0 MB'],
  ])('%d bytes → %s', (bytes, label) => expect(formatSize(bytes)).toBe(label))
})
