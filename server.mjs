import {Payments} from './lib/payments.mjs';
import {Accounts} from './lib/accounts.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {signAsset} from './lib/security.mjs';
import {createMai} from './lib/mai.mjs';
import http from 'node:http';
import {isIP} from 'node:net';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {dirname,join,extname,resolve} from 'node:path';
import {readFile,stat} from 'node:fs/promises';
import {Suppliers} from './lib/suppliers.mjs';
import {ProdigiClient,ApiError} from './lib/prodigi.mjs';
import {Catalogue} from './lib/catalogue.mjs';
import {printCheck} from './lib/print.mjs';
import {checkoutQuote} from './lib/pricing.mjs';
import {Store} from './lib/store.mjs';
import {FulfilmentService} from './lib/service.mjs';
import {equal,verifyAsset,verifyWebhook,derivedSecret} from './lib/security.mjs';
const root=dirname(fileURLToPath(import.meta.url));
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
async function body(req,limit=100000){const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>limit)throw new ApiError('Die Anfrage ist zu groß.',413);chunks.push(chunk);}return Buffer.concat(chunks);}
function parse(raw){try{return JSON.parse(raw);}catch{throw new ApiError('Ungültiges JSON.');}}
export function createApp({env=process.env,maiFetch,stripe,client=new Suppliers(),store,catalogue=new Catalogue(client)}={}){
  const dataDir=resolve(env.DATA_DIR||join(root,'data'));store ||= new Store(dataDir);
  const secret=env.ADMIN_TOKEN||derivedSecret(client.key,'admin');
  const webhookSecret=env.PRODIGI_WEBHOOK_SECRET||derivedSecret(client.key,'webhooks');const publicUrl=(env.PUBLIC_BASE_URL||'').replace(/\/$/,'');
  const service=new FulfilmentService({client,catalogue,store,dataDir,publicUrl,secret,liveEnabled:env.LIVE_FULFILMENT_ENABLED==='true'});
  const mai=createMai(env,store.db,maiFetch);
  const payments=new Payments({env,store,catalogue,service,secret,stripe});
  const accounts=new Accounts({store,env});
  let storeCleanup=()=>{};
  if(store.db){
    store.db.exec('CREATE TABLE IF NOT EXISTS portraits(id TEXT PRIMARY KEY, expires INTEGER, png BLOB)');
    const cleanup=()=>store.db.prepare('DELETE FROM portraits WHERE expires<=?').run(Date.now());
    cleanup();
    const timer=setInterval(cleanup,3600000);
    timer.unref();
    storeCleanup=()=>clearInterval(timer);
  }
  const previewSecret=secret || randomUUID();
  const rates=new Map();
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    try{
      const url=new URL(req.url,'http://localhost');const path=url.pathname;
      if(path==='/api/health')return json(res,200,{ok:true});
      if(path.startsWith('/api/')){
        const forwarded=String(req.headers['x-forwarded-for']||'').split(',').at(-1).trim();
        const ip=env.TRUST_PROXY==='true'&&isIP(forwarded)?forwarded:req.socket.remoteAddress;req.clientIp=ip;
        const key=ip+'|'+Math.floor(Date.now()/60000);const count=(rates.get(key)||0)+1;rates.set(key,count);if(rates.size>2000)for(const k of rates.keys())if(!k.endsWith('|'+Math.floor(Date.now()/60000)))rates.delete(k);
        if(count>90)throw new ApiError('Zu viele Anfragen. Bitte kurz warten.',429,'rate_limited');
        if(path.startsWith('/api/admin/')){if(!secret||!equal(req.headers.authorization,'Bearer '+secret))throw new ApiError('Nicht autorisiert.',401,'unauthorized');}
        else if(req.method!=='GET'&&req.headers.origin&&req.headers.origin!==publicUrl&&!(env.NODE_ENV!=='production'&&req.headers.origin==='http://'+req.headers.host))throw new ApiError('Anfrage nicht erlaubt.',403);
        if(path==='/api/payments/config'&&req.method==='GET')return json(res,200,{enabled:payments.enabled});
        if(path.startsWith('/api/auth/')&&req.method==='POST'){
          if(!String(req.headers['content-type']||'').startsWith('application/json'))throw new ApiError('JSON erwartet.',415);
          const input=parse(await body(req,10000));
          if(path==='/api/auth/register-after-purchase'){
            accounts.checkWrite(req);
            const order=await payments.paidGuestOrder(input.orderId,input.token),recipient=order.payload.recipient;
            const result=await accounts.register(req,res,{name:recipient.name,email:recipient.email,password:input.password,consent:input.consent,remember:false});
            store.db.exec('BEGIN IMMEDIATE');
            try{payments.claim(result.user.id,order.id,input.token);accounts.saveAddress(result.user.id,recipient.address);accounts.saveArtwork(result.user.id,order.payload.artworkId);store.db.exec('COMMIT');}catch(error){store.db.exec('ROLLBACK');throw error;}
            return json(res,201,{...result,user:accounts.user(result.user.id)});
          }
          if(path==='/api/auth/register')return json(res,201,await accounts.register(req,res,input));
          if(path==='/api/auth/login')return json(res,200,await accounts.login(req,res,input));
          if(path==='/api/auth/recover')return json(res,200,await accounts.recover(req,res,input));
          if(path==='/api/auth/logout')return json(res,200,accounts.logout(req,res));
          if(path==='/api/auth/password')return json(res,200,await accounts.changePassword(req,input));
        }
        if(path==='/api/account'&&req.method==='GET'){const s=accounts.session(req);return json(res,200,s?{user:s.user,csrf:s.csrf}:{user:null});}
        if(path==='/api/account'&&req.method==='PATCH')return json(res,200,accounts.profile(req,parse(await body(req,10000))));
        if(path==='/api/account/orders'&&req.method==='GET')return json(res,200,{orders:payments.customerOrders(accounts.require(req).user.id)});
        if(path==='/api/account/orders/claim'&&req.method==='POST'){const s=accounts.require(req,true),b=parse(await body(req,1000));return json(res,200,payments.claim(s.user.id,b.orderId,b.token));}
        const accountOrder=path.match(/^\/api\/account\/orders\/([a-f0-9-]{36})(\/image)?$/);
        if(accountOrder&&req.method==='GET'){
          const s=accounts.require(req),order=await payments.customerOrder(s.user.id,accountOrder[1]);
          if(!accountOrder[2])return json(res,200,order);
          const row=store.db.prepare('SELECT png FROM portraits WHERE id=? AND expires>?').get(payments.row(order.orderId).payload.artworkId,Date.now());
          if(!row)throw new ApiError('Motiv nicht mehr verfügbar.',404);res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'private, no-store'});return res.end(Buffer.from(row.png));
        }
        if(path==='/api/account/artworks'&&req.method==='GET')return json(res,200,{artworks:accounts.artworks(accounts.require(req).user.id)});
        const accountArt=path.match(/^\/api\/account\/artworks\/([a-f0-9-]{36})(\/restore)?$/);
        if(accountArt&&['GET','DELETE'].includes(req.method)){
          const s=accounts.require(req,req.method==='DELETE'),id=accountArt[1];
          if(!accounts.ownsArtwork(s.user.id,id))throw new ApiError('Motiv nicht gefunden.',404);
          if(req.method==='DELETE'){store.db.prepare('DELETE FROM customer_artworks WHERE user_id=? AND artwork_id=?').run(s.user.id,id);return json(res,200,{ok:true});}
          const row=store.db.prepare('SELECT png FROM portraits WHERE id=? AND expires>?').get(id,Date.now());if(!row)throw new ApiError('Motiv nicht mehr verfügbar.',410);
          if(accountArt[2]){const expires=Math.floor(Date.now()/1000)+86400,digest=createHash('sha256').update(row.png).digest('hex');return json(res,200,{artworkId:id,token:[id,expires,signAsset('mai:'+id+':'+digest,expires,previewSecret)].join('.')});}
          res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'private, no-store'});return res.end(Buffer.from(row.png));
        }
        if(path==='/api/checkout/session'&&req.method==='POST'){
          accounts.checkWrite(req);const input=parse(await body(req)),s=accounts.session(req);
          if(s)input.email=s.user.email;
          const result=await payments.create(input,req.headers['x-portrait-token'],s?.user.id||null);
          if(s){accounts.saveArtwork(s.user.id,input.artworkId);if(input.saveAddress===true)accounts.saveAddress(s.user.id,input.address);}
          return json(res,201,result);
        }
        const paymentMatch=path.match(/^\/api\/checkout\/([a-f0-9-]{36})$/);
        if(paymentMatch&&req.method==='GET')return json(res,200,await payments.status(paymentMatch[1],req.headers['x-checkout-token']));
        if(path==='/api/webhooks/stripe'&&req.method==='POST')return json(res,200,await payments.webhook(await body(req,1000000),req.headers['stripe-signature']));
        if(path==='/api/admin/checkouts'&&req.method==='GET')return json(res,200,payments.list());
        const paidDraft=path.match(/^\/api\/admin\/checkouts\/([a-f0-9-]{36})\/prepare$/);
        if(paidDraft&&req.method==='POST')return json(res,200,await payments.prepare(paidDraft[1]));
        if(path==='/api/portrait' && req.method==='GET') return json(res,200,{enabled:mai.enabled});
        if(path==='/api/portrait' && req.method==='POST'){
          if(req.headers['x-portrait-preview']!=='1') throw new ApiError('Anfrage nicht erlaubt.',403);
          const controller=new AbortController();
          res.once('close',()=>controller.abort());
          const png=await mai.edit(req.headers['content-type'],()=>body(req,15*1024*1024),controller.signal);
          const id=randomUUID();
          const expires=Math.floor(Date.now()/1000)+86400;
          const digest=createHash('sha256').update(png).digest('hex');
          const proof=signAsset('mai:'+id+':'+digest,expires,previewSecret);
          res.setHeader('X-Portrait-Token',[id,expires,proof].join('.'));
          res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'private, no-store'});
          return res.end(png);
        }
        if(path==='/api/portrait/print' && req.method==='POST'){
          const [id,expires,proof]=(req.headers['x-portrait-token']||'').split('.');
          if(!/^[a-f0-9-]{36}$/.test(id))throw new ApiError('Vorschau fehlt.',403);
          const png=await body(req,32*1024*1024);
          const digest=createHash('sha256').update(png).digest('hex');
          if(!verifyAsset('mai:'+id+':'+digest,expires,proof,previewSecret))
            throw new ApiError('Vorschau ungültig oder abgelaufen. Bitte erneut erstellen.',403);
          accounts.checkWrite(req);const saved=await service.savePortrait(id,png),session=accounts.session(req);if(session)accounts.saveArtwork(session.user.id,id);
          return json(res,200,saved);
        }
        if(path==='/api/catalogue'&&req.method==='GET')return json(res,200,await catalogue.publicCatalogue());
        if(path==='/api/checkout/quote'&&req.method==='POST'){
          const input=parse(await body(req));
          if(!['AT','DE'].includes(input.shippingAddress?.countryCode))throw new ApiError('Versand in dieses Land bitte anfragen.',422);
          const q=await service.quote({...input,shippingMethod:'standard'});
          return json(res,200,checkoutQuote(input.variantId,input.quantity||1,q,input.shippingAddress.countryCode));
        }
        if(path==='/api/print-check'&&req.method==='POST'){
          const b=parse(await body(req));const {variant,product}=await catalogue.selection(b.variantId);return json(res,200,printCheck(b,variant,product.id));
        }
        if(path==='/api/webhooks/prodigi'&&req.method==='POST'){
          const raw=await body(req,1000000);if(!verifyWebhook(raw,req.headers['x-prodigi-signature'],webhookSecret))throw new ApiError('Ungültige Signatur.',401);
          const event=parse(raw);if(typeof event.id!=='string'||event.id.length>200||typeof event.type!=='string')throw new ApiError('Ungültiges Ereignis.');
          const fresh=store.event(event.id,event);return json(res,200,{received:true,duplicate:!fresh});
        }
        if(path==='/api/admin/connection'&&req.method==='GET'){await catalogue.load({force:true});return json(res,200,{connected:true,mode:client.mode,liveFulfilmentEnabled:service.liveEnabled});}
        if(path==='/api/admin/catalogue/refresh'&&req.method==='POST'){await catalogue.load({force:true});return json(res,200,await catalogue.publicCatalogue());}
        if(path==='/api/admin/artworks'&&req.method==='POST')return json(res,201,await service.upload(await body(req,20*1024*1024)));
        if(path==='/api/admin/print-check'&&req.method==='POST')return json(res,200,await service.check(parse(await body(req))));
        if(path==='/api/admin/quotes'&&req.method==='POST')return json(res,200,await service.quote(parse(await body(req))));
        if(path==='/api/admin/orders'&&req.method==='POST')return json(res,201,await service.draft(parse(await body(req))));
        const match=path.match(/^\/api\/admin\/orders\/([a-zA-Z0-9_-]{8,100})(?:\/(submit|cancel))?$/);
        if(match){if(req.method==='GET'&&!match[2])return json(res,200,await service.status(match[1]));if(req.method==='POST'&&match[2]==='submit')return json(res,200,await service.submit(match[1],parse(await body(req))));if(req.method==='POST'&&match[2]==='cancel')return json(res,200,await service.cancel(match[1]));}
        throw new ApiError('Endpunkt nicht gefunden.',404);
      }
      if(path.startsWith('/print-assets/')&&req.method==='GET'){
        const m=path.match(/^\/print-assets\/([a-f0-9-]{36})\.(jpg|png)$/);if(!m||!secret||!verifyAsset(m[1],url.searchParams.get('expires'),url.searchParams.get('signature'),secret))throw new ApiError('Bildlink ungültig oder abgelaufen.',403);
        const file=await readFile(join(dataDir,'prepared',m[1]+'.'+m[2]));res.writeHead(200,{'Content-Type':m[2]==='png'?'image/png':'image/jpeg','Cache-Control':'private, max-age=3600'});return res.end(file);
      }
      if(!['GET','HEAD'].includes(req.method))throw new ApiError('Methode nicht erlaubt.',405);
      // Explicit allowlist prevents .env, source, SQLite files and original photos from being served.
      let file;if(path==='/')file=join(root,'index.html');else if(['/style.css','/app.js','/commerce.js'].includes(path))file=join(root,path.slice(1));else if(/^\/assets\/[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp|svg)$/.test(path))file=join(root,path.slice(1));else throw new ApiError('Nicht gefunden.',404);
      const data=await readFile(file);const type={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'}[extname(file)];res.writeHead(200,{'Content-Type':type,'Cache-Control':path.startsWith('/assets/')?'public, max-age=86400':'no-cache'});res.end(req.method==='HEAD'?undefined:data);
    }catch(error){const status=error.code==='ENOENT'?404:(error.status||500);json(res,status,{error:error.code==='ENOENT'?'not_found':error.code||'internal_error',message:status===500?'Die Anfrage konnte nicht verarbeitet werden.':error.message,...(error.details?{details:error.details}:{})});}
  });
  server.once("close",storeCleanup);
  server.requestTimeout=30000;server.headersTimeout=10000;
  return {server,store,catalogue,service,payments,accounts};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const app=createApp();app.server.listen(Number(process.env.PORT)||8080,'0.0.0.0',()=>console.log('Pfotenportrait bereit.'));
  app.catalogue.load().catch(()=>console.warn('Lieferantenkatalog noch nicht erreichbar.'));
  const close=()=>app.server.close(()=>{app.store.close();process.exit(0);});process.on('SIGTERM',close);process.on('SIGINT',close);
}
