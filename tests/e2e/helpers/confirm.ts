import { expect, type Locator, type Page } from '@playwright/test'

// Regra do dono (05/12/2026): inativar ou excluir abre uma janela de confirmação antes de gravar.
// Estes auxiliares descrevem essa janela para os E2E: ela existe, diz o que será afetado, tem
// "Cancelar" e o botão da ação; "Cancelar" não grava.

// A janela de confirmação é a única com `data-confirm` (o painel lateral também tem "Cancelar").
export const confirmModal = (page: Page): Locator =>
  page.locator('[role="dialog"][data-confirm]').last()

/** A janela abriu e cita o que será afetado. */
export async function expectConfirm(page: Page, mention: string | RegExp) {
  const dialog = confirmModal(page)
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText(mention)
  return dialog
}

/** "Cancelar": a janela fecha e nada foi gravado (quem chama confere o estado). */
export async function dismiss(page: Page) {
  await confirmModal(page).getByRole('button', { name: 'Cancelar', exact: true }).click()
  await expect(page.locator('[role="dialog"][data-confirm]')).toHaveCount(0)
}

/** O botão da ação dentro da janela de confirmação. */
export async function accept(page: Page, label: string) {
  const dialog = confirmModal(page)
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: label, exact: true }).click()
}
