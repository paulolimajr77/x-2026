// 2.4n: o arquivo do aviso do navegador chega à produção: a imagem copia public/ e o proxy o deixa
// passar sem login (o navegador o busca sem a página); as rotas de aviso respondem 401, não o login.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('publicação do aviso do navegador', () => {
  it('o Dockerfile copia public/ para a imagem final', () => {
    expect(readFileSync('Dockerfile', 'utf8')).toMatch(
      /COPY --from=build [^\n]*\/app\/public \.\/public/,
    )
  })
  it('o proxy deixa /notify-sw.js e as rotas de aviso responderem sem desviar para o login', () => {
    const proxy = readFileSync('proxy.ts', 'utf8')
    expect(proxy).toContain("'/notify-sw.js'")
    expect(proxy).toContain("'/api/v1/inbox/'")
    expect(proxy).toContain("'/api/v1/conversations/'")
  })
})
