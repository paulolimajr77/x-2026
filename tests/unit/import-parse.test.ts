import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { TEMPLATE_COLUMNS, mapHeaders } from '@/lib/import/columns'
import { MAX_FILE_BYTES, parseSheet } from '@/lib/import/parse'
import { templateCsv, templateHeaders, templateXlsx } from '@/lib/import/template'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'

const bytes = (text: string) => new TextEncoder().encode(text)

async function xlsx(rows: unknown[][]): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('Folha')
  for (const row of rows) sheet.addRow(row)
  book.addWorksheet('Outra').addRow(['Nome', 'Telefone'])
  return new Uint8Array(await book.xlsx.writeBuffer())
}

describe('parseSheet: CSV', () => {
  it('lê CSV com ";" e BOM, com o número da linha do arquivo', async () => {
    const rows = await parseSheet(
      bytes(
        '\uFEFFNome;Telemóvel;NIF;Morada\r\nMaria Silva;912 345 678;123456789;"Rua A; 2"\r\n\r\nRui;913\r\n',
      ),
      'pacientes.csv',
    )
    expect(rows).toEqual([
      {
        line: 2,
        values: {
          name: 'Maria Silva',
          phone: '912 345 678',
          tax_id: '123456789',
          street: 'Rua A; 2',
        },
      },
      { line: 4, values: { name: 'Rui', phone: '913', tax_id: '', street: '' } },
    ])
  })

  it('lê CSV com "," e ignora coluna desconhecida', async () => {
    const rows = await parseSheet(bytes('Nome,Telefone,Saldo\nAna,912345678,10\n'), 'A.CSV')
    expect(rows).toEqual([{ line: 2, values: { name: 'Ana', phone: '912345678' } }])
  })

  it('lê CSV salvo pelo Excel em Windows-1252', async () => {
    const latin = Uint8Array.from(
      [...'Nome;Telemóvel\nJoão;912345678\n'].map((c) => c.charCodeAt(0)),
    )
    expect((await parseSheet(latin, 'a.csv'))[0].values.name).toBe('João')
  })

  it('3001 linhas é demais; 3000 passam', async () => {
    const file = (n: number) => bytes('Nome;Telefone\n' + 'Ana;912345678\n'.repeat(n))
    await expect(parseSheet(file(3001), 'a.csv')).rejects.toThrow('too_many_rows')
    expect(await parseSheet(file(3000), 'a.csv')).toHaveLength(3000)
  })

  it('recusa arquivo grande, de outro tipo, binário, sem títulos obrigatórios ou sem linhas', async () => {
    await expect(parseSheet(new Uint8Array(MAX_FILE_BYTES + 1), 'a.csv')).rejects.toThrow(
      'file_too_large',
    )
    await expect(parseSheet(bytes('Nome;Telefone\nA;1'), 'a.txt')).rejects.toThrow('invalid_file')
    await expect(parseSheet(bytes('Nome;Telefone\n\u0000\u0001'), 'a.csv')).rejects.toThrow(
      'invalid_file',
    )
    await expect(parseSheet(bytes('Nome;E-mail\nAna;a@b.pt'), 'a.csv')).rejects.toThrow(
      'missing_columns',
    )
    await expect(parseSheet(bytes('Nome;Telefone\n;\n'), 'a.csv')).rejects.toThrow('empty_file')
    await expect(parseSheet(bytes(''), 'a.csv')).rejects.toThrow('empty_file')
    await expect(parseSheet(bytes('Nome;Telefone\n"Ana;1'), 'a.csv')).rejects.toThrow(
      'invalid_file',
    )
  })
})

describe('parseSheet: CSV hostil (um processo atende todas as clínicas)', () => {
  async function fails(text: string, code: string) {
    const start = performance.now()
    await expect(parseSheet(bytes(text), 'a.csv')).rejects.toThrow(code)
    expect(performance.now() - start).toBeLessThan(1000)
  }

  it('aspas malformadas são recusadas sem tempo quadrático', async () => {
    await fails('"' + '"x'.repeat(30_000) + ' '.repeat(100_000) + ';', 'invalid_file')
    await fails('Nome;Telefone\n"Ana"x;1\n', 'invalid_file')
  })

  it('linhas em branco aos montes têm teto', async () => {
    await fails('Nome;Telefone\n' + '\n'.repeat(1_000_000), 'too_many_rows')
  })

  it('para na coluna 101', async () => {
    await fails('Nome;Telefone\n' + ';'.repeat(2_000_000), 'invalid_file')
    await fails(';'.repeat(2_000_000), 'invalid_file')
  })

  it('para na linha de dados 3001, sem ler o resto', async () => {
    await fails('Nome;Telefone\n' + 'Ana;1\n'.repeat(3001) + '"', 'too_many_rows')
  })

  it('aspas escapadas, quebra dentro da célula, CR sozinho e aspas no meio do texto', async () => {
    const rows = await parseSheet(
      bytes('"Nome";"Telefone"\r"Ana ""Nita""\nSilva";"1"\rRui "Zé";2'),
      'a.csv',
    )
    expect(rows).toEqual([
      { line: 2, values: { name: 'Ana "Nita"\nSilva', phone: '1' } },
      { line: 3, values: { name: 'Rui "Zé"', phone: '2' } },
    ])
  })
})

describe('parseSheet: XLSX', () => {
  it('lê a primeira planilha, com número, data, link e fórmula', async () => {
    const data = await xlsx([
      ['Nome *', 'Telemóvel *', 'E-mail', 'Data de nascimento', 'Profissão'],
      [
        { richText: [{ text: 'Maria ' }, { text: 'Silva' }] },
        912345678,
        { text: 'maria@exemplo.pt', hyperlink: 'mailto:maria@exemplo.pt' },
        new Date('1988-03-25T00:00:00Z'),
        { formula: '1+1', result: 'Atriz' },
      ],
    ])
    expect(await parseSheet(data, 'a.xlsx')).toEqual([
      {
        line: 2,
        values: {
          name: 'Maria Silva',
          phone: '912345678',
          email: 'maria@exemplo.pt',
          birth_date: '1988-03-25',
          occupation: 'Atriz',
        },
      },
    ])
  })

  it('vale a assinatura, não o nome', async () => {
    await expect(parseSheet(bytes('Nome;Telefone\nAna;1'), 'a.xlsx')).rejects.toThrow(
      'invalid_file',
    )
    await expect(parseSheet(bytes('PK isto não é um zip'), 'a.xlsx')).rejects.toThrow(
      'invalid_file',
    )
    const data = await xlsx([
      ['Nome', 'Telefone'],
      ['Ana', '1'],
    ])
    await expect(parseSheet(data, 'a.zip')).rejects.toThrow('invalid_file')
    expect(await parseSheet(data, 'a.csv')).toHaveLength(1)
  })
})

describe('modelo da planilha', () => {
  it.each([
    ['pt-BR', ptBR],
    ['pt-PT', ptPT],
  ])('%s: os 17 títulos do modelo são reconhecidos na ordem', async (_, messages) => {
    const headers = templateHeaders((column) => messages.patientImport.columns[column])
    expect(mapHeaders(headers)).toEqual({
      columns: [...TEMPLATE_COLUMNS],
      missing: [],
      duplicated: [],
    })
    expect(headers[0]).toMatch(/ \*$/)
    for (const file of [
      { name: 'm.csv', data: bytes(templateCsv(headers)) },
      { name: 'm.xlsx', data: await templateXlsx(headers) },
    ]) {
      await expect(parseSheet(file.data, file.name)).rejects.toThrow('empty_file')
    }
  })
})
