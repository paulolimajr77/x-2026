-- Correção (achada na tarefa 1.15): numa transação nova, a sessão do app não conseguia editar nem
-- cancelar venda. O gatilho app.sales_before_update rodava como quem grava e chama
-- app.is_trusted_db_role(), que a sessão não pode executar ("permission denied for function").
-- Os testes de 1.19 não viam porque o mesmo comando já tinha sido avaliado antes, na mesma
-- transação, como dono do banco. Como security definer o gatilho continua reconhecendo o papel de
-- quem chamou (é o "role" da sessão) e conferindo as permissões de auth.uid() na clínica da linha.
alter function app.sales_before_update() security definer;
revoke all on function app.sales_before_update() from public, anon, authenticated, service_role;

-- Cancelar a venda apaga o que ainda não foi pago, menos a cobrança de sessão que já aconteceu
-- (realizada ou falta) no pacote "por atendimento": o serviço foi prestado. Quem quiser perdoar
-- apaga o lançamento no financeiro.
create or replace function app.sales_after_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.finance_entries e
   where e.organization_id = new.organization_id
     and e.sale_id = new.id
     and e.status = 'pending'
     and not exists (
       select 1 from public.appointments a
        where a.id = e.appointment_id
          and a.organization_id = e.organization_id
          and a.status in ('done', 'no_show'));
  return null;
end;
$$;

revoke all on function app.sales_after_cancel() from public, anon, authenticated, service_role;
