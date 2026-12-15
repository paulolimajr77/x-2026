'use client'
// Painel de "Novo material" (B8Texto, B8Ficheiro, B8ErroPdf) e de "Editar". O erro aparece dentro
// do painel e o que a pessoa digitou fica. Um envio por vez: o botão trava enquanto roda.
import { FileText, RefreshCw } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { SidePanel } from '@/components/layout/SidePanel'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  archiveMaterial,
  createTextMaterial,
  readTextMaterial,
  renameMaterial,
  saveTextMaterial,
} from '@/lib/knowledge/actions'
import { formatSize } from '@/lib/knowledge/format'
import type { MaterialRow } from '@/lib/knowledge/list'
import { TEXT_MAX_CHARS } from '@/lib/knowledge/validation'
import { useKnowledgeError } from './use-knowledge-error'
import { uploadMaterial } from './upload-client'

export type SheetState =
  { mode: 'new'; start?: 'text' | 'file'; prefill?: string } | { mode: 'edit'; row: MaterialRow }

const FORM = 'material-form'
const ACCEPT = '.pdf,.md,.csv,.txt'
// Erros em que repetir o mesmo envio pode dar certo (o resto pede outro arquivo ou o texto colado).
const TRANSIENT = new Set(['storageUnavailable', 'generic'])

const baseName = (fileName: string) => fileName.replace(/\.[^.]+$/, '').slice(0, 120)

