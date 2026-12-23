// O aviso no canto (sonner) mora no `body`, fora do painel e da janela: para o Radix, clicar nele é
// "clicar fora" e fecharia o que está aberto, perdendo o que foi digitado.
type OutsideEvent = { preventDefault: () => void; detail: { originalEvent: Event } }

export function keepOpenOnToast<E extends OutsideEvent>(then?: (event: E) => void) {
  return (event: E) => {
    const target = event.detail.originalEvent.target
    if (target instanceof Element && target.closest('[data-sonner-toaster]')) event.preventDefault()
    then?.(event)
  }
}
