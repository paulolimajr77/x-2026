// Envio de um arquivo para a rota (uma requisição por arquivo). A clínica da tela vai na URL só
// para o servidor comparar com a ativa. Qualquer falha de rede vira a chave `generic`.
export type UploadResult = { ok: true; id: string } | { ok: false; error: string }

export async function uploadMaterial(
  clinic: string,
  file: File,
  name: string,
): Promise<UploadResult> {
  const form = new FormData()
  form.set('name', name)
  form.set('file', file)
  try {
    const response = await fetch(`/api/knowledge/upload?clinic=${encodeURIComponent(clinic)}`, {
      method: 'POST',
      body: form,
    })
    const body = (await response.json()) as UploadResult
    return body.ok ? body : { ok: false, error: body.error ?? 'generic' }
  } catch {
    return { ok: false, error: 'generic' }
  }
}
