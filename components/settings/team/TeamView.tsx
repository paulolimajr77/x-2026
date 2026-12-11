'use client'
import { ConfirmDialog } from '@/components/layout/ConfirmDialog'
import { Plus, Users } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { RowMenu } from '@/components/layout/RowMenu'
import { AgendaColorDot } from '@/components/account/AgendaColorDot'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cancelInvite, resendInvite, setMemberStatus } from '@/lib/team/actions'
import { nextAgendaColor } from '@/lib/agenda/colors'
import type { DayView } from '@/components/settings/hours/HoursCard'
import type { ProfessionalHoursByUser } from '@/lib/clinic/professional-hours'
import type { TeamFormState, TeamRole, TeamRow } from '@/lib/team/schema'
import { EditPanel } from './EditPanel'
import { InvitePanel } from './InvitePanel'
import { MemberAvatar } from './MemberAvatar'
import { ProfessionalHoursPanel, type HoursData } from './ProfessionalHoursSection'
import { TeamTabs, type TeamTab } from './TeamTabs'
import { UsageCard } from './UsageCard'

type Panel =
  { mode: 'invite' } | { mode: 'edit'; member: TeamRow } | { mode: 'hours'; member: TeamRow } | null
type Message = { kind: 'ok' | 'error'; text: string }
/** Horário de atendimento: só profissional de saúde ativo. */
const hasHoursButton = (m: TeamRow) =>
  m.status === 'active' && m.collaborator_type === 'health_professional'
const STATUS_BADGE = { active: 'ok', invited: 'warn', inactive: 'neutral' } as const

