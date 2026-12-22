// "Contido sem preço": uma regra só para as três pontas (valores em `clinic_info`, em `list_services` e
// a trava comercial do turno). O Contido só mostra valor se `service_prices` estiver ligada.
import { levelOfTools } from '@/lib/ai/agents/tools'

export const showsPrices = (toolIds: readonly string[]) =>
  toolIds.includes('service_prices') || levelOfTools(toolIds) !== 'contained'

/** Contido sem a ferramenta de preços: valor e negociação são da equipe (a trava comercial). */
export const restrictsCommerce = (toolIds: readonly string[]) => !showsPrices(toolIds)
