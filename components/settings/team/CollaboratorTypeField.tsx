'use client'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { COLLABORATOR_TYPES, type CollaboratorType } from '@/lib/team/schema'

/**
 * "Tipo de colaborador" como controle segmentado: uma opção sempre marcada, com a explicação da
 * escolhida embaixo. O valor vai no formulário por um campo escondido (collaboratorType).
 */
export function CollaboratorTypeField({
  initial,
  onChange,
  disabled = false,
}: {
  initial: CollaboratorType
  /** Só leitura (o valor continua indo no formulário). */
  disabled?: boolean
  onChange?: (type: CollaboratorType) => void
}) {
  const t = useTranslations('team')
  const id = useId()
  const [type, setType] = useState<CollaboratorType>(initial)

  return (
    <div className="flex flex-col gap-1.5">
      <span id={`${id}-label`} className="text-sm font-medium">
        {t('fields.collaboratorType')}
      </span>
      <input type="hidden" name="collaboratorType" value={type} />
      <ToggleGroup
        type="single"
        variant="segment"
        spacing={1}
        value={type}
        disabled={disabled}
        // Clicar na opção marcada não a desmarca.
        onValueChange={(next) => {
          if (!next) return
          setType(next as CollaboratorType)
          onChange?.(next as CollaboratorType)
        }}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        className="w-full flex-wrap bg-muted p-1"
      >
        {COLLABORATOR_TYPES.map((option) => (
          <ToggleGroupItem
            key={option}
            value={option}
            data-testid={`type-${option}`}
            className="min-w-max flex-1 max-desk:min-w-max"
          >
            {t(`collaborator.${option}.label`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {t(`collaborator.${type}.hint`)}
      </p>
    </div>
  )
}
