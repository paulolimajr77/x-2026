// Serviço da marcação avulsa (1.42-l): a lista mostra os vendidos avulsos e os que o paciente tem em
// pacote/plano ativo com saldo. Módulo puro: serve à tela e à ação de servidor.
export type PickableService = { id: string; name: string; sellsSingle: boolean }

export function pickableServices<T extends PickableService>(
  services: T[],
  heldServiceIds: ReadonlySet<string>,
): T[] {
  return services.filter((service) => service.sellsSingle || heldServiceIds.has(service.id))
}
