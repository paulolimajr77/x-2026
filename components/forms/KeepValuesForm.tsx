'use client'
import { keepValues } from './keep-values'

/** `<form action>` de uma página do servidor que não apaga as escolhas quando o envio é recusado. */
export function KeepValuesForm({
  action,
  ...props
}: Omit<React.ComponentProps<'form'>, 'action' | 'onSubmit'> & {
  action: (data: FormData) => Promise<void>
}) {
  return <form {...props} action={action} onSubmit={keepValues(action)} />
}
