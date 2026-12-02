import { startTransition } from 'react'

/**
 * `onSubmit` de um formulário que não pode ser "zerado" depois do envio.
 *
 * Com `<form action={...}>`, o React 19 chama `form.reset()` quando a ação termina, mesmo que ela
 * tenha recusado os dados: o que a pessoa digitou se perde e um `select` volta para a 1ª opção,
 * ainda que a tela pense que a escolha é outra. Aqui o envio padrão é cancelado e a ação é
 * chamada à mão, sem reset.
 *
 * Use junto com `action={dispatch}`, que continua valendo antes de o JavaScript carregar (o
 * navegador não manda os campos no endereço). A conferência nativa dos campos acontece antes:
 * formulário inválido nem chega ao `onSubmit`.
 */
export function keepValues(dispatch: (data: FormData) => unknown) {
  return (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    startTransition(async () => {
      await dispatch(data)
    })
  }
}
