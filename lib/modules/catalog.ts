// Catálogo dos módulos comerciais. Deve ter as mesmas chaves do check de
// public.org_modules.module_key (migration 20261201000400_modules.sql); um teste confere.
export const MODULES = [
  'base',
  'auto_messages',
  'ai_agent',
  'internal_assistant',
  'ai_records',
  'social_channels',
  'web_chat',
] as const

export type ModuleKey = (typeof MODULES)[number]
