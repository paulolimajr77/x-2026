import { notFound } from 'next/navigation'
import { PlaygroundDemo } from '@/components/layout/playground-demo'

// Página de demonstração dos componentes de layout, só para o E2E. Em qualquer outro
// ambiente a variável não existe e a rota some (404).
export default function PlaygroundPage() {
  if (process.env.E2E_UI_PLAYGROUND !== 'true') notFound()
  return <PlaygroundDemo />
}
