import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir=mkdtempSync(join(tmpdir(),'hostel-test-'));
const env={...process.env,DATA_DIR:dir,PORT:'3099',ADMIN_USERNAME:'test-admin',ADMIN_PASSWORD:'Test-only-password-123!'};
assert.equal(spawnSync(process.execPath,['server/server.mjs','--setup'],{env}).status,0);
let child,cookie='';
const start=async()=>{child=spawn(process.execPath,['server/server.mjs'],{env,stdio:['ignore','pipe','pipe']});await new Promise((ok,no)=>{child.stdout.once('data',ok);child.once('exit',()=>no(Error('Server exited')))});};
const stop=()=>new Promise(ok=>{child.once('exit',ok);child.kill()});
async function request(path,method='GET',body,expected=200,extra={}){const r=await fetch('http://127.0.0.1:3099/api'+path,{method,headers:{'Content-Type':'application/json',Cookie:cookie,...extra},...(body?{body:JSON.stringify(body)}:{})});const b=await r.json();assert.equal(r.status,expected,JSON.stringify(b));return {r,b}}
try{
 await start();await request('/data','GET',null,401);
 await request('/login','POST',{username:'test-admin',password:'wrong'},401);
 const login=await request('/login','POST',{username:'test-admin',password:env.ADMIN_PASSWORD});cookie=login.r.headers.get('set-cookie').split(';')[0];
 await request('/students','POST',{name:'Resident A',phone:'03001234567'},403,{Origin:'https://untrusted.example'});
 for(const name of ['Resident A','Resident B'])await request('/students','POST',{name,phone:'03001234567'},201);
 await request('/units','POST',{name:'A-101',type:'Hostel',capacity:1,rent:18000,maintenance:false},201);
 const booking={student_id:1,unit_id:1,start:'2026-10-01',end:'2026-11-01',status:'Confirmed'};
 await request('/bookings','POST',booking,201);
 await request('/bookings','POST',{...booking,student_id:2},400);
 await request('/bookings','POST',{...booking,student_id:2,start:'2026-11-01',end:'2026-12-01'},201);
 await request('/units/1','PUT',{name:'A-101',type:'Hostel',capacity:1,rent:18000,maintenance:true},400);
 await request('/bookings/1','PUT',{...booking,status:'Cancelled'});
 await request('/bookings','POST',{...booking,student_id:2},201);
 await request('/fees','POST',{student_id:1,month:'2026-10',amount:18000,paid:5000,reference:'Receipt 1'},201);
 await request('/fees','POST',{student_id:1,month:'2026-10',amount:18000,paid:5000},409);
 await request('/fees/1','PUT',{student_id:1,month:'2026-10',amount:18000,paid:19000},400);
 await request('/fees/1','PUT',{student_id:1,month:'2026-10',amount:18000,paid:18000});
 await request('/students/1','DELETE',{},409);
 await request('/inquiries','POST',{name:'Visitor',phone:'03000000000',message:'Studio flat'},201);
 const saved=(await request('/data')).b;assert.equal(saved.fees[0].paid,1800000);assert.equal(saved.inquiries.length,1);
 await stop();await start();assert.equal((await request('/data')).b.bookings.length,3);
 await request('/logout','POST',{});await request('/data','GET',null,401);
 console.log('PASS: authentication, CSRF, CRUD, overlap/capacity, cancellation, adjacent dates, fees, duplicates, history protection, inquiries, restart persistence and logout.');
}finally{if(child?.exitCode===null)await stop();rmSync(dir,{recursive:true,force:true})}
