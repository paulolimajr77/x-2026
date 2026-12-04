import { redirect } from 'next/navigation'

// O menu aponta para /financeiro; a primeira tela é a de lançamentos, que confere a permissão.
export default function FinancePage() {
  redirect('/financeiro/lancamentos')
}
