'use client'
import { Ellipsis } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { cancelInvite, resendInvite, setMemberStatus } from '@/lib/team/actions'
import type { TeamFormState, TeamMember, TeamRole } from '@/lib/team/schema'
import { EditPanel } from './EditPanel'
import { InvitePanel } from './InvitePanel'
import { UsageCard } from './UsageCard'

type Panel = { mode: 'invite' } | { mode: 'edit'; member: TeamMember } | null

function MemberRow({
  member,
  isSelf,
  canManage,
  onEdit,
  onMessage,
}: {
  member: TeamMember
  isSelf: boolean
  canManage: boolean
  onEdit: () => void
  onMessage: (m: { kind: 'ok' | 'error'; text: string }) => void
}) {
  const t = useTranslations('team')
  const [menu, setMenu] = useState(false)
  const [confirm, setConfirm] = useState<'deactivate' | 'cancel' | null>(null)
  const [pending, startTransition] = useTransition()
  const name = member.full_name ?? member.email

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

  const item = 'block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent'
  return (
    <tr data-testid="team-row" data-status={member.status} className="border-t align-top">
      <td className="py-3 pr-3">
        <div className="font-medium text-ink">{name}</div>
        {member.full_name ? (
          <div className="text-xs text-muted-foreground">{member.email}</div>
        ) : null}
        {isSelf ? <div className="text-xs text-muted-foreground">{t('you')}</div> : null}
      </td>
      <td className="py-3 pr-3 text-sm">{member.job_title ?? t('table.noJobTitle')}</td>
      <td className="py-3 pr-3 text-sm">{member.role_name ?? t('table.noRole')}</td>
      <td className="py-3 pr-3 text-sm" data-testid="team-status">
        {t(`status.${member.status}`)}
      </td>
      <td className="py-3 text-right">
        {canManage ? (
          <div className="relative inline-block text-left">
            <button
              type="button"
              aria-label={t('actions.open', { name })}
              aria-expanded={menu}
              aria-haspopup="menu"
              data-testid="team-menu"
              onClick={() => {
                setMenu((v) => !v)
                setConfirm(null)
              }}
              className="rounded-md p-1 hover:bg-accent"
            >
              <Ellipsis aria-hidden="true" className="size-5" />
            </button>
            {menu ? (
              <div
                role="menu"
                className="absolute right-0 z-10 mt-1 w-60 rounded-md border bg-card p-1 shadow-md"
              >
                {confirm ? (
                  <div className="flex flex-col gap-2 p-2 text-sm">
                    <p>
                      {confirm === 'cancel'
                        ? t('actions.cancelInviteConfirm', { email: member.email })
                        : t('actions.deactivateConfirm', { name })}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={pending}
                        data-testid="team-confirm-yes"
                        onClick={() =>
                          run(() =>
                            confirm === 'cancel'
                              ? cancelInvite(member.membership_id)
                              : setMemberStatus(member.membership_id, 'inactive'),
                          )
                        }
                        className="rounded-md bg-brand px-3 py-1 text-primary-foreground disabled:opacity-50"
                      >
                        {confirm === 'cancel'
                          ? t('actions.cancelInviteYes')
                          : t('actions.deactivateYes')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirm(null)}
                        className="rounded-md border px-3 py-1"
                      >
                        {confirm === 'cancel'
                          ? t('actions.cancelInviteNo')
                          : t('actions.deactivateNo')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {member.status === 'invited' ? (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={pending}
                          data-testid="team-resend"
                          onClick={() =>
                            run(() => resendInvite(member.membership_id), t('actions.resent'))
                          }
                          className={item}
                        >
                          {t('actions.resend')}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="team-cancel-invite"
                          onClick={() => setConfirm('cancel')}
                          className={item}
                        >
                          {t('actions.cancelInvite')}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="team-edit"
                          onClick={() => {
                            setMenu(false)
                            onEdit()
                          }}
                          className={item}
                        >
                          {t('actions.edit')}
                        </button>
                        {member.status === 'active' && !isSelf ? (
                          <button
                            type="button"
                            role="menuitem"
                            data-testid="team-deactivate"
                            onClick={() => setConfirm('deactivate')}
                            className={item}
                          >
                            {t('actions.deactivate')}
                          </button>
                        ) : null}
                        {member.status === 'inactive' ? (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={pending}
                            data-testid="team-reactivate"
                            onClick={() =>
                              run(() => setMemberStatus(member.membership_id, 'active'))
                            }
                            className={item}
                          >
                            {t('actions.reactivate')}
                          </button>
                        ) : null}
                      </>
                    )}
                  </>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </td>
    </tr>
  )
}

export function TeamView({
  members,
  usage,
  roles,
  currentUserId,
  canManage,
}: {
  members: TeamMember[]
  usage: { used: number; max: number }
  roles: TeamRole[]
  currentUserId: string
  canManage: boolean
}) {
  const t = useTranslations('team')
  const [panel, setPanel] = useState<Panel>(null)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const close = () => setPanel(null)
  const inviteButton = canManage ? (
    <button
      type="button"
      data-testid="team-invite"
      onClick={() => {
        setMessage(null)
        setPanel({ mode: 'invite' })
      }}
      className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground"
    >
      {t('invite.button')}
    </button>
  ) : null
  // Só a própria pessoa na lista: estado vazio do desenho.
  const alone = members.every((m) => m.user_id === currentUserId)

  return (
    <>
      <UsageCard used={usage.used} max={usage.max} />
      <div className="mb-4 flex justify-end">{inviteButton}</div>
      {message ? (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          data-testid="team-message"
          className={`mb-4 rounded-md border px-3 py-2 text-sm ${
            message.kind === 'error' ? 'border-destructive text-destructive' : 'text-ink'
          }`}
        >
          {message.text}
        </p>
      ) : null}
      {alone ? (
        <EmptyState
          title={t('empty.title')}
          description={canManage ? t('empty.description') : t('empty.descriptionReadOnly')}
          action={inviteButton}
        />
      ) : (
        <div className="overflow-x-auto">
          <table
            className="w-full text-left"
            aria-label={t('table.label')}
            data-testid="team-table"
          >
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="pb-2 font-medium">{t('table.person')}</th>
                <th className="pb-2 font-medium">{t('table.jobTitle')}</th>
                <th className="pb-2 font-medium">{t('table.role')}</th>
                <th className="pb-2 font-medium">{t('table.status')}</th>
                <th className="pb-2 text-right font-medium">
                  <span className="sr-only">{t('table.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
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
            </tbody>
          </table>
        </div>
      )}
      {panel?.mode === 'invite' ? (
        <InvitePanel
          roles={roles}
          lastSeat={usage.used + 1 === usage.max}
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
          onClose={close}
        />
      ) : null}
    </>
  )
}
