import {
  Book,
  Bot,
  Calendar,
  ChartColumn,
  Funnel,
  House,
  MessageCircle,
  Plug,
  Settings,
  ShoppingBag,
  Users,
  Wallet,
  Workflow,
  type LucideIcon,
} from 'lucide-react'

/** Ícone de cada item do menu, pela chave de lib/nav. */
export const NAV_ICONS: Record<string, LucideIcon> = {
  home: House,
  agenda: Calendar,
  conversations: MessageCircle,
  patients: Users,
  leads: Funnel,
  sales: ShoppingBag,
  finance: Wallet,
  reports: ChartColumn,
  agents: Bot,
  flows: Workflow,
  knowledge: Book,
  channels: Plug,
  settings: Settings,
}
