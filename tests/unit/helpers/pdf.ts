// PDFs mínimos e válidos para os testes (sem biblioteca de escrita de PDF).
type Page = { text?: string[]; image?: boolean }

/** Uma página por item; `image` desenha só um retângulo (PDF escaneado: nenhuma letra para ler). */
export function makePdf(pages: Page[]): Uint8Array {
  const objects: string[] = []
  const add = (body: string) => objects.push(body) // o número do objeto é a posição + 1
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add(
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  )
  pages.forEach((page, i) => {
    const content = page.image
      ? '0.5 g 72 600 200 100 re f'
      : `BT /F1 12 Tf 72 720 Td 14 TL ${(page.text ?? []).map((l) => `(${l}) Tj T*`).join(' ')} ET`
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + i * 2} 0 R ` +
        `/Resources << /Font << /F1 ${3 + pages.length * 2} 0 R >> >> >>`,
    )
    add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
    void i
  })
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')

  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new TextEncoder().encode(out)
}