function MemberRow({
  member,
  isSelf,
  canManage,
  showActions,
  onEdit,
  onHours,
  onMessage,
}: {
  member: TeamRow
  isSelf: boolean
  canManage: boolean
  /** A coluna de ações existe (gerente da equipe ou há profissional com botão "Horário"). */
  showActions: boolean
  onEdit: () => void
  onHours: () => void
  onMessage: (m: Message) => void
}) {
  const t = useTranslations('team')
  const tc = useTranslations('confirmations')
  const clinic = useRenderedClinic()
  const [menu, setMenu] = useState(false)
  const [confirm, setConfirm] = useState<'deactivate' | 'cancel' | 'reactivate' | 'resend' | null>(
    null,
  )
  // Quem abriu pelo menu "…" recebe o foco de volta no botão do menu.
  const [fromMenu, setFromMenu] = useState(true)
  const [pending, startTransition] = useTransition()
  const name = member.full_name ?? member.email
  const invited = member.status === 'invited'
  // "…" só quando há o que fazer: a própria pessoa ativa não tem ações.
  const hasMenu = invited || member.status === 'inactive' || !isSelf
  const hasHours = hasHoursButton(member)

  const errorText = (code: string | null) =>
    code && t.has(`errors.${code}` as never) ? t(`errors.${code}` as never) : t('errors.generic')
  const run = (job: () => Promise<TeamFormState>, okText?: string) =>
    startTransition(async () => {
      const result = await job()
      setMenu(false)
      setConfirm(null)
      if (result.status === 'error') onMessage({ kind: 'error', text: errorText(result.error) })
      else if (okText) onMessage({ kind: 'ok', text: okText })
    })
  const ask = (kind: NonNullable<typeof confirm>, menuOpened = true) => {
    setMenu(false)
    setFromMenu(menuOpened)
    setConfirm(kind)
  }
  const confirmKey = {
    cancel: 'inviteCancel',
    deactivate: 'memberInactivate',
    reactivate: 'memberRestore',
    resend: 'inviteResend',
  } as const

  return (
    <TableRow data-testid="team-row" data-status={member.status}>
      <TableCell data-label={t('table.person')} className="whitespace-normal">
        <div className="flex min-w-0 items-center gap-2.5">
          <MemberAvatar name={name} className="max-tab:hidden" />
          <div className="min-w-0">
            <p className="font-bold break-words text-ink">{name}</p>
            {member.full_name ? (
              <p className="text-xs break-all text-muted-foreground">{member.email}</p>
            ) : null}
            {isSelf ? <p className="text-xs text-muted-foreground">{t('you')}</p> : null}
          </div>
        </div>
        {confirm ? (
          <ConfirmDialog
            testId="team-confirm"
            returnFocusLabel={fromMenu ? t('actions.open', { name }) : undefined}
            title={tc(`${confirmKey[confirm]}.title`)}
            description={tc(`${confirmKey[confirm]}.text`, { name, email: member.email })}
            confirmLabel={tc(`${confirmKey[confirm]}.yes`)}
            pending={pending}
            onClose={() => setConfirm(null)}
            onConfirm={() => {
              const id = member.membership_id
              if (confirm === 'resend') run(() => resendInvite(clinic, id), t('actions.resent'))
              else if (confirm === 'cancel') run(() => cancelInvite(clinic, id))
              else
                run(() =>
                  setMemberStatus(clinic, id, confirm === 'reactivate' ? 'active' : 'inactive'),
                )
            }}
          />
        ) : null}
      </TableCell>
      <TableCell data-label={t('table.jobTitle')} className="whitespace-normal">
        <span className="break-words">{member.job_title ?? t('table.noJobTitle')}</span>
      </TableCell>
      <TableCell data-label={t('table.role')} className="whitespace-normal">
        <span className="break-words">{member.role_name ?? t('table.noRole')}</span>
      </TableCell>
      <TableCell data-label={t('table.agenda')} className="whitespace-normal">
        {member.collaborator_type === 'health_professional' ? (
          <span className="inline-flex items-center gap-2">
            <AgendaColorDot color={member.agenda_color} />
            {t('agenda.appears')}
          </span>
        ) : (
          <span className="text-muted-foreground">{t('agenda.administrative')}</span>
        )}
      </TableCell>
      <TableCell data-label={t('table.status')} data-testid="team-status">
        <Badge variant={STATUS_BADGE[member.status]}>
          {invited ? t('pending.badge') : t(`status.${member.status}`)}
        </Badge>
      </TableCell>
      {showActions ? (
        <TableCell data-actions data-label={t('table.actions')}>
          <div className="flex flex-wrap items-center gap-2">
            {!canManage ? null : invited ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => ask('resend', false)}
              >
                {t('actions.resendShort')}
              </Button>
            ) : (
              <Button type="button" variant="outline" data-testid="team-edit" onClick={onEdit}>
                {t('actions.edit')}
              </Button>
            )}
            {hasHours ? (
              <Button type="button" variant="outline" data-testid="team-hours" onClick={onHours}>
                {t('hours.button')}
              </Button>
            ) : null}
            {canManage && hasMenu ? (
              <RowMenu
                label={t('actions.open', { name })}
                testId="team-menu"
                open={menu}
                onOpenChange={setMenu}
              >
                {invited ? (
                  <>
                    <DropdownMenuItem
                      disabled={pending}
                      data-testid="team-resend"
                      onSelect={(event) => {
                        event.preventDefault()
                        ask('resend')
                      }}
                    >
                      {t('actions.resend')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      data-testid="team-cancel-invite"
                      onSelect={(event) => {
                        event.preventDefault()
                        ask('cancel')
                      }}
                    >
                      {t('actions.cancelInvite')}
                    </DropdownMenuItem>
                  </>
                ) : member.status === 'inactive' ? (
                  <DropdownMenuItem
                    disabled={pending}
                    data-testid="team-reactivate"
                    onSelect={(event) => {
                      event.preventDefault()
                      ask('reactivate')
                    }}
                  >
                    {t('actions.reactivate')}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    data-testid="team-deactivate"
                    onSelect={(event) => {
                      event.preventDefault()
                      ask('deactivate')
                    }}
                  >
                    {t('actions.deactivate')}
                  </DropdownMenuItem>
                )}
              </RowMenu>
            ) : null}
          </div>
        </TableCell>
      ) : null}
    </TableRow>
  )
}

/** Uma tabela da equipe com título (a equipe e, à parte, os convites pendentes: 1.36-l). */
function MembersCard({
  id,
  title,
  testId,
  rows,
  currentUserId,
  canManage,
  showActions,
  onEdit,
  onHours,
  onMessage,
}: {
  id: string
  title: string
  testId: string
  rows: TeamRow[]
  currentUserId: string
  canManage: boolean
  showActions: boolean
  onEdit: (member: TeamRow) => void
  onHours: (member: TeamRow) => void
  onMessage: (message: Message) => void
}) {
  const t = useTranslations('team')
  return (
    <section aria-labelledby={id}>
      <Card className="gap-0 py-0">
        <h2 id={id} className="border-b px-[18px] py-4 text-[1.1em] font-semibold max-tab:px-3.5">
          {title}
        </h2>
        <Table className="table-cards" aria-label={title} data-testid={testId}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('table.person')}</TableHead>
              <TableHead>{t('table.jobTitle')}</TableHead>
              <TableHead>{t('table.role')}</TableHead>
              <TableHead>{t('table.agenda')}</TableHead>
              <TableHead>{t('table.status')}</TableHead>
              {showActions ? <TableHead data-actions>{t('table.actions')}</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((m) => (
              <MemberRow
                key={m.membership_id}
                member={m}
                isSelf={m.user_id === currentUserId}
                canManage={canManage}
                showActions={showActions}
                onEdit={() => onEdit(m)}
                onHours={() => onHours(m)}
                onMessage={onMessage}
              />
            ))}
          </TableBody>
        </Table>
      </Card>
    </section>
  )
}

