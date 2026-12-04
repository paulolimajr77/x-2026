// Matriz de um perfil na tela (tarefa 1.7). Módulo puro: espelha as regras que o BANCO aplica
// (gatilhos de role_permissions): dependência, alcance "equipe" não depende de "só os meus",
// chave restrita só é concedida por quem a tem. Quem decide continua sendo o banco.
import {
  PERMISSION_AREAS,
  PERMISSION_KEYS,
  PERMISSIONS,
  isPermissionKey,
  type PermissionArea,
  type PermissionKey,
  type PermissionScope,
} from './catalog'

export type Grant = { scope?: PermissionScope; level?: string }
/** Presente = concedida. */
export type GrantState = Partial<Record<PermissionKey, Grant>>

export type LockReason =
  null | { kind: 'dependency'; needs: PermissionKey[] } | { kind: 'restricted' }

export type GrantRow = { permission_key: string; scope: string | null; level: string | null }
export type GrantPayload = { key: PermissionKey } & Grant

const dependsOn = (key: PermissionKey) => PERMISSIONS[key].dependsOn as readonly PermissionKey[]
const levelsOf = (key: PermissionKey) => PERMISSIONS[key].levels as readonly string[] | null

/** Tudo de que a chave depende, direta ou indiretamente, na ordem do catálogo. */
function chainOf(key: PermissionKey): PermissionKey[] {
  const found = new Set<PermissionKey>()
  const visit = (k: PermissionKey) => {
    for (const dep of dependsOn(k)) {
      if (!found.has(dep)) {
        found.add(dep)
        visit(dep)
      }
    }
  }
  visit(key)
  return PERMISSION_KEYS.filter((k) => found.has(k))
}

/** Tudo que depende da chave, direta ou indiretamente. */
const dependentsOf = (key: PermissionKey) =>
  PERMISSION_KEYS.filter((other) => chainOf(other).includes(key))

// Só o Administrador(a) altera perfis, gerencia a equipe e vê os perfis de acesso: as chaves
// antigas (roles_edit, roles_view, team_manage) continuam no catálogo (e nos perfis que as têm,
// nada se apaga), mas não aparecem na matriz, não contam e não vão em cópia.
const OFF_MATRIX: ReadonlySet<PermissionKey> = new Set([
  'clinic_settings.roles_edit',
  'clinic_settings.roles_view',
  'clinic_settings.team_manage',
])

/** As permissões que a matriz mostra numa área. */
export const keysOfArea = (area: PermissionArea) =>
  PERMISSION_KEYS.filter((key) => PERMISSIONS[key].area === area && !OFF_MATRIX.has(key))

export const missingDependencies = (key: PermissionKey, state: GrantState) =>
  chainOf(key).filter((dep) => !state[dep])

/** Maior alcance que a chave pode ter: 'own' se alguma dependência é "só os meus". */
export const maxScope = (state: GrantState, key: PermissionKey): PermissionScope =>
  chainOf(key).some((dep) => state[dep]?.scope === 'own') ? 'own' : 'team'

function newGrant(state: GrantState, key: PermissionKey): Grant {
  const levels = levelsOf(key)
  return {
    ...(PERMISSIONS[key].hasScope ? { scope: maxScope(state, key) } : {}),
    ...(levels ? { level: levels[levels.length - 1] } : {}),
  }
}

/** Há permissão ligada, com alcance, que depende desta (e por isso segue o alcance dela). */
export const limitsDependents = (state: GrantState, key: PermissionKey) =>
  dependentsOf(key).some((other) => state[other] && PERMISSIONS[other].hasScope)

/**
 * Ligar sem as dependências não muda nada; ligar usa o alcance da equipe (ou "só os meus",
 * se a dependência é assim) e o maior nível; desligar tira a chave e as que dependem dela.
 */
export function toggle(state: GrantState, key: PermissionKey, on: boolean): GrantState {
  if (on) {
    if (state[key] || missingDependencies(key, state).length > 0) return state
    return { ...state, [key]: newGrant(state, key) }
  }
  const next = { ...state }
  for (const gone of [key, ...dependentsOf(key)]) delete next[gone]
  return next
}

/** Troca o alcance. Estreitar para "só os meus" estreita junto quem depende da chave. */
export function setScope(
  state: GrantState,
  key: PermissionKey,
  scope: PermissionScope,
): GrantState {
  const grant = state[key]
  if (!grant || !PERMISSIONS[key].hasScope) return state
  if (scope === 'team' && maxScope(state, key) === 'own') return state
  const next: GrantState = { ...state, [key]: { ...grant, scope } }
  if (scope === 'own') {
    for (const other of dependentsOf(key)) {
      const dependent = next[other]
      if (dependent?.scope === 'team') next[other] = { ...dependent, scope: 'own' }
    }
  }
  return next
}

/** Escolhe o nível de uma chave com níveis; 'none' desliga. */
export function setLevel(state: GrantState, key: PermissionKey, level: string): GrantState {
  if (!levelsOf(key)?.includes(level)) return state
  if (level === 'none') return toggle(state, key, false)
  const on = toggle(state, key, true)
  const grant = on[key]
  return grant ? { ...on, [key]: { ...grant, level } } : state
}

export function areaSummary(
  state: GrantState,
  area: PermissionArea,
): { granted: number; total: number } {
  const keys = keysOfArea(area)
  return { granted: keys.filter((key) => state[key]).length, total: keys.length }
}

export const grantedAreas = (state: GrantState) =>
  PERMISSION_AREAS.filter((area) => areaSummary(state, area).granted > 0).length

/** Por que a chave não pode ser LIGADA. Restrita que o usuário não tem vem antes. */
export function lockReason(
  key: PermissionKey,
  state: GrantState,
  mine: ReadonlyMap<PermissionKey, unknown>,
): LockReason {
  if (PERMISSIONS[key].restricted && !mine.has(key)) return { kind: 'restricted' }
  const needs = missingDependencies(key, state)
  return needs.length > 0 ? { kind: 'dependency', needs } : null
}

/** O perfil protegido tem tudo, com o alcance da equipe e o maior nível. */
export const fullState = (): GrantState =>
  PERMISSION_KEYS.reduce<GrantState>(
    (state, key) => ({ ...state, [key]: newGrant(state, key) }),
    {},
  )

export function fromRows(rows: readonly GrantRow[]): GrantState {
  const state: GrantState = {}
  for (const row of rows) {
    if (!isPermissionKey(row.permission_key)) continue
    state[row.permission_key] = {
      ...(row.scope === 'own' || row.scope === 'team' ? { scope: row.scope } : {}),
      ...(row.level ? { level: row.level } : {}),
    }
  }
  return state
}

/** O que vai para save_role, na ordem do catálogo. */
export const toGrants = (state: GrantState): GrantPayload[] =>
  PERMISSION_KEYS.filter((key) => state[key]).map((key) => ({ key, ...state[key] }))

/** Ponto de partida de uma cópia: sem o que está fora da matriz e sem restritas que faltam. */
export function duplicateState(
  source: GrantState,
  mine: ReadonlyMap<PermissionKey, unknown>,
): { state: GrantState; dropped: PermissionKey[] } {
  const dropped = PERMISSION_KEYS.filter(
    (key) => source[key] && !OFF_MATRIX.has(key) && PERMISSIONS[key].restricted && !mine.has(key),
  )
  const gone = [...dropped, ...OFF_MATRIX]
  return { state: gone.reduce((state, key) => toggle(state, key, false), source), dropped }
}
