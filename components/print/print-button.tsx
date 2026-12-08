'use client'
import { PrinterIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function PrintButton({ label }: { label: string }) {
  return (
    <Button type="button" className="max-desk:min-h-11" onClick={() => window.print()}>
      <PrinterIcon aria-hidden="true" />
      {label}
    </Button>
  )
}
