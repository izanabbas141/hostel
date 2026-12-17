import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { resolve, extname, relative, isAbsolute, sep } from 'node:path';
const dataDir=resolve(process.env.DATA_DIR || 'data'); mkdirSync(dataDir,{recursive:true});
const db=new DatabaseSync(resolve(dataDir,'hostel.sqlite'));
db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY,username TEXT UNIQUE,password TEXT);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,expires INTEGER);
CREATE TABLE IF NOT EXISTS units(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL,type TEXT NOT NULL,capacity INTEGER NOT NULL,rent INTEGER NOT NULL,maintenance INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS students(id INTEGER PRIMARY KEY,name TEXT NOT NULL,phone TEXT NOT NULL,email TEXT NOT NULL DEFAULT '',notes TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY,student_id INTEGER NOT NULL REFERENCES students(id),unit_id INTEGER NOT NULL REFERENCES units(id),start TEXT NOT NULL,end TEXT NOT NULL,status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fees(id INTEGER PRIMARY KEY,student_id INTEGER NOT NULL REFERENCES students(id),month TEXT NOT NULL,amount INTEGER NOT NULL,paid INTEGER NOT NULL,reference TEXT NOT NULL DEFAULT '',UNIQUE(student_id,month));
CREATE TABLE IF NOT EXISTS inquiries(id INTEGER PRIMARY KEY,details TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'New',created TEXT NOT NULL);`);
const hash=p=>{const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(p,salt,64).toString('hex')};
if(process.argv.includes('--setup')){
 const {ADMIN_USERNAME:u,ADMIN_PASSWORD:p}=process.env;
 if(!u?.trim() || u.length>2000 || !p || p.length<12 || p.length>2000)throw Error('Set ADMIN_USERNAME and ADMIN_PASSWORD (at least 12 characters).');
 db.prepare('INSERT INTO admins(username,password) VALUES(?,?) ON CONFLICT(username) DO UPDATE SET password=excluded.password').run(u.trim(),hash(p));
 db.exec('DELETE FROM sessions'); console.log('Admin account saved. Start the website with npm run dev.');process.exit();
}
const one=(q,...a)=>db.prepare(q).get(...a),all=(q,...a)=>db.prepare(q).all(...a),run=(q,...a)=>db.prepare(q).run(...a);
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const str=(v,label,required=true)=>{if(typeof v!=='string'||v.length>2000||(required&&!v.trim()))fail('Invalid '+label);return v.trim()};
const num=(v,label,min=0)=>{const n=Number(v);if(v===''||v==null||!Number.isSafeInteger(n)||n<min||n>1e9)fail('Invalid '+label);return n};
const date=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail('Invalid date');return v};
const money=v=>{const n=Number(v);if(v===''||v==null||!Number.isFinite(n)||n<0||n>1e7)fail('Invalid amount');return Math.round(n*100)};
const token=req=>(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('session='))?.slice(8)||'';
const digest=t=>createHash('sha256').update(t).digest('hex');
const limits=new Map();
function limit(req,key,max){const k=key+req.socket.remoteAddress,now=Date.now();let l=limits.get(k);if(!l||l.until<now)l={n:0,until:now+900000};limits.set(k,l);if(++l.n>max)fail('Too many attempts. Try again in 15 minutes.',429)}
setInterval(()=>{for(const [k,v] of limits)if(v.until<Date.now())limits.delete(k);run('DELETE FROM sessions WHERE expires<?',Date.now())},60000).unref();
async function body(req){let s='';for await(const c of req){s+=c;if(s.length>20000)fail('Request too large',413)}try{return JSON.parse(s||'{}')}catch{fail('Invalid JSON')}}
const secure=process.env.COOKIE_SECURE==='true';
const cookie=t=>`session=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${t?28800:0}${secure?'; Secure':''}`;
http.createServer(async(req,res)=>{
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))};
 try{
 const path=new URL(req.url,'http://localhost').pathname,m=req.method;
 if(!path.startsWith('/api/')){
  if(!['GET','HEAD'].includes(m))fail('Not found',404);
  const root=resolve('dist'),candidate=resolve(root,'.'+decodeURIComponent(path));
  const localPath=relative(root,candidate);
  if(localPath==='..'||localPath.startsWith('..'+sep)||isAbsolute(localPath))fail('Not found',404);
  const file=existsSync(candidate)&&extname(candidate)?candidate:resolve(root,'index.html');
  if(!existsSync(file))fail('Run npm run build first, or use npm run dev.',404);
  res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});res.end(m==='HEAD'?undefined:readFileSync(file));return;
 }
 if(!['GET','HEAD'].includes(m)){
  if(!req.headers['content-type']?.startsWith('application/json'))fail('JSON required',415);
  if(req.headers.origin && new URL(req.headers.origin).host!==req.headers.host)fail('Origin not allowed',403);
 }
 if(path==='/api/login'&&m==='POST'){
  limit(req,'login',15);const b=await body(req),u=str(b.username,'username');
  str(b.password,'password');const p=b.password;
  const admin=one('SELECT * FROM admins WHERE username=?',u),[salt,key]=(admin?.password||('invalid:'+ '00'.repeat(64))).split(':');
  if(!timingSafeEqual(scryptSync(p,salt,64),Buffer.from(key,'hex'))||!admin)fail('Incorrect username or password',401);
  const t=randomBytes(32).toString('hex');run('INSERT INTO sessions VALUES(?,?)',digest(t),Date.now()+28800000);res.setHeader('Set-Cookie',cookie(t));return send(200,{ok:true});
 }
 if(path==='/api/inquiries'&&m==='POST'){
  limit(req,'inquiry',30);const b=await body(req);str(b.name,'name');str(b.phone,'phone');
  const clean={};for(const k of ['name','phone','email','type','room','date','duration','persons','message'])clean[k]=str(String(b[k]||''),k,false);
  run('INSERT INTO inquiries(details,created) VALUES(?,?)',JSON.stringify(clean),new Date().toISOString());return send(201,{ok:true});
 }
 if(!one('SELECT token FROM sessions WHERE token=? AND expires>?',digest(token(req)),Date.now()))fail('Please log in',401);
 if(path==='/api/logout'&&m==='POST'){run('DELETE FROM sessions WHERE token=?',digest(token(req)));res.setHeader('Set-Cookie',cookie(''));return send(200,{ok:true})}
 if(path==='/api/data'&&m==='GET')return send(200,{units:all('SELECT * FROM units'),students:all('SELECT * FROM students'),bookings:all('SELECT * FROM bookings'),fees:all('SELECT * FROM fees'),inquiries:all('SELECT * FROM inquiries ORDER BY id DESC').map(x=>({...x,details:JSON.parse(x.details)}))});
 const match=path.match(/^\/api\/(units|students|bookings|fees|inquiries)(?:\/(\d+))?$/);if(!match)fail('Not found',404);
 const [,table,idText]=match,id=idText?num(idText,'id',1):null;
 if(id&&!one(`SELECT id FROM ${table} WHERE id=?`,id))fail('Record not found',404);
 if(m==='DELETE'&&id){if(!['units','students'].includes(table))fail('Keep booking and fee history; edit their status instead.');run(`DELETE FROM ${table} WHERE id=?`,id);return send(200,{ok:true})}
 if(!((m==='POST'&&!id)||(m==='PUT'&&id)))fail('Method not allowed',405);
 const b=await body(req);let fields,values;
 if(table==='units'){
  const type=str(b.type,'type');if(!['Hostel','Flat'].includes(type))fail('Invalid unit type');
  fields=['name','type','capacity','rent','maintenance'];values=[str(b.name,'name'),type,num(b.capacity,'capacity',1),money(b.rent),b.maintenance?1:0];
  if(id){const active=all("SELECT * FROM bookings WHERE unit_id=? AND status='Confirmed'",id);if(active.length&&(values[4]||values[2]<one('SELECT capacity FROM units WHERE id=?',id).capacity))fail('End or reassign confirmed bookings before maintenance or reducing capacity.');}
 }
 if(table==='students'){fields=['name','phone','email','notes'];values=[str(b.name,'name'),str(b.phone,'phone'),str(b.email||'','email',false),str(b.notes||'','notes',false)]}
 if(table==='bookings'){
  const sid=num(b.student_id,'student',1),uid=num(b.unit_id,'unit',1),start=date(b.start),end=date(b.end),status=str(b.status,'status');
  if(end<=start)fail('Check-out must be after check-in.');if(!['Confirmed','Cancelled','Completed'].includes(status))fail('Invalid booking status');
  const u=one('SELECT * FROM units WHERE id=?',uid);if(!u||!one('SELECT id FROM students WHERE id=?',sid))fail('Select an existing unit and resident.');
  if(status==='Confirmed'){
   if(u.maintenance)fail('Unit is under maintenance.');
   if(one("SELECT id FROM bookings WHERE student_id=? AND status='Confirmed' AND start<? AND end>? AND id!=?",sid,end,start,id||0))fail('Resident already has a booking for these dates.');
   const overlaps=all("SELECT start,end FROM bookings WHERE unit_id=? AND status='Confirmed' AND start<? AND end>? AND id!=?",uid,end,start,id||0);
   const events=[[start,1],[end,-1],...overlaps.flatMap(x=>[[x.start,1],[x.end,-1]])].sort((a,b)=>a[0].localeCompare(b[0])||a[1]-b[1]);let n=0;for(const [,delta]of events){n+=delta;if(n>u.capacity)fail('No space available for these dates.');}
  }
  fields=['student_id','unit_id','start','end','status'];values=[sid,uid,start,end,status];
 }
 if(table==='fees'){
  const amount=money(b.amount),paid=money(b.paid),month=str(b.month,'month');if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))fail('Invalid fee month');if(paid>amount)fail('Paid amount cannot exceed fee.');
  fields=['student_id','month','amount','paid','reference'];values=[num(b.student_id,'student',1),month,amount,paid,str(b.reference||'','reference',false)];
 }
 if(table==='inquiries'){if(!id)fail('Use public inquiry form');if(!['New','Contacted','Closed'].includes(b.status))fail('Invalid status');fields=['status'];values=[b.status]}
 if(id)run(`UPDATE ${table} SET ${fields.map(x=>x+'=?').join(',')} WHERE id=?`,...values,id);
 else run(`INSERT INTO ${table}(${fields.join(',')}) VALUES(${fields.map(()=>'?').join(',')})`,...values);
 send(id?200:201,{ok:true});
 }catch(e){const msg=e.message.includes('UNIQUE constraint')?'This record already exists.':e.message.includes('FOREIGN KEY')?'Record is referenced by history, or the selected resident does not exist.':e.status?e.message:'Server error';if(!e.status&&!e.message.includes('constraint'))console.error(e);send(e.status|| (e.message.includes('constraint')?409:500),{error:msg})}
}).listen(Number(process.env.PORT||3001),'0.0.0.0',()=>console.log('Hostel server: http://localhost:'+(process.env.PORT||3001)));
