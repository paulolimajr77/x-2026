// Fora do arquivo 'use client': a página (servidor) também lê a lista.
export const CLINIC_TABS = ['overview', 'members', 'ai'] as const
export type ClinicTab = (typeof CLINIC_TABS)[number]
