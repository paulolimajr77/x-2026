'use client'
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
import type { TeamFormState, TeamRole, TeamRow } from '@/lib/team/schema'
import { EditPanel } from './EditPanel'
import { InvitePanel } from './InvitePanel'
import { MemberAvatar } from './MemberAvatar'
import { TeamTabs, type TeamTab } from './TeamTabs'
import { UsageCard } from './UsageCard'

type Panel = { mode: 'invite' } | { mode: 'edit'; member: TeamRow } | null
type Message = { kind: 'ok' | 'error'; text: string }
const STATUS_BADGE = { active: 'ok', invited: 'warn', inactive: 'neutral' } as const

function MemberRow({
  member,
  isSelf,
  canManage,
  onEdit,
  onMessage,
}: {
  member: TeamRow
  isSelf: boolean
  canManage: boolean
  onEdit: () => void
  onMessage: (m: Message) => void
}) {
  const t = useTranslations('team')
  const clinic = useRenderedClinic()
  const [menu, setMenu] = useState(false)
  const [confirm, setConfirm] = useState<'deactivate' | 'cancel' | null>(null)
  const [pending, startTransition] = useTransition()
  const name = member.full_name ?? member.email
  const invited = member.status === 'invited'
  // "…" só quando há o que fazer: a própria pessoa ativa não tem ações.
  const hasMenu = invited || member.status === 'inactive' || !isSelf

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
  const resend = () => run(() => resendInvite(clinic, member.membership_id), t('actions.resent'))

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
        <Badge variant={STATUS_BADGE[member.status]}>{t(`status.${member.status}`)}</Badge>
      </TableCell>
      {canManage ? (
        <TableCell data-actions data-label={t('table.actions')}>
          <div className="flex flex-wrap items-center gap-2">
            {invited ? (
              <Button type="button" variant="outline" disabled={pending} onClick={resend}>
                {t('actions.resendShort')}
              </Button>
            ) : (
              <Button type="button" variant="outline" data-testid="team-edit" onClick={onEdit}>
                {t('actions.edit')}
              </Button>
            )}
            {hasMenu ? (
              <RowMenu
                label={t('actions.open', { name })}
                testId="team-menu"
                open={menu}
                onOpenChange={(next) => {
                  setMenu(next)
                  setConfirm(null)
                }}
              >
                {confirm ? (
                  <>
                    <p className="px-3 py-2 text-sm break-words">
                      {confirm === 'cancel'
                        ? t('actions.cancelInviteConfirm', { email: member.email })
                        : t('actions.deactivateConfirm', { name })}
                    </p>
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={pending}
                      data-testid="team-confirm-yes"
                      className="font-bold"
                      onSelect={(event) => {
                        event.preventDefault()
                        run(() =>
                          confirm === 'cancel'
                            ? cancelInvite(clinic, member.membership_id)
                            : setMemberStatus(clinic, member.membership_id, 'inactive'),
                        )
                      }}
                    >
                      {confirm === 'cancel'
                        ? t('actions.cancelInviteYes')
                        : t('actions.deactivateYes')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={(event) => {
                        event.preventDefault()
                        setConfirm(null)
                      }}
                    >
                      {confirm === 'cancel'
                        ? t('actions.cancelInviteNo')
                        : t('actions.deactivateNo')}
                    </DropdownMenuItem>
                  </>
                ) : invited ? (
                  <>
                    <DropdownMenuItem
                      disabled={pending}
                      data-testid="team-resend"
                      onSelect={(event) => {
                        event.preventDefault()
                        resend()
                      }}
                    >
                      {t('actions.resend')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      data-testid="team-cancel-invite"
                      onSelect={(event) => {
                        event.preventDefault()
                        setConfirm('cancel')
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
                      run(() => setMemberStatus(clinic, member.membership_id, 'active'))
                    }}
                  >
                    {t('actions.reactivate')}
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    data-testid="team-deactivate"
                    onSelect={(event) => {
                      event.preventDefault()
                      setConfirm('deactivate')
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

export function TeamView({
  members,
  usage,
  roles,
  currentUserId,
  canManage,
  allowedTabs,
}: {
  members: TeamRow[]
  usage: { used: number; max: number }
  roles: TeamRole[]
  currentUserId: string
  canManage: boolean
  allowedTabs: TeamTab[]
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
          <Card className="gap-0 py-0">
            <h2 className="border-b px-[18px] py-4 text-[1.1em] font-semibold max-tab:px-3.5">
              {t('table.title')}
            </h2>
            <Table className="table-cards" aria-label={t('table.label')} data-testid="team-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t('table.person')}</TableHead>
                  <TableHead>{t('table.jobTitle')}</TableHead>
                  <TableHead>{t('table.role')}</TableHead>
                  <TableHead>{t('table.agenda')}</TableHead>
                  <TableHead>{t('table.status')}</TableHead>
                  {canManage ? <TableHead data-actions>{t('table.actions')}</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((m) => (
                  <MemberRow
                    key={m.membership_id}
                    member={m}
                    isSelf={m.user_id === currentUserId}
                    canManage={canManage}
                    onEdit={() => setPanel({ mode: 'edit', member: m })}
                    onMessage={setMessage}
                  />
                ))}
              </TableBody>
            </Table>
          </Card>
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
          onClose={close}
        />
      ) : null}
    </>
  )
}
