-- 1.47 PR D: a sala ganha cor do ícone e mais opções de ícone. Nada mais na sala muda.
--  - rooms.color: mesma paleta das cores de profissional (app.agenda_color_keys()). Padrão
--    'petrol' (o verde-petróleo da marca): as salas que já existem continuam com a cor de hoje.
--  - rooms.icon: a lista antiga (8) continua valendo e ganha 12 novas; nenhum valor some.
alter table public.rooms drop constraint rooms_icon_check;
alter table public.rooms add constraint rooms_icon_check check (icon = any (array[
  'default', 'therapy', 'pilates', 'assessment', 'recovery', 'equipment', 'hydro', 'home_care',
  'massage', 'consult', 'kids', 'mind', 'bones', 'eye', 'dental', 'lab', 'video', 'group',
  'office', 'beauty'
]));

alter table public.rooms
  add column color text not null default 'petrol'
    constraint rooms_color_check check (color = any (app.agenda_color_keys()));
