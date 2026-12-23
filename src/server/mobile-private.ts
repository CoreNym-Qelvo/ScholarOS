import {sql} from "drizzle-orm";
import {sqliteMode} from "./config";
import {atomic,pg,sqlite} from "./db";

// Server-only rows. An expired slot is never usable, even before housekeeping.
export async function putPrivate(id:string,slot:string,payload:string,expires=Number.MAX_SAFE_INTEGER,insertOnly=false){
  const now=Date.now();
  if(sqliteMode)return atomic(db=>{
    db.prepare("delete from mobile_private where expires<=?").run(now);
    db.prepare("insert into mobile_private values(?,?,?,?) on conflict(user_id,slot) do "+
      (insertOnly?"nothing":"update set payload=excluded.payload,expires=excluded.expires")).run(id,slot,payload,expires);
  });
  await pg().transaction(async tx=>{
    await tx.execute(sql`delete from mobile_private where expires<=${now}`);
    await tx.execute(sql`insert into mobile_private values(${id},${slot},${payload},${expires})
      on conflict(user_id,slot) do ${insertOnly?sql`nothing`:sql`update set payload=excluded.payload,expires=excluded.expires`}`);
  });
}

export async function getPrivate(id:string,slot:string,consume=false):Promise<string|undefined>{
  const now=Date.now();
  const row=sqliteMode?sqlite().prepare((consume?"delete":"select payload")+" from mobile_private where user_id=? and slot=? and expires>?"+(consume?" returning payload":"")).get(id,slot,now)
    :(await pg().execute(sql`${consume?sql`delete`:sql`select payload`} from mobile_private
      where user_id=${id} and slot=${slot} and expires>${now} ${consume?sql`returning payload`:sql``}`))[0];
  return row?.payload as string|undefined;
}
