// Planilha .xlsx hostil: um processo atende todas as clínicas, então nenhum arquivo enviado
// pode estourar a memória. Os arquivos são montados aqui, byte a byte.
import { crc32, deflateRawSync } from 'node:zlib'
import ExcelJS from 'exceljs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseSheet } from '@/lib/import/parse'

type Entry = { name: string; data: string | Buffer; comment?: Buffer }

function endRecord(count: number, size: number, offset: number): Buffer {
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return end
}

function zipParts(entries: Entry[], base = 0) {
  const locals: Buffer[] = []
  const central: Buffer[] = []
  let offset = base
  for (const { name, data, comment = Buffer.alloc(0) } of entries) {
    const raw = Buffer.from(data)
    const packed = deflateRawSync(raw)
    const label = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(8, 8)
    local.writeUInt32LE(crc32(raw), 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(label.length, 26)
    const head = Buffer.alloc(46)
    head.writeUInt32LE(0x02014b50, 0)
    head.writeUInt16LE(20, 6)
    local.copy(head, 10, 8, 28)
    head.writeUInt16LE(comment.length, 32)
    head.writeUInt32LE(offset, 42)
    locals.push(local, label, packed)
    central.push(head, label, comment)
    offset += local.length + label.length + packed.length
  }
  return { locals: Buffer.concat(locals), central: Buffer.concat(central), offset }
}

function zip(entries: Entry[]): Buffer {
  const { locals, central, offset } = zipParts(entries)
  return Buffer.concat([locals, central, endRecord(entries.length, central.length, offset)])
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

type Book = {
  rows: string
  before?: string
  after?: string
  workbook?: string
  pr?: string
  shared?: string
  styles?: string
}

function book({ rows, before = '', after = '', workbook = '', pr = '', shared, styles }: Book) {
  const rel = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`
  const entries: Entry[] = [
    {
      name: 'xl/workbook.xml',
      data: `<workbook xmlns="${MAIN}" xmlns:r="${REL}">${pr}<sheets><sheet name="F" sheetId="1" r:id="rId1"/></sheets>${workbook}</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('rId1', 'worksheet', 'worksheets/sheet1.xml')}${shared === undefined ? '' : rel('rId2', 'sharedStrings', 'sharedStrings.xml')}${styles === undefined ? '' : rel('rId3', 'styles', '/xl/styles.xml')}</Relationships>`,
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: `<worksheet xmlns="${MAIN}">${before}<sheetData>${rows}</sheetData>${after}</worksheet>`,
    },
  ]
  if (shared !== undefined) {
    entries.push({ name: 'xl/sharedStrings.xml', data: `<sst xmlns="${MAIN}">${shared}</sst>` })
  }
  if (styles !== undefined) {
    entries.push({
      name: 'xl/styles.xml',
      data: `<styleSheet xmlns="${MAIN}">${styles}</styleSheet>`,
    })
  }
  return zip(entries)
}

const text = (ref: string, value: string) =>
  `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`
const row = (n: number, ...cells: string[]) => `<row r="${n}">${cells.join('')}</row>`
const HEADER = row(1, text('A1', 'Nome'), text('B1', 'Telefone'))
const ANA = row(2, text('A2', 'Ana'), text('B2', '912345678'))
const ONLY_ANA = [{ line: 2, values: { name: 'Ana', phone: '912345678' } }]

afterEach(() => vi.restoreAllMocks())

function spyExcelLoad() {
  const proto = Object.getPrototypeOf(new ExcelJS.Workbook().xlsx) as ExcelJS.Xlsx
  return vi.spyOn(proto, 'load')
}

describe('xlsx hostil: intervalos que o leitor genérico expande célula a célula', () => {
  it('célula mesclada não repete o valor nas vizinhas', async () => {
    const data = book({
      rows: HEADER + ANA,
      after: '<mergeCells><mergeCell ref="A2:B4"/></mergeCells>',
    })
    expect(await parseSheet(data, 'a.xlsx')).toEqual(ONLY_ANA)
  })

  it.each<[string, Partial<Book>]>([
    ['mesclagem', { after: '<mergeCells><mergeCell ref="A1:XFD1048576"/></mergeCells>' }],
    ['coluna', { before: '<cols><col min="1" max="2000000000" width="9"/></cols>' }],
    [
      'validação',
      {
        after:
          '<dataValidations><dataValidation type="list" sqref="A1:XFD1048576"><formula1>"a"</formula1></dataValidation></dataValidations>',
      },
    ],
    [
      'nome definido',
      {
        workbook:
          '<definedNames><definedName name="x">F!$A$1:$XFD$1048576</definedName></definedNames>',
      },
    ],
    [
      'formato condicional e link',
      {
        after:
          '<conditionalFormatting sqref="A1:XFD1048576"/><hyperlinks><hyperlink ref="A1:XFD1048576" location="F!A1"/></hyperlinks>',
      },
    ],
  ])('%s em toda a planilha é ignorada e o arquivo é lido', async (_, extra) => {
    const load = spyExcelLoad()
    expect(await parseSheet(book({ rows: HEADER + ANA, ...extra }), 'a.xlsx')).toEqual(ONLY_ANA)
    // O arquivo recebido nunca é entregue ao leitor genérico.
    expect(load).not.toHaveBeenCalled()
  })
})

describe('xlsx hostil: zip', () => {
  it('recusa ZIP64, que faria outro leitor ver um segundo índice escondido', async () => {
    const sheet = (name: string) =>
      book({ rows: HEADER + row(2, text('A2', name), text('B2', '1')) })
    const hidden = sheet('Escondido')
    const cut = hidden.length - 22
    const hiddenSize = hidden.readUInt32LE(cut + 12)
    const hiddenOffset = hidden.readUInt32LE(cut + 16)
    const count = hidden.readUInt16LE(cut + 10)

    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064b50, 0)
    locator.writeBigUInt64LE(BigInt(cut), 8)
    locator.writeUInt32LE(1, 16)
    const base = cut + 62
    const decoy: Entry = { name: 'x', data: 'x', comment: locator }
    const parts = zipParts([decoy], base)
    const length = parts.locals.length + parts.central.length

    const record = Buffer.alloc(62)
    record.writeUInt32LE(0x06064b50, 0)
    record.writeBigUInt64LE(BigInt(44 + length - 14), 4)
    record.writeBigUInt64LE(BigInt(count), 24)
    record.writeBigUInt64LE(BigInt(count), 32)
    record.writeBigUInt64LE(BigInt(hiddenSize), 40)
    record.writeBigUInt64LE(BigInt(hiddenOffset), 48)
    record.writeUInt32LE(length - 20, 58)

    const end = endRecord(1, parts.central.length, parts.offset)
    for (const at of [4, 6, 8]) end.writeUInt16LE(0xffff, at)
    const data = Buffer.concat([hidden.subarray(0, cut), record, parts.locals, parts.central, end])
    await expect(parseSheet(data, 'a.xlsx')).rejects.toThrow('invalid_file')
  })

  it.each<[string, (end: Buffer) => void]>([
    ['disco diferente de zero', (end) => end.writeUInt16LE(1, 4)],
    ['contagens que não batem', (end) => end.writeUInt16LE(9, 8)],
    ['comentário que não existe', (end) => end.writeUInt16LE(5, 20)],
    ['posição ZIP64', (end) => end.writeUInt32LE(0xffffffff, 16)],
  ])('recusa fim de zip com %s', async (_, damage) => {
    const data = book({ rows: HEADER + ANA })
    damage(data.subarray(data.length - 22))
    await expect(parseSheet(data, 'a.xlsx')).rejects.toThrow('invalid_file')
  })

  it('mede o que sai de verdade: parte que passa do teto é interrompida', async () => {
    const data = book({ rows: HEADER + ANA, after: `<!--${' '.repeat(31 * 1024 * 1024)}-->` })
    // O cabeçalho mente: diz que a parte é minúscula.
    for (
      let at = data.indexOf('PK\u0001\u0002');
      at >= 0;
      at = data.indexOf('PK\u0001\u0002', at + 4)
    ) {
      data.writeUInt32LE(10, at + 24)
    }
    await expect(parseSheet(data, 'a.xlsx')).rejects.toThrow('invalid_file')
  })
})

describe('texto grande demais por célula', () => {
  const huge = 'a'.repeat(100_000)

  it('xlsx: texto compartilhado repetido é cortado em 1000 caracteres', async () => {
    const shared = `<si><t>${huge}</t></si>`
    const ref = (at: string) => `<c r="${at}" t="s"><v>0</v></c>`
    const rows = [2, 3, 4].map((n) => row(n, ref(`A${n}`), ref(`B${n}`))).join('')
    const read = await parseSheet(book({ rows: HEADER + rows, shared }), 'a.xlsx')
    expect(read).toHaveLength(3)
    for (const { values } of read) expect(values.name).toHaveLength(1000)
  })

  it('xlsx: trechos formatados e texto na própria célula também são cortados', async () => {
    const shared = `<si>${`<r><t>${'b'.repeat(600)}</t></r>`.repeat(5)}</si>`
    const rows = row(2, '<c r="A2" t="s"><v>0</v></c>', text('B2', huge))
    const [read] = await parseSheet(book({ rows: HEADER + rows, shared }), 'a.xlsx')
    expect(read.values.name).toHaveLength(1000)
    expect(read.values.phone).toHaveLength(1000)
  })

  it('csv: célula cortada em 1000 caracteres', async () => {
    const data = new TextEncoder().encode(`Nome;Telefone\n${huge};912345678\n`)
    const [read] = await parseSheet(data, 'a.csv')
    expect(read.values.name).toHaveLength(1000)
  })

  it('xlsx: total dos textos compartilhados tem teto', async () => {
    const shared = `<si><t>${'a'.repeat(11_000_000)}</t></si>`
    const data = book({ rows: HEADER + ANA, shared })
    await expect(parseSheet(data, 'a.xlsx')).rejects.toThrow('invalid_file')
  })
})

describe('xlsx hostil: elementos sem fim', () => {
  it('recusa células vazias aos montes', async () => {
    const data = book({ rows: HEADER + ANA + row(3, '<c/>'.repeat(1_100_000)) })
    await expect(parseSheet(data, 'a.xlsx')).rejects.toThrow('too_many_rows')
  })

  it('recusa linhas vazias aos montes', async () => {
    const data = book({ rows: HEADER + ANA + '<row/>'.repeat(210_000) })
    await expect(parseSheet(data, 'a.xlsx')).rejects.toThrow('too_many_rows')
  })

  it('linhas e células só de formatação não recusam planilha com poucos pacientes', async () => {
    const blank = `<row>${'<c s="0"/>'.repeat(10)}</row>`
    const data = book({ rows: HEADER + ANA + blank.repeat(60_000) })
    expect(await parseSheet(data, 'a.xlsx')).toEqual(ONLY_ANA)
  })

  it('recusa XML fundo demais ou com atributos demais', async () => {
    const deep = book({ rows: HEADER + ANA, after: '<a>'.repeat(200) + '</a>'.repeat(200) })
    await expect(parseSheet(deep, 'a.xlsx')).rejects.toThrow('invalid_file')
    const attributes = Array.from({ length: 500 }, (_, i) => `a${i}=""`).join(' ')
    const wide = book({ rows: HEADER + ANA, after: `<a ${attributes}/>` })
    await expect(parseSheet(wide, 'a.xlsx')).rejects.toThrow('invalid_file')
  })

  it('3000 linhas passam e 3001 não', async () => {
    const file = (n: number) =>
      book({
        rows:
          HEADER +
          Array.from({ length: n }, (_, i) => row(i + 2, text(`A${i + 2}`, 'Ana'))).join(''),
      })
    expect(await parseSheet(file(3000), 'a.xlsx')).toHaveLength(3000)
    await expect(parseSheet(file(3001), 'a.xlsx')).rejects.toThrow('too_many_rows')
  })
})

describe('xlsx hostil: estilos', () => {
  const file = (styles: string) => book({ rows: HEADER + ANA, styles })

  it('formato enorme usado por muitos estilos é avaliado uma vez só', async () => {
    const data = file(
      `<numFmts><numFmt numFmtId="164" formatCode="${'['.repeat(100_000)}"/></numFmts>` +
        `<cellXfs>${'<xf numFmtId="164"/>'.repeat(60_000)}</cellXfs>`,
    )
    const start = performance.now()
    expect(await parseSheet(data, 'a.xlsx')).toEqual(ONLY_ANA)
    expect(performance.now() - start).toBeLessThan(1000)
  })

  it.each([
    ['cellXfs', `<cellXfs>${'<xf numFmtId="0"/>'.repeat(65_537)}</cellXfs>`],
    ['numFmts', `<numFmts>${'<numFmt numFmtId="1"/>'.repeat(65_537)}</numFmts>`],
  ])('recusa %s sem fim', async (_, styles) => {
    await expect(parseSheet(file(styles), 'a.xlsx')).rejects.toThrow('invalid_file')
  })
})

describe('xlsx legítimo', () => {
  const styles =
    '<numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0 [$€-816]"/></numFmts>' +
    '<cellStyleXfs><xf numFmtId="14"/></cellStyleXfs>' +
    '<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs>'
  const header = row(1, text('A1', 'Nome'), text('B1', 'Telefone'), text('C1', 'Nascimento'))
  const born = (cell: string) =>
    row(2, text('A2', 'Ana'), '<c r="B2"><v>9.12345678E8</v></c>', cell)
  const read = async (extra: Book) =>
    (await parseSheet(book({ styles, ...extra }), 'a.xlsx'))[0].values

  it.each([
    ['formato de data do Excel', '<c r="C2" s="1"><v>32227</v></c>', '1988-03-25'],
    ['formato de data próprio', '<c r="C2" s="2"><v>32227.5</v></c>', '1988-03-25'],
    ['data em texto ISO', '<c r="C2" t="d"><v>1988-03-25T00:00:00Z</v></c>', '1988-03-25'],
    ['número com moeda não é data', '<c r="C2" s="3"><v>32227</v></c>', '32227'],
    ['fórmula vale o resultado', '<c r="C2" t="str"><f>A1</f><v>x</v></c>', 'x'],
    ['erro fica vazio', '<c r="C2" t="e"><v>#N/A</v></c>', ''],
    ['verdadeiro/falso', '<c r="C2" t="b"><v>1</v></c>', 'true'],
  ])('%s', async (_, cell, expected) => {
    const values = await read({ rows: header + born(cell) })
    expect(values).toEqual({ name: 'Ana', phone: '912345678', birth_date: expected })
  })

  it('decodifica os caracteres escritos como _xHHHH_', async () => {
    const [ana] = await parseSheet(
      book({
        rows: HEADER + row(2, '<c r="A2" t="s"><v>0</v></c>', text('B2', '9_x0031_')),
        shared: '<si><t>Ana_x000D_Silva _x005F_x000D_</t></si>',
      }),
      'a.xlsx',
    )
    expect(ana.values).toEqual({ name: 'Ana\rSilva _x000D_', phone: '91' })
  })

  it('datas contadas a partir de 1904', async () => {
    const values = await read({
      pr: '<workbookPr date1904="1"/>',
      rows: header + born('<c r="C2" s="1"><v>30765</v></c>'),
    })
    expect(values.birth_date).toBe('1988-03-25')
  })

  it('aceita prefixo de namespace, célula sem referência, buracos e fonética', async () => {
    const data = zip([
      {
        name: 'xl/workbook.xml',
        data: `<x:workbook xmlns:x="${MAIN}" xmlns:q="${REL}"><x:sheets><x:sheet name="F" sheetId="1" q:id="a"/></x:sheets></x:workbook>`,
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: `<Relationships><Relationship Id="b" Type="${REL}/sharedStrings" Target="s.xml"/><Relationship Id="a" Type="${REL}/worksheet" Target="/xl/f.xml"/></Relationships>`,
      },
      {
        name: 'xl/f.xml',
        data: `<x:worksheet xmlns:x="${MAIN}"><x:sheetData><x:row><x:c t="s"><x:v>0</x:v></x:c><x:c t="s"><x:v>1</x:v></x:c></x:row><x:row r="4"><x:c r="B4"><x:v>912</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
      },
      {
        name: 'xl/s.xml',
        data: `<x:sst xmlns:x="${MAIN}"><x:si><x:t>Nome</x:t><x:rPh><x:t>zzz</x:t></x:rPh></x:si><x:si><x:r><x:t>Tele</x:t></x:r><x:r><x:t>fone</x:t></x:r></x:si></x:sst>`,
      },
    ])
    expect(await parseSheet(data, 'a.xlsx')).toEqual([
      { line: 4, values: { name: '', phone: '912' } },
    ])
  })
})

