'use client'

import { useRouter } from 'next/navigation'
import { PatientForm, type PatientEdit } from '@/components/patients/patient-form'
import type { CountryCode } from '@/lib/country'
import type { Insurance, LeadChannel } from '@/lib/patients/schema'

export function PatientEditPanel(props: {
  country: CountryCode
  today: string
  channels: LeadChannel[]
  insurances: Insurance[]
  edit: PatientEdit
}) {
  const router = useRouter()
  return (
    <PatientForm
      {...props}
      canManageLists={false}
      onClose={() => {
        router.replace(`/pacientes/${props.edit.id}`)
        router.refresh()
      }}
    />
  )
}
