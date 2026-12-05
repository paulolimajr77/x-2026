-- Correção (achada na tarefa 1.15): numa transação nova, a sessão do app não conseguia editar nem
-- cancelar venda. O gatilho app.sales_before_update rodava como quem grava e chama
-- app.is_trusted_db_role(), que a sessão não pode executar ("permission denied for function").
-- Os testes de 1.19 não viam porque o mesmo comando já tinha sido avaliado antes, na mesma
-- transação, como dono do banco. Como security definer o gatilho continua reconhecendo o papel de
-- quem chamou (é o "role" da sessão) e conferindo as permissões de auth.uid() na clínica da linha.
alter function app.sales_before_update() security definer;
revoke all on function app.sales_before_update() from public, anon, authenticated, service_role;