// Arquivos minúsculos que travavam ou derrubavam o processo (a causa está no leitor de XML):
// contam-se os caracteres caros antes de interpretar.
describe('xlsx hostil: XML pequeno no disco e caro de ler', () => {
  const refused = (data: Buffer) =>
    expect(parseSheet(data, 'a.xlsx')).rejects.toThrow('invalid_file')

  it('retornos de carro aos montes', async () => {
    await refused(book({ rows: HEADER + ANA, after: '\r'.repeat(150_000) }))
  })

  it('entidades aos montes', async () => {
    await refused(book({ rows: HEADER + ANA, after: `<x>${'&lt;'.repeat(250_000)}</x>` }))
  })

  it('elementos aos montes', async () => {
    await refused(book({ rows: HEADER + ANA, after: '<a/>'.repeat(1_300_000) }))
  })

  it('planilhas e relações aos montes', async () => {
    const workbook = `<sheets>${'<sheet r:id="a"/>'.repeat(1_001)}</sheets>`
    await refused(book({ rows: HEADER + ANA, workbook }))
  })

  it('acima do teto descomprimido', async () => {
    await refused(book({ rows: HEADER + ANA, after: `<x>${' '.repeat(13 * 1024 * 1024)}</x>` }))
  })

  it('o que uma planilha de verdade tem continua a passar', async () => {
    const note = `<x>${'a &amp; b\r\n'.repeat(5_000)}</x>`
    const [read] = await parseSheet(book({ rows: HEADER + ANA, after: note }), 'a.xlsx')
    expect(read.values.name).toBe('Ana')
  })
})
