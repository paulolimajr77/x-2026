'use client'
import { DoorOpen, Infinity as InfinityIcon, Plus, Users } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { RowMenu } from '@/components/layout/RowMenu'
import { SettingsHeader } from '@/components/settings/SettingsHeader'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { archiveRoom, createRoom, updateRoom } from '@/lib/rooms-actions'
import { capacityLabelParts, type Room, type RoomFormState } from '@/lib/rooms'
import { ROOM_ICON_COMPONENTS } from './room-icons'
import { RoomPanel } from './RoomPanel'

type Panel = { mode: 'new' } | { mode: 'edit'; room: Room } | null

function RoomCard({ room, canEdit, onEdit }: { room: Room; canEdit: boolean; onEdit: () => void }) {
  const t = useTranslations('rooms')
  const clinic = useRenderedClinic()
  const [menu, setMenu] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const Icon = ROOM_ICON_COMPONENTS[room.icon]
  const cap = capacityLabelParts(room.capacity)

  const archive = () =>
    startTransition(async () => {
      const result: RoomFormState = await archiveRoom(clinic, room.id)
      if (!result.ok) setError(result.error ?? 'generic')
      else setMenu(false)
    })

  return (
    <li data-testid="room-card" className="min-w-0">
      <Card className="h-full">
        <CardContent className="flex h-full flex-col items-start gap-3">
          <div className="flex w-full flex-wrap items-start justify-between gap-2">
            <span className="flex size-12 items-center justify-center rounded-lg bg-primary-soft text-primary-ink">
              <Icon aria-hidden="true" className="size-5" />
            </span>
            <Badge variant="brand" data-testid="room-capacity">
              {cap.kind === 'unlimited' ? (
                <>
                  <InfinityIcon aria-hidden="true" />
                  {t('card.unlimited')}
                </>
              ) : (
                <>
                  <Users aria-hidden="true" />
                  {t('card.simultaneous', { count: cap.count })}
                </>
              )}
            </Badge>
          </div>
          <h2 className="max-w-full text-[1.1em] font-semibold break-words text-ink">
            {room.name}
          </h2>
          {room.description ? (
            <p className="max-w-full break-words text-muted-foreground">{room.description}</p>
          ) : null}
          {canEdit ? (
            <div className="mt-auto flex gap-2 pt-1">
              <Button type="button" variant="outline" onClick={onEdit}>
                {t('menu.edit')}
              </Button>
              <RowMenu
                label={t('menu.open', { name: room.name })}
                testId="room-menu"
                open={menu}
                onOpenChange={(next) => {
                  setMenu(next)
                  setConfirming(false)
                  setError(null)
                }}
              >
                {confirming ? (
                  <>
                    <p className="px-3 py-2 text-sm">
                      {t('menu.archiveConfirm', { name: room.name })}
                    </p>
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={pending}
                      data-testid="room-archive-confirm"
                      className="font-bold"
                      onSelect={(event) => {
                        event.preventDefault()
                        archive()
                      }}
                    >
                      {t('menu.archiveYes')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={(event) => {
                        event.preventDefault()
                        setConfirming(false)
                      }}
                    >
                      {t('menu.archiveNo')}
                    </DropdownMenuItem>
                    {error ? (
                      <p role="alert" className="px-3 py-2 text-xs text-destructive">
                        {t.has(`errors.${error}` as never)
                          ? t(`errors.${error}` as never)
                          : t('errors.generic')}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <>
                    <DropdownMenuItem onSelect={onEdit}>{t('menu.edit')}</DropdownMenuItem>
                    <DropdownMenuItem
                      data-testid="room-archive"
                      onSelect={(event) => {
                        event.preventDefault()
                        setConfirming(true)
                      }}
                    >
                      {t('menu.archive')}
                    </DropdownMenuItem>
                  </>
                )}
              </RowMenu>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </li>
  )
}

export function RoomsView({ rooms, canEdit }: { rooms: Room[]; canEdit: boolean }) {
  const t = useTranslations('rooms')
  const clinic = useRenderedClinic()
  const [panel, setPanel] = useState<Panel>(null)
  const close = () => setPanel(null)
  const newButton = canEdit ? (
    <Button type="button" data-testid="room-new" onClick={() => setPanel({ mode: 'new' })}>
      <Plus aria-hidden="true" />
      {t('new')}
    </Button>
  ) : null

  return (
    <>
      <SettingsHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={rooms.length > 0 ? newButton : null}
      />
      {rooms.length === 0 ? (
        <EmptyState
          title={t('empty.title')}
          description={canEdit ? t('empty.description') : t('empty.descriptionReadOnly')}
          icon={<DoorOpen />}
          action={newButton}
        />
      ) : (
        <ul className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,17.5rem),1fr))]">
          {rooms.map((room) => (
            <RoomCard
              key={room.id}
              room={room}
              canEdit={canEdit}
              onEdit={() => {
                setPanel({ mode: 'edit', room })
              }}
            />
          ))}
        </ul>
      )}
      {panel?.mode === 'new' ? (
        <RoomPanel key="new" room={null} action={createRoom.bind(null, clinic)} onClose={close} />
      ) : null}
      {panel?.mode === 'edit' ? (
        <RoomPanel
          key={panel.room.id}
          room={panel.room}
          action={updateRoom.bind(null, clinic, panel.room.id)}
          onClose={close}
        />
      ) : null}
    </>
  )
}
