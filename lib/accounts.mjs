import {randomBytes,randomUUID,createHash,scrypt as scryptCallback} from 'node:crypto';
import {promisify} from 'node:util';
import {ApiError} from './prodigi.mjs';
import {equal} from './security.mjs';
import {address} from './service.mjs';
const scrypt=promisify(scryptCallback);
const digest=value=>createHash('sha256').update(value).digest('hex');
const normalizedEmail=value=>typeof value==='string'?value.trim().toLowerCase():'';
const validEmail=value=>value.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validPassword=value=>typeof value==='string'&&value.length>=12&&value.length<=128;
const dummySalt='pfotenportrait-missing-account';

export class Accounts{
 constructor({store,env}){
  this.db=store.db;this.secure=env.NODE_ENV==='production';this.cookieName=this.secure?'__Host-pfoten_session':'pfoten_session';this.attempts=new Map();this.busy=0;
  this.db.exec(`CREATE TABLE IF NOT EXISTS customers(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,name TEXT NOT NULL,password TEXT NOT NULL,recovery TEXT NOT NULL,address TEXT,created INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS customer_sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL,csrf TEXT NOT NULL,expires INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS customer_artworks(user_id TEXT NOT NULL,artwork_id TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(user_id,artwork_id));
   CREATE INDEX IF NOT EXISTS customer_sessions_expiry ON customer_sessions(expires);`);
 }
 user(id){const r=this.db.prepare('SELECT id,email,name,address,created FROM customers WHERE id=?').get(id);return r?{...r,address:r.address?JSON.parse(r.address):null}:null;}
 session(req){
  const token=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(this.cookieName+'='))?.slice(this.cookieName.length+1);
  if(!/^[a-f0-9]{64}$/.test(token||''))return null;
  const row=this.db.prepare('SELECT * FROM customer_sessions WHERE token=? AND expires>?').get(digest(token),Date.now());
  return row?{...row,user:this.user(row.user_id)}:null;
 }
 require(req,write=false){const session=this.session(req);if(!session?.user)throw new ApiError('Bitte zuerst anmelden.',401,'login_required');if(write&&!equal(req.headers['x-csrf-token'],session.csrf))throw new ApiError('Sitzung bitte neu laden.',403,'csrf');return session;}
 checkWrite(req){if(this.session(req))this.require(req,true);}
 cookie(res,token,seconds){res.setHeader('Set-Cookie',`${this.cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax${this.secure?'; Secure':''}; Max-Age=${seconds}`);}
 start(req,res,userId,remember){
  const old=this.session(req);if(old)this.db.prepare('DELETE FROM customer_sessions WHERE token=?').run(old.token);
  this.db.prepare('DELETE FROM customer_sessions WHERE expires<=?').run(Date.now());
  const token=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex'),seconds=remember===true?30*86400:86400;
  this.db.prepare('INSERT INTO customer_sessions VALUES(?,?,?,?)').run(digest(token),userId,csrf,Date.now()+seconds*1000);this.cookie(res,token,seconds);
  return {user:this.user(userId),csrf};
 }
 limit(req,email){
  const now=Date.now();for(const [key,value]of this.attempts)if(value.until<=now)this.attempts.delete(key);
  for(const [key,max]of [['email:'+digest(email),10],['ip:'+(req.clientIp||req.socket.remoteAddress),50]]){
   const bucket=this.attempts.get(key)||{count:0,until:now+15*60000};bucket.count++;this.attempts.set(key,bucket);if(bucket.count>max)throw new ApiError('Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.',429,'auth_limited');
  }
 }
 async passwordHash(password,salt=randomBytes(16).toString('hex')){if(this.busy>=4)throw new ApiError('Bitte kurz warten und erneut versuchen.',429);this.busy++;try{return salt+':'+Buffer.from(await scrypt(password,salt,64,{N:16384,r:8,p:1,maxmem:32*1024*1024})).toString('hex');}finally{this.busy--;}}
 async register(req,res,input){
  const email=normalizedEmail(input.email);this.limit(req,email);
  if(!validEmail(email)||typeof input.name!=='string'||!input.name.trim()||input.name.trim().length>100||!validPassword(input.password)||input.consent!==true)throw new ApiError('Bitte Namen, gültige E-Mail-Adresse, ein Passwort mit 12–128 Zeichen und die Bestätigung angeben.',422);
  const password=await this.passwordHash(input.password),recoveryCode=randomBytes(20).toString('hex'),id=randomUUID();
  try{this.db.prepare('INSERT INTO customers VALUES(?,?,?,?,?,?,?)').run(id,email,input.name.trim(),password,digest(recoveryCode),null,Date.now());}catch(e){if(e.code?.startsWith('ERR_SQLITE'))throw new ApiError('Dieses Konto kann nicht erstellt werden. Falls du schon ein Konto hast, melde dich bitte an.',409);throw e;}
  return {...this.start(req,res,id,input.remember),recoveryCode};
 }
 async login(req,res,input){
  const email=normalizedEmail(input.email);this.limit(req,email);
  if(!validEmail(email)||typeof input.password!=='string'||input.password.length>128)throw new ApiError('E-Mail oder Passwort ist nicht korrekt.',401);
  const user=this.db.prepare('SELECT id,password FROM customers WHERE email=?').get(email),salt=user?.password.split(':')[0]||dummySalt;
  const candidate=await this.passwordHash(input.password,salt);
  if(!user||!equal(candidate,user.password))throw new ApiError('E-Mail oder Passwort ist nicht korrekt.',401);
  return this.start(req,res,user.id,input.remember);
 }
 async recover(req,res,input){
  const email=normalizedEmail(input.email);this.limit(req,email);
  if(!validEmail(email)||!validPassword(input.password)||typeof input.recoveryCode!=='string'||input.recoveryCode.length>100)throw new ApiError('Bitte E-Mail, Wiederherstellungscode und ein neues Passwort mit mindestens 12 Zeichen angeben.',422);
  const user=this.db.prepare('SELECT id,recovery FROM customers WHERE email=?').get(email);
  if(!user||!equal(digest(input.recoveryCode.trim()),user.recovery))throw new ApiError('E-Mail oder Wiederherstellungscode ist nicht korrekt.',401);
  const recoveryCode=randomBytes(20).toString('hex'),password=await this.passwordHash(input.password);
  const updated=this.db.prepare('UPDATE customers SET password=?,recovery=? WHERE id=? AND recovery=?').run(password,digest(recoveryCode),user.id,user.recovery);
  if(!updated.changes)throw new ApiError('Der Wiederherstellungscode wurde bereits verwendet.',401);
  this.db.prepare('DELETE FROM customer_sessions WHERE user_id=?').run(user.id);
  return {...this.start(req,res,user.id,false),recoveryCode};
 }
 logout(req,res){const s=this.require(req,true);this.db.prepare('DELETE FROM customer_sessions WHERE token=?').run(s.token);this.cookie(res,'',0);return {ok:true};}
 async changePassword(req,input){
  const s=this.require(req,true);if(!validPassword(input.password)||typeof input.currentPassword!=='string'||input.currentPassword.length>128)throw new ApiError('Bitte aktuelles und neues Passwort mit mindestens 12 Zeichen angeben.',422);
  this.limit(req,s.user.email);const row=this.db.prepare('SELECT password FROM customers WHERE id=?').get(s.user.id);
  if(!equal(await this.passwordHash(input.currentPassword,row.password.split(':')[0]),row.password))throw new ApiError('Das aktuelle Passwort ist nicht korrekt.',401);
  this.db.prepare('UPDATE customers SET password=? WHERE id=?').run(await this.passwordHash(input.password),s.user.id);
  this.db.prepare('DELETE FROM customer_sessions WHERE user_id=? AND token<>?').run(s.user.id,s.token);return {ok:true};
 }
 saveAddress(userId,input){const a=address(input);if(!['AT','DE'].includes(a.countryCode))throw new ApiError('Bitte Österreich oder Deutschland wählen.',422);this.db.prepare('UPDATE customers SET address=? WHERE id=?').run(JSON.stringify(a),userId);return a;}
 profile(req,input){const s=this.require(req,true);if(typeof input.name!=='string'||!input.name.trim()||input.name.length>100)throw new ApiError('Bitte einen Namen eingeben.',422);if(input.address)this.saveAddress(s.user.id,input.address);if(input.clearAddress===true)this.db.prepare('UPDATE customers SET address=NULL WHERE id=?').run(s.user.id);this.db.prepare('UPDATE customers SET name=? WHERE id=?').run(input.name.trim(),s.user.id);return {user:this.user(s.user.id)};}
 saveArtwork(userId,id){this.db.prepare('INSERT OR IGNORE INTO customer_artworks VALUES(?,?,?)').run(userId,id,Date.now());this.db.prepare('UPDATE portraits SET expires=MAX(expires,?) WHERE id=?').run(Date.now()+365*86400000,id);}
 ownsArtwork(userId,id){return !!this.db.prepare('SELECT 1 FROM customer_artworks WHERE user_id=? AND artwork_id=?').get(userId,id);}
 artworks(userId){return this.db.prepare('SELECT a.artwork_id AS id,a.created FROM customer_artworks a JOIN portraits p ON p.id=a.artwork_id WHERE a.user_id=? AND p.expires>? ORDER BY a.created DESC LIMIT 100').all(userId,Date.now());}
}
