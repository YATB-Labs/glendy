v=$1; S=$2; D=$S/reh2-$v; mkdir -p $D/drizzle; cp drizzle/*.sql $D/drizzle/; rm $D/drizzle/0078_*.sql
cp $S/reh-$v/wrangler.json $D/
A="--local --config $D/wrangler.json --persist-to $D/state"
npx wrangler d1 migrations apply DB $A >$D/log 2>&1; echo "$v base exit $?"
owner=$(npx wrangler d1 execute DB $A --json --command "select name from pragma_table_info('brand') where name in ('user_id','owner_id','owner_user_id','created_by')" | grep -o '"name": "[a-z_]*"' | cut -d'"' -f4)
sed "s/INTO brand (id,user_id,name)/INTO brand (id,$owner,name)/" $S/reh-$v/seed.sql > $D/seed.sql
npx wrangler d1 execute DB $A --file $D/seed.sql >$D/seed.log 2>&1; echo "$v seed exit $? (owner=$owner)"; grep -iE error $D/seed.log
if [ $v = generated ]; then cp $S/generated.sql $D/drizzle/0078_drop_retired_billing_tables.sql; else cp drizzle/0078_*.sql $D/drizzle/; fi
npx wrangler d1 migrations apply DB $A >$D/drop.log 2>&1; echo "$v drop exit $?"; grep -iE "error|failed|✅|❌" $D/drop.log
npx wrangler d1 execute DB $A --json --command "select (select count(*) from sqlite_master where type='table' and (name in ('wallet_ledger','wallet_topup','wallet_entry_type','wallet_topup_status','byom_subscription','byom_interval','mcp_weekly_usage','agent_call_balance','agent_call_ledger','agent_call_purchase','agent_call_entry_kind','carousel_purchase','carousel_charge'))) as retired_left, (select count(*) from user) users, (select count(*) from brand) brands, (select count(*) from billing_customer) customers, (select count(*) from agent_call_subscription) subs, (select call_count from agent_call_free_weekly_usage) free_calls, (select count(*) from pragma_foreign_key_check) fk_errors" | grep -E '": ([0-9]+|null)' | grep -v duration | tr -d '\n'; echo