export function MaterialSheet({
  state,
  onClose,
  onSaved,
}: {
  state: SheetState
  onClose: () => void
  onSaved: () => void
}) {
  const t = useTranslations('knowledge')
  const clinic = useRenderedClinic()
  const message = useKnowledgeError()
  const edit = state.mode === 'edit' ? state.row : null
  const editsText = edit?.kind === 'text'
  const [mode, setMode] = useState<'text' | 'file'>(
    state.mode === 'new' ? (state.start ?? 'text') : 'text',
  )
  const [name, setName] = useState(
    edit?.name ?? (state.mode === 'new' ? (state.prefill ?? '') : ''),
  )
  const [nameTouched, setNameTouched] = useState(false)
  const [text, setText] = useState(
    state.mode === 'new' && state.prefill ? `${state.prefill}\n\n` : '',
  )
  const [seen, setSeen] = useState<string | null>(null)
  const [loadedText, setLoadedText] = useState('')
  const [loading, setLoading] = useState(editsText)
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<{ key: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const picker = useRef<HTMLInputElement>(null)

  const apply = (result: Awaited<ReturnType<typeof readTextMaterial>>) => {
    if (result.ok) {
      setText(result.text)
      setLoadedText(result.text)
      setSeen(result.seen)
    } else setError({ key: result.error, text: message(result.error) })
    setLoading(false)
  }
  useEffect(() => {
    if (!edit || edit.kind !== 'text') return
    let alive = true
    void readTextMaterial(clinic, edit.id).then((result) => {
      if (alive) apply(result)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `apply` só usa setters e `message`
  }, [clinic, edit])

  const fail = (key: string) => setError({ key, text: message(key) })
  const run = async (work: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
    try {
      await work()
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const choose = (next: File | undefined) => {
    if (!next) return
    setFile(next)
    setError(null)
    if (!nameTouched && !edit) setName(baseName(next.name))
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    void run(async () => {
      if (!edit) {
        if (mode === 'text') {
          const result = await createTextMaterial(clinic, { name, text })
          return result.ok ? onSaved() : fail(result.error)
        }
        if (!file) return picker.current?.click()
        const result = await uploadMaterial(clinic, file, name)
        return result.ok ? onSaved() : fail(result.error)
      }
      if (editsText) {
        if (text !== loadedText) {
          const result = await saveTextMaterial(clinic, edit.id, { text }, seen ?? '')
          if (!result.ok) {
            // Outra pessoa mexeu: relê o texto atual para a pessoa conferir antes de salvar de novo.
            if (result.error === 'versionChanged') apply(await readTextMaterial(clinic, edit.id))
            return fail(result.error)
          }
        }
        if (name !== edit.name) {
          const result = await renameMaterial(clinic, edit.id, name)
          if (!result.ok) return fail(result.error)
        }
        return onSaved()
      }
      // Arquivo: trocar = enviar o novo e arquivar o antigo; senão só o nome.
      if (file) {
        const sent = await uploadMaterial(clinic, file, name)
        if (!sent.ok) return fail(sent.error)
        const archived = await archiveMaterial(clinic, edit.id)
        if (!archived.ok) return fail(archived.error)
        return onSaved()
      }
      if (name !== edit.name) {
        const result = await renameMaterial(clinic, edit.id, name)
        if (!result.ok) return fail(result.error)
      }
      onSaved()
    })
  }

  const fileErrored = !edit && mode === 'file' && error !== null && file !== null
  const sizeLabel = file ? formatSize(file.size) : ''
  const title = edit ? t('edit.title') : t('new.title')
  const subtitle = edit
    ? editsText
      ? t('edit.subtitleText')
      : t('edit.subtitleFile')
    : t('new.subtitle')

  return (
    <SidePanel
      open
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      cancelLabel={fileErrored ? t('new.close') : undefined}
      actionLabel={
        fileErrored
          ? undefined
          : busy && !edit && mode === 'file'
            ? t('new.sending')
            : edit || mode === 'text'
              ? t('new.save')
              : t('new.send')
      }
      actionFormId={FORM}
      actionDisabled={busy || loading}
    >
      <form id={FORM} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {!edit ? (
          <Field>
            <FieldLabel>{t('new.how')}</FieldLabel>
            <Tabs
              value={mode}
              onValueChange={(next) => {
                setMode(next as 'text' | 'file')
                setError(null)
              }}
            >
              <TabsList variant="default" className="w-full" aria-label={t('new.how')}>
                <TabsTrigger value="text">{t('new.paste')}</TabsTrigger>
                <TabsTrigger value="file">{t('new.file')}</TabsTrigger>
              </TabsList>
            </Tabs>
          </Field>
        ) : null}

        {error && !fileErrored ? (
          <Alert variant="danger" data-testid="material-sheet-error">
            {error.text}
          </Alert>
        ) : null}
        {fileErrored && error ? (
          <Alert variant="warn" data-testid="material-sheet-error">
            {error.text}
          </Alert>
        ) : null}

        {(!edit && mode === 'file') || (edit && !editsText) ? (
          <FilePicker
            picker={picker}
            file={file}
            current={edit ? (edit.fileName ?? edit.fileExt) : null}
            sizeLabel={sizeLabel}
            errored={fileErrored}
            onChoose={choose}
          />
        ) : null}

        {fileErrored && error ? (
          <div className="flex flex-col gap-2">
            {TRANSIENT.has(error.key) ? (
              <Button type="submit" variant="outline" disabled={busy} className="w-full">
                <RefreshCw aria-hidden="true" />
                {t('new.retry')}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => {
                setMode('text')
                setError(null)
              }}
            >
              {t('new.pasteInstead')}
            </Button>
          </div>
        ) : (
          <>
            <Field>
              <FieldLabel htmlFor="material-name">{t('new.name')}</FieldLabel>
              <Input
                id="material-name"
                value={name}
                maxLength={120}
                onChange={(e) => {
                  setName(e.target.value)
                  setNameTouched(true)
                }}
              />
            </Field>
            {(!edit && mode === 'text') || editsText ? (
              <Field>
                <FieldLabel htmlFor="material-text">{t('new.text')}</FieldLabel>
                <Textarea
                  id="material-text"
                  className="min-h-64"
                  value={loading ? t('edit.loading') : text}
                  disabled={loading}
                  maxLength={TEXT_MAX_CHARS}
                  onChange={(e) => setText(e.target.value)}
                />
                <FieldDescription>{t('new.textHint')}</FieldDescription>
              </Field>
            ) : null}
          </>
        )}
      </form>
    </SidePanel>
  )
}

function FilePicker({
  picker,
  file,
  current,
  sizeLabel,
  errored,
  onChoose,
}: {
  picker: React.RefObject<HTMLInputElement | null>
  file: File | null
  current: string | null
  sizeLabel: string
  errored: boolean
  onChoose: (file: File | undefined) => void
}) {
  const t = useTranslations('knowledge')
  const label = file ? t('new.swap') : t('new.choose')
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-5 text-center">
        <FileText aria-hidden="true" className="size-6 text-muted-foreground" />
        <p className="font-semibold break-all text-ink">{file?.name ?? current ?? ''}</p>
        {file ? (
          <p className="text-xs text-muted-foreground">
            {errored ? sizeLabel : t('new.ready', { size: sizeLabel })}
          </p>
        ) : null}
        <input
          ref={picker}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          aria-label={t('new.choose')}
          data-testid="material-file"
          onChange={(e) => {
            onChoose(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <Button type="button" variant="outline" onClick={() => picker.current?.click()}>
          {errored ? t('new.other') : label}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('new.fileHint')}</p>
    </div>
  )
}
