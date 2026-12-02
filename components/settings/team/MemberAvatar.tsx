import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { initials } from '@/lib/display-name'
import { cn } from '@/lib/utils'

/** Avatar do desenho (um canto reto) nas telas de equipe. Só enfeite: o nome vem ao lado. */
export function MemberAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <Avatar aria-hidden="true" className={cn('size-9 after:hidden', className)}>
      <AvatarFallback className="rounded-[999px_999px_999px_4px] bg-primary-soft text-[length:inherit] font-extrabold text-primary-ink">
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  )
}