export function TeamView({
  members,
  usage,
  roles,
  currentUserId,
  canManage,
  allowedTabs,
  professionalHours,
  clinicDays,
  canEditHours,
}: {
  members: TeamRow[]
  usage: { used: number; max: number }
  roles: TeamRole[]
  currentUserId: string
  canManage: boolean
  allowedTabs: TeamTab[]
  /** user_id -> períodos; chave ausente = horário próprio desligado. */
  professionalHours: ProfessionalHoursByUser
  clinicDays: DayView[]
  /** clinic_settings.professional_hours_edit (o banco confere de novo). */
  canEditHours: boolean
}) {
  const t = useTranslations('team')
  const [panel, setPanel] = useState<Panel>(null)
  const [message, setMessage] = useState<Message | null>(null)
  const close = () => setPanel(null)
  // Cores de quem está ativo ou convidado: é o que conta para a escolha automática e o aviso.
  const holders = members.filter((m) => m.status !== 'inactive')
  const usedColors = holders.map((m) => m.agenda_color)
  const nextColor = nextAgendaColor(usedColors)
  const inviteButton = canManage ? (
    <Button
      type="button"
      data-testid="team-invite"
      onClick={() => {
        setMessage(null)
        setPanel({ mode: 'invite' })
      }}
    >
      <Plus aria-hidden="true" />
      {t('invite.button')}
    </Button>
  ) : null
  // Só a própria pessoa na lista: estado vazio do desenho.
  const alone = members.every((m) => m.user_id === currentUserId)
  // Convidado só entra na equipe ao aceitar (1.36-l): até lá fica em "Convites pendentes".
  const joined = members.filter((m) => m.status !== 'invited')
  const pending = members.filter((m) => m.status === 'invited')
  const hoursFor = (member: TeamRow): HoursData => ({
    saved: professionalHours[member.user_id],
    clinicDays,
    canEdit: canEditHours,
  })
  const rowProps = {
    currentUserId,
    canManage,
    showActions: canManage || members.some(hasHoursButton),
    onEdit: (member: TeamRow) => setPanel({ mode: 'edit', member }),
    onHours: (member: TeamRow) => setPanel({ mode: 'hours', member }),
    onMessage: setMessage,
  }

  return (
    <>
      <SettingsHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={alone ? null : inviteButton}
      />
      <TeamTabs tab="team" allowed={allowedTabs}>
        <UsageCard used={usage.used} max={usage.max} />
        {message ? (
          <Alert
            variant={message.kind === 'error' ? 'danger' : 'ok'}
            role={message.kind === 'error' ? 'alert' : 'status'}
            data-testid="team-message"
          >
            {message.text}
          </Alert>
        ) : null}
        {alone ? (
          <EmptyState
            title={t('empty.title')}
            description={canManage ? t('empty.description') : t('empty.descriptionReadOnly')}
            icon={<Users />}
            action={inviteButton}
          />
        ) : (
          <>
            <MembersCard
              id="team-title"
              title={t('table.title')}
              testId="team-table"
              rows={joined}
              {...rowProps}
            />
            {pending.length ? (
              <MembersCard
                id="team-pending-title"
                title={t('pending.title')}
                testId="team-pending-table"
                rows={pending}
                {...rowProps}
              />
            ) : null}
          </>
        )}
      </TeamTabs>
      {panel?.mode === 'invite' ? (
        <InvitePanel
          roles={roles}
          canEditRoles={canManage}
          lastSeat={usage.used + 1 === usage.max}
          nextColor={nextColor}
          nextColorUnused={!usedColors.includes(nextColor)}
          onClose={close}
          onNotice={(key) =>
            setMessage({
              kind: 'error',
              text: t.has(`notices.${key}` as never)
                ? t(`notices.${key}` as never)
                : t('errors.generic'),
            })
          }
        />
      ) : null}
      {panel?.mode === 'edit' ? (
        <EditPanel
          key={panel.member.membership_id}
          member={panel.member}
          roles={roles}
          canEditRoles={canManage}
          usedByOthers={holders
            .filter((m) => m.membership_id !== panel.member.membership_id)
            .map((m) => m.agenda_color)}
          canDeactivate={panel.member.status === 'active' && panel.member.user_id !== currentUserId}
          isSelf={panel.member.user_id === currentUserId}
          hours={hasHoursButton(panel.member) ? hoursFor(panel.member) : undefined}
          onClose={close}
        />
      ) : null}
      {panel?.mode === 'hours' ? (
        <ProfessionalHoursPanel
          key={panel.member.membership_id}
          userId={panel.member.user_id}
          name={panel.member.full_name ?? panel.member.email}
          hours={hoursFor(panel.member)}
          onClose={close}
        />
      ) : null}
    </>
  )
}
