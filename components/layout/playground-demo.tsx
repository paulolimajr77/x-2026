'use client'
import {
  CheckIcon,
  PanelRightIcon,
  PlusIcon,
  ShoppingBagIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { Logo } from '@/components/brand/Logo'
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { CenterDialog } from './CenterDialog'
import { EmptyState } from './EmptyState'
import { MoreMenu } from './MoreMenu'
import { PageHeader } from './PageHeader'
import { SidePanel } from './SidePanel'
import { VideoBanner } from './VideoBanner'

const TABS = ['tabVisits', 'tabRecord', 'tabFinance', 'tabSales', 'tabDocuments'] as const
const BADGES = [
  ['brand', 'badgeScheduled'],
  ['ok', 'badgeDone'],
  ['danger', 'badgeNoShow'],
  ['neutral', 'badgeCancelled'],
  ['warn', 'badgeOverdue'],
  ['ai', 'badgeAi'],
] as const

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">{children}</CardContent>
    </Card>
  )
}

/** Mostruário das peças do visual. Só existe com E2E_UI_PLAYGROUND=true. */
export function PlaygroundDemo() {
  const t = useTranslations('playground')
  const id = useId()
  const [open, setOpen] = useState(false)
  const [dialog, setDialog] = useState<'closed' | 'main' | 'confirm'>('closed')
  // Campo controlado: cada tecla renderiza de novo (o foco não pode se perder).
  const [text, setText] = useState('')

  const insurance = (fieldId: string) => (
    <Field>
      <FieldLabel htmlFor={fieldId}>{t('fieldInsurance')}</FieldLabel>
      <Select defaultValue="private">
        <SelectTrigger id={fieldId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          <SelectItem value="private">{t('insurancePrivate')}</SelectItem>
          <SelectItem value="health">{t('insuranceHealth')}</SelectItem>
        </SelectContent>
      </Select>
    </Field>
  )

  return (
    <main className="px-7 pt-6 pb-12 max-tab:px-3.5 max-tab:pt-4">
      <PageHeader
        breadcrumb={t('breadcrumb')}
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          <>
            <Button type="button" onClick={() => setOpen(true)}>
              <PanelRightIcon aria-hidden="true" />
              {t('openPanel')}
            </Button>
            <MoreMenu
              items={[
                {
                  key: 'panel',
                  label: t('menuPanelLabel'),
                  description: t('menuPanelDescription'),
                  onSelect: () => setOpen(true),
                },
                {
                  key: 'top',
                  label: t('menuTopLabel'),
                  description: t('menuTopDescription'),
                  href: '/playground',
                },
              ]}
            />
          </>
        }
      />

      <div className="flex flex-col gap-[18px]">
        <Alert variant="ai" role="note">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertDescription>
            <p>
              <strong>{t('noticeStrong')}</strong> {t('notice')}
            </p>
          </AlertDescription>
        </Alert>

        <div className="grid grid-cols-1 items-start gap-4 desk:grid-cols-2">
          <Section title={t('buttonsTitle')}>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button type="button">
                <PlusIcon aria-hidden="true" />
                {t('buttonPrimary')}
              </Button>
              <Button type="button" variant="outline">
                {t('buttonSecondary')}
              </Button>
              <Button type="button" variant="ghost">
                {t('buttonGhost')}
              </Button>
              <Button type="button" variant="destructive">
                {t('buttonDelete')}
              </Button>
              <Button type="button" variant="ai">
                <SparklesIcon aria-hidden="true" />
                {t('buttonAi')}
              </Button>
              <Button type="button" disabled>
                {t('buttonDisabled')}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2.5">
              {BADGES.map(([variant, key]) => (
                <Badge key={key} variant={variant}>
                  {t(key)}
                </Badge>
              ))}
            </div>
            <Tabs defaultValue={TABS[0]}>
              <TabsList aria-label={t('tabsLabel')}>
                {TABS.map((key) => (
                  <TabsTrigger key={key} value={key}>
                    {t(key)}
                  </TabsTrigger>
                ))}
              </TabsList>
              {TABS.map((key) => (
                <TabsContent key={key} value={key} className="text-muted-foreground">
                  {t('tabContent')}
                </TabsContent>
              ))}
            </Tabs>
          </Section>

          <Section title={t('formTitle')}>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] items-start gap-3">
              <Field>
                <FieldLabel htmlFor={`${id}-name`}>{t('fieldName')}</FieldLabel>
                <Input id={`${id}-name`} defaultValue={t('fieldNameValue')} />
              </Field>
              <Field data-invalid="true">
                <FieldLabel htmlFor={`${id}-phone`}>{t('fieldPhone')}</FieldLabel>
                <Input
                  id={`${id}-phone`}
                  type="tel"
                  defaultValue={t('fieldPhoneValue')}
                  aria-invalid="true"
                  aria-describedby={`${id}-phone-error`}
                />
                <FieldError id={`${id}-phone-error`}>{t('fieldPhoneError')}</FieldError>
              </Field>
              {insurance(`${id}-insurance`)}
              <Field>
                <FieldLabel htmlFor={`${id}-amount`}>{t('fieldAmount')}</FieldLabel>
                <Input
                  id={`${id}-amount`}
                  inputMode="decimal"
                  defaultValue={t('fieldAmountValue')}
                />
                <FieldDescription>{t('fieldAmountHint')}</FieldDescription>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor={`${id}-notes`}>{t('fieldNotes')}</FieldLabel>
              <Textarea id={`${id}-notes`} placeholder={t('fieldNotesPlaceholder')} />
            </Field>
            <Field orientation="horizontal" className="max-desk:min-h-11">
              <FieldLabel htmlFor={`${id}-reminder`} className="font-normal">
                {t('fieldReminder')}
              </FieldLabel>
              <Switch id={`${id}-reminder`} defaultChecked />
            </Field>
            <Field orientation="horizontal" className="max-desk:min-h-11">
              <Checkbox id={`${id}-terms`} />
              <FieldLabel htmlFor={`${id}-terms`} className="font-normal">
                {t('fieldTerms')}
              </FieldLabel>
            </Field>
          </Section>

          <EmptyState
            icon={<ShoppingBagIcon />}
            title={t('emptyTitle')}
            description={t('emptyDescription')}
            action={
              <>
                <Button type="button">
                  <PlusIcon aria-hidden="true" />
                  {t('emptyAction')}
                </Button>
                <Button type="button" variant="outline">
                  {t('emptyVideo')}
                </Button>
              </>
            }
          />

          <Section title={t('alertsTitle')}>
            <Alert variant="ok" role="status">
              <CheckIcon aria-hidden="true" />
              <AlertDescription>
                <p>
                  <strong>{t('alertOkStrong')}</strong> {t('alertOk')}
                </p>
              </AlertDescription>
              <AlertAction>
                <Button type="button" variant="link" size="sm" className="h-auto px-0">
                  {t('alertOkAction')}
                </Button>
              </AlertAction>
            </Alert>
            <Alert variant="danger">
              <TriangleAlertIcon aria-hidden="true" />
              <AlertDescription>
                <p>
                  <strong>{t('alertErrorStrong')}</strong> {t('alertError')}
                </p>
              </AlertDescription>
            </Alert>
            <Alert variant="warn" role="note">
              <TriangleAlertIcon aria-hidden="true" />
              <AlertDescription>
                <p>
                  <strong>{t('alertWarnStrong')}</strong> {t('alertWarn')}
                </p>
              </AlertDescription>
            </Alert>
            <Alert variant="ai" role="note">
              <SparklesIcon aria-hidden="true" />
              <AlertDescription>
                <p>
                  <strong>{t('alertAiStrong')}</strong> {t('alertAi')}
                </p>
              </AlertDescription>
            </Alert>
          </Section>

          <Card className="pb-0 max-tab:pb-0">
            <CardHeader>
              <CardTitle>
                <h2>{t('tableTitle')}</h2>
              </CardTitle>
            </CardHeader>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('colPatient')}</TableHead>
                  <TableHead scope="col">{t('colPhone')}</TableHead>
                  <TableHead scope="col">{t('colStatus')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>{t('rowOne')}</TableCell>
                  <TableCell>912 000 101</TableCell>
                  <TableCell>
                    <Badge variant="ok">{t('badgeDone')}</Badge>
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>{t('rowTwo')}</TableCell>
                  <TableCell>934 000 303</TableCell>
                  <TableCell>
                    <Badge variant="warn">{t('badgeOverdue')}</Badge>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Card>

          <Section title={t('brandTitle')}>
            <Logo />
            <div className="flex flex-wrap gap-2.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button type="button" variant="ghost">
                    {t('tooltipTrigger')}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('tooltipText')}</TooltipContent>
              </Tooltip>
              <Button type="button" variant="outline" onClick={() => setDialog('main')}>
                {t('openDialog')}
              </Button>
            </div>
            <VideoBanner
              title={t('videoTitle')}
              description={t('videoDescription')}
              href="https://example.com"
            />
          </Section>
        </div>
      </div>

      <SidePanel
        open={open}
        onClose={() => setOpen(false)}
        title={t('panelTitle')}
        subtitle={t('panelSubtitle')}
        actionLabel={t('panelAction')}
        onAction={() => setOpen(false)}
      >
        <div className="flex flex-col gap-4">
          <Alert variant="warn" role="note">
            <TriangleAlertIcon aria-hidden="true" />
            <AlertDescription>
              <p>
                <strong>{t('panelNoticeStrong')}</strong> {t('panelNotice')}
              </p>
            </AlertDescription>
            <AlertAction>
              <Button type="button" variant="link" size="sm" className="h-auto px-0">
                {t('panelNoticeAction')}
              </Button>
            </AlertAction>
          </Alert>
          <Field>
            <FieldLabel htmlFor={`${id}-panel-name`}>{t('fieldName')}</FieldLabel>
            <Input id={`${id}-panel-name`} value={text} onChange={(e) => setText(e.target.value)} />
            <FieldDescription>{t('panelHint')}</FieldDescription>
          </Field>
          {insurance(`${id}-panel-insurance`)}
        </div>
      </SidePanel>

      {dialog === 'main' ? (
        <CenterDialog
          key="main"
          title={t('dialogTitle')}
          onClose={() => setDialog('closed')}
          footer={
            <>
              <Button type="button" variant="outline" onClick={() => setDialog('closed')}>
                {t('dialogClose')}
              </Button>
              <Button type="button" onClick={() => setDialog('confirm')}>
                {t('dialogNext')}
              </Button>
            </>
          }
        >
          <p>{t('dialogBody')}</p>
        </CenterDialog>
      ) : null}
      {dialog === 'confirm' ? (
        <CenterDialog
          key="confirm"
          testId="confirm-dialog"
          title={t('confirmTitle')}
          onClose={() => setDialog('main')}
          footer={
            <Button type="button" variant="outline" onClick={() => setDialog('main')}>
              {t('confirmBack')}
            </Button>
          }
        >
          <p>{t('confirmBody')}</p>
        </CenterDialog>
      ) : null}
    </main>
  )
}
