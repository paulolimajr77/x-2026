import {
  BedDouble,
  ClipboardList,
  DoorOpen,
  Dumbbell,
  HeartPulse,
  House,
  PersonStanding,
  Waves,
  type LucideIcon,
} from 'lucide-react'
import type { RoomIcon } from '@/lib/rooms'

/** Cada valor de ROOM_ICONS tem um ícone do lucide (o Record obriga a cobrir todos). */
export const ROOM_ICON_COMPONENTS: Record<RoomIcon, LucideIcon> = {
  default: DoorOpen,
  therapy: HeartPulse,
  pilates: PersonStanding,
  assessment: ClipboardList,
  recovery: BedDouble,
  equipment: Dumbbell,
  hydro: Waves,
  home_care: House,
}
