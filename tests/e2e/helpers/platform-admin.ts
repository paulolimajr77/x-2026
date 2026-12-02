// Administrador da plataforma PRÓPRIO destes testes (banco LOCAL). Outro usuário, para não
// disputar os fatores de MFA com o admin.spec.ts quando os arquivos rodam em paralelo.
import { expect, type Page } from '@playwright/test'
import ptBR from '../../../messages/pt-BR.json' with { type: 'json' }
import { db } from './db'
import { totp } from './totp'

export const DEV_PASSWORD = 'senha-dev-local-123'

/** Cria (se faltar) um administrador da plataforma sem clínica, com senha de desenvolvimento. */
export async function ensurePlatformAdmin(id: string, email: string): Promise<void> {
  await db(
    `insert into auth.users (
       instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
       confirmation_token, recovery_token, email_change_token_new, email_change,
       email_change_token_current, phone_change, phone_change_token, reauthentication_token
     ) values (
       '00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2,
       extensions.crypt($3, extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
       '', '', '', '', '', '', '', ''
     ) on conflict (id) do nothing`,
    [id, email, DEV_PASSWORD],
  )
  await db(
    `insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
     select gen_random_uuid(), u.id, u.id::text, 'email',
             jsonb_build_object('sub', u.id::text, 'email', u.email), now(), now(), now()
        from auth.users u where u.id = $1::uuid
     on conflict do nothing`,
    [id],
  )
  await db(
    `insert into public.platform_admins (user_id, reason) values ($1, 'usuário de teste E2E')
     on conflict do nothing`,
    [id],
  )
}

/** Entra com e-mail e senha e cadastra um segundo fator novo em /admin/mfa. */
export async function platformLoginWithMfa(page: Page, id: string, email: string) {
  await db('delete from auth.mfa_factors where user_id = $1', [id])
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(email)
  await page.locator('input[type="password"]').fill(DEV_PASSWORD)
  await page.getByRole('button', { name: ptBR.login.submit, exact: true }).click()
  await expect(page).toHaveURL(/\/no-clinic$/)
  await page.goto('/admin')
  await expect(page).toHaveURL(/\/admin\/mfa$/)
  const secret = (await page.getByTestId('mfa-secret').textContent())?.trim() ?? ''
  expect(secret.length).toBeGreaterThan(10)
  await page.getByLabel(ptBR.admin.mfa.code).fill(totp(secret))
  await page.getByRole('button', { name: ptBR.admin.mfa.verify }).click()
  await expect(page).toHaveURL(/\/admin$/)
}
