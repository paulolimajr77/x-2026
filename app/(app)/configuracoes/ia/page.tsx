import { redirect } from 'next/navigation'

// A tela mudou de lugar (2.6c): quem tem o endereço antigo cai na nova, que confere o acesso.
export default function OldAiSettingsPage() {
  redirect('/ia/provedores')
}
