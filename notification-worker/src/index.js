import { googleAccess, googleClient, tokenHash, filter, timestamp, string, integer } from './google.js'
import { streams, eventPayload, localReminderDate, reminderPayload, published } from './events.js'

const MAX_AGE=86400000, PAGE=12, MAX_USERS=250, MAX_DEVICES=500, TOKEN_PATH=/^users\/[^/]+\/pushTokens\/[a-f0-9]{40}$/
const DEAD_CODES=new Set(['UNREGISTERED','SENDER_ID_MISMATCH'])
const nowIso=ms=>new Date(ms).toISOString()
const sql=(db,query,...args)=>db.prepare(query).bind(...args)
const changes=result=>Number(result?.meta?.changes||0)
const enqueue=(db,jobs)=>sql(db,`INSERT OR IGNORE INTO jobs (id,path,payload,created,due)
 SELECT json_extract(value,'$.id'),json_extract(value,'$.path'),json_extract(value,'$.payload'),
 json_extract(value,'$.created'),json_extract(value,'$.due') FROM json_each(?)`,JSON.stringify(jobs))
const cursorWrite=(db,key,stamp,doc='')=>sql(db,'INSERT INTO cursors(stream,stamp,doc) VALUES(?,?,?) ON CONFLICT(stream) DO UPDATE SET stamp=excluded.stamp,doc=excluded.doc',key,stamp,doc)
async function roster(db,api){
  const profiles=await api.query('users',{limit:MAX_USERS+1})
  const devices=await api.query('pushTokens',{allDescendants:true,limit:MAX_DEVICES+1})
  if(profiles.rows.length>MAX_USERS||devices.rows.length>MAX_DEVICES)throw new Error('Roster exceeds free-worker configured capacity')
  const map=new Map(profiles.rows.filter(r=>r.path==='users/'+r.id).map(r=>[r.id,{...r.data,id:r.id,paths:[]}]))
  const dead=new Map((await db.prepare('SELECT path,since FROM dead_devices').all()).results.map(r=>[r.path,r.since]))
  for(const d of devices.rows){
    if(!TOKEN_PATH.test(d.path)||typeof d.data.token!=='string')continue
    // Skip rejected registrations unless the app has saved the device again since.
    if(dead.has(d.path)&&!(Date.parse(d.data.updatedAt)>dead.get(d.path)))continue
    map.get(d.path.split('/')[1])?.paths.push(d.path)
  }
  return [...map.values()]
}
function jobsFor(rows,userRows,build,key,now){
  const jobs=[]
  for(const row of rows){
    if(row.when&&Date.parse(row.when)<now-MAX_AGE)continue
    for(const user of userRows){
      if(!user.paths.length)continue
      const payload=build(row,user)
      if(!payload)continue
      for(const path of user.paths){
        jobs.push({id:key(row)+'|'+path,path,payload:JSON.stringify(payload),created:now,due:now})
      }
    }
  }
  return jobs
}
export async function poll(env,api,now=Date.now()){
  const db=env.STATE
  let people
  const users=()=>people||(people=roster(db,api))
  const saved=await db.prepare('SELECT stream,stamp,doc FROM cursors').all()
  const map=new Map(saved.results.map(row=>[row.stream,row]))
  // First run starts at activation, not at the beginning of the existing database.
  for(const [collection,field] of streams){
    const key=collection+':'+field
    const cursor=map.get(key)
    if(!cursor){
      await cursorWrite(db,key,nowIso(now)).run()
      continue
    }
    const res=await api.query(collection,{
      filters:[filter(field,'GREATER_THAN_OR_EQUAL',timestamp(cursor.stamp))],
      order:[field,'__name__'],cursor,limit:PAGE
    })
    const rows=res.rows.map(row=>({...row,when:row.data[field]}))
    if(!rows.length)continue
    const last=rows.at(-1)
    if(!last.when)throw new Error('Missing stream timestamp')
    // Even if a batch is repeated, the deterministic job IDs are inserted only once.
    const jobs=await jobsFor(rows,await users(),(row,user)=>eventPayload(collection,field,row,user),row=>key+'|'+row.name+'|'+row.when,now)
    await db.batch([enqueue(db,jobs),cursorWrite(db,key,last.when,last.name)])
  }
  const reminder=localReminderDate(now)
  if(reminder&&!map.has('reminder:'+reminder.key)){
    const range=async(collection,date)=>(await api.query(collection,{filters:[filter('dateTs','GREATER_THAN_OR_EQUAL',integer(date)),filter('dateTs','LESS_THAN',integer(date+86400000))],limit:20})).rows
    const rehearsals=await range('rehearsals',reminder.saturday)
    const services=await range('services',reminder.sunday)
    // Date slots guarantee a single service/rehearsal per calendar day.
    const members=(rehearsals.length||services.length)?await users():[]
    const jobs=jobsFor(rehearsals,members,(r,u)=>reminderPayload('rehearsals',r,u,reminder.key),r=>'reminder:rehearsal:'+reminder.key+':'+r.id,now)
    for(const row of services.slice(0,2)){
      const sets=await api.query('setlists',{filters:[filter('serviceId','EQUAL',string(row.id))],limit:100})
      const existing=new Set(sets.rows.filter(r=>published(r.data.status)).map(r=>r.data.section))
      jobs.push(...jobsFor([row],members,(r,u)=>reminderPayload('services',r,u,reminder.key,existing),r=>'reminder:service:'+reminder.key+':'+r.id,now))
    }
    await db.batch([enqueue(db,jobs),cursorWrite(db,'reminder:'+reminder.key,nowIso(now))])
  }
}
export async function drain(env,api,now=Date.now()){
  const db=env.STATE
  const rows=(await sql(db,"SELECT * FROM jobs WHERE state='ready' AND due<=? ORDER BY due,id LIMIT 10",now).all()).results
  // Recheck the live Firestore registration before every send. Raw FCM tokens never enter D1.
  const dropped=new Set()
  for(const job of rows){
    if(dropped.has(job.path))continue
    if(job.created<now-MAX_AGE||!TOKEN_PATH.test(job.path)){
      await sql(db,"UPDATE jobs SET state='expired',payload='' WHERE id=?",job.id).run()
      continue
    }
    let result
    try {
      const device=await api.get(job.path)
      if(!device?.data?.token||await tokenHash(device.data.token)!==job.path.split('/').at(-1))result={ok:false,permanent:true,code:'NO_DEVICE'}
      else result=await api.send(device.data.token,JSON.parse(job.payload))
    } catch { result={ok:false,code:'NETWORK'} }
    const attempts=job.attempts+1
    if(DEAD_CODES.has(result.code)){
      dropped.add(job.path)
      // Also drop this device's other queued work so it cannot use up send slots.
      await db.batch([
        sql(db,'INSERT INTO dead_devices(path,since) VALUES(?,?) ON CONFLICT(path) DO UPDATE SET since=excluded.since',job.path,now),
        sql(db,"UPDATE jobs SET state='failed',payload='' WHERE path=? AND state='ready' AND id<>?",job.path,job.id)
      ])
    }
    if(result.ok||result.permanent||attempts>=5){
      await sql(db,"UPDATE jobs SET state=?,payload='',attempts=? WHERE id=?",result.ok?'sent':'failed',attempts,job.id).run()
    }else{
      await sql(db,'UPDATE jobs SET attempts=?,due=? WHERE id=?',attempts,now+Math.min(3600000,60000*2**attempts),job.id).run()
    }
    console.info('Push result', {accepted:result.ok,code:result.code||'OK'})
  }
  // Keep only short-lived dedup markers / retry rows.
  await sql(db,'DELETE FROM jobs WHERE created<?',now-2*MAX_AGE).run()
  await sql(db,"DELETE FROM cursors WHERE stream LIKE 'reminder:%' AND stamp<?",nowIso(now-7*MAX_AGE)).run()
}
async function tick(env,now){
  const lease=await sql(env.STATE,`INSERT INTO leases(name,expires) VALUES('cron',?)
    ON CONFLICT(name) DO UPDATE SET expires=excluded.expires WHERE leases.expires<?`,now+300000,now).run()
  if(!changes(lease))return
  try{
    const api=googleClient(env,await googleAccess(env))
    // A polling error must not prevent existing queued work from being sent.
    try{await poll(env,api,now)}catch(error){console.error('Poll failed:',error.message)}
    await drain(env,api,now)
  }finally{
    await sql(env.STATE,"DELETE FROM leases WHERE name='cron' AND expires=?",now+300000).run()
  }
}
function json(data,status){
  return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
}
export default{
  async fetch(request){
    const path=new URL(request.url).pathname
    if(path==='/health'&&request.method==='GET')return json({service:'agm-notification-worker',ok:true},200)
    return json({message:'Not found.'},404)
  },
  scheduled(event,env,ctx){ctx.waitUntil(tick(env,event.scheduledTime||Date.now()))}
}
