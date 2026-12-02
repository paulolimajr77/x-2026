'use client'
import { Ellipsis, Infinity as InfinityIcon, Users } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { EmptyState } from '@/components/layout/EmptyState'
import { archiveRoom, createRoom, updateRoom } from '@/lib/rooms-actions'
import { capacityLabelParts, type Room, type RoomFormState } from '@/lib/rooms'
import { ROOM_ICON_COMPONENTS } from './room-icons'
import { RoomPanel } from './RoomPanel'

type Panel = { mode: 'new' } | { mode: 'edit'; room: Room } | null

function RoomCard({ room, canEdit, onEdit }: { room: Room; canEdit: boolean; onEdit: () => void }) {
  const t = useTranslations('rooms')
  const [menu, setMenu] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const Icon = ROOM_ICON_COMPONENTS[room.icon]
  const cap = capacityLabelParts(room.capacity)

  const archive = () =>
    startTransition(async () => {
      const result: RoomFormState = await archiveRoom(room.id)
      if (!result.ok) setError(result.error ?? 'generic')
      else setMenu(false)
    })

  return (
    <li
      data-testid="room-card"
      className="relative flex flex-col gap-2 rounded-lg border bg-card p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="flex size-10 items-center justify-center rounded-md bg-accent text-brand">
          <Icon aria-hidden="true" className="size-5" />
        </span>
        {canEdit ? (
          <div className="relative">
            <button
              type="button"
              aria-label={t('menu.open', { name: room.name })}
              aria-expanded={menu}
              aria-haspopup="menu"
              data-testid="room-menu"
              onClick={() => {
                setMenu((v) => !v)
                setConfirming(false)
                setError(null)
              }}
              className="rounded-md p-1 hover:bg-accent"
            >
              <Ellipsis aria-hidden="true" className="size-5" />
            </button>
            {menu ? (
              <div
                role="menu"
                className="absolute right-0 z-10 mt-1 w-56 rounded-md border bg-card p-1 shadow-md"
              >
                {confirming ? (
                  <div className="flex flex-col gap-2 p-2 text-sm">
                    <p>{t('menu.archiveConfirm', { name: room.name })}</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={pending}
                        data-testid="room-archive-confirm"
                        onClick={archive}
                        className="rounded-md bg-brand px-3 py-1 text-primary-foreground disabled:opacity-50"
                      >
                        {t('menu.archiveYes')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirming(false)}
                        className="rounded-md border px-3 py-1"
                      >
                        {t('menu.archiveNo')}
                      </button>
                    </div>
                    {error ? (
                      <p role="alert" className="text-xs text-destructive">
                        {t.has(`errors.${error}` as never)
                          ? t(`errors.${error}` as never)
                          : t('errors.generic')}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenu(false)
                        onEdit()
                      }}
                      className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent"
                    >
                      {t('menu.edit')}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="room-archive"
                      onClick={() => setConfirming(true)}
                      className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent"
                    >
                      {t('menu.archive')}
                    </button>
                  </>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <h3 className="text-base font-semibold text-ink">{room.name}</h3>
      <p
        data-testid="room-capacity"
        className="flex items-center gap-1 text-sm text-muted-foreground"
      >
        {cap.kind === 'unlimited' ? (
          <>
            <InfinityIcon aria-hidden="true" className="size-4" />
            {t('card.unlimited')}
          </>
        ) : (
          <>
            <Users aria-hidden="true" className="size-4" />
            {t('card.simultaneous', { count: cap.count })}
          </>
        )}
      </p>
      {room.description ? (
        <p className="text-sm text-muted-foreground break-words">{room.description}</p>
      ) : null}
    </li>
  )
}

export function RoomsView({ rooms, canEdit }: { rooms: Room[]; canEdit: boolean }) {
  const t = useTranslations('rooms')
  const [panel, setPanel] = useState<Panel>(null)
  const close = () => setPanel(null)
  const newButton = canEdit ? (
    <button
      type="button"
      data-testid="room-new"
      onClick={() => setPanel({ mode: 'new' })}
      className="rounded-md bg-brand px-4 py-2 text-sm text-primary-foreground"
    >
      {t('new')}
    </button>
  ) : null

  return (
    <>
      <div className="mb-4 flex justify-end">{rooms.length > 0 ? newButton : null}</div>
      {rooms.length === 0 ? (
        <EmptyState
          title={t('empty.title')}
          description={canEdit ? t('empty.description') : t('empty.descriptionReadOnly')}
          action={newButton}
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rooms.map((room) => (
            <RoomCard
              key={room.id}
              room={room}
              canEdit={canEdit}
              onEdit={() => setPanel({ mode: 'edit', room })}
            />
          ))}
        </ul>
      )}
      {panel?.mode === 'new' ? (
        <RoomPanel key="new" room={null} action={createRoom} onClose={close} />
      ) : null}
      {panel?.mode === 'edit' ? (
        <RoomPanel
          key={panel.room.id}
          room={panel.room}
          action={updateRoom.bind(null, panel.room.id)}
          onClose={close}
        />
      ) : null}
    </>
  )
}
