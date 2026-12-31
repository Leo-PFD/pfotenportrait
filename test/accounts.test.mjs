import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import sharp from 'sharp';
import Stripe from 'stripe';
import {createApp} from '../server.mjs';
import {signAsset} from '../lib/security.mjs';

async function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'portrait-accounts-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const env={DATA_DIR:dir,ADMIN_TOKEN:'test-only-admin',PUBLIC_BASE_URL:'https://shop.example',STRIPE_ENABLED:'true',STRIPE_SECRET_KEY:'sk_test_fake',STRIPE_WEBHOOK_SECRET:'whsec_fake'};
 const sdk=new Stripe('sk_test_fake'),sessions=new Map();let seq=0;
 const stripe={webhooks:sdk.webhooks,checkout:{sessions:{create:async p=>{const s={id:'cs_test_'+(++seq),url:'https://checkout.stripe.com/c/pay/cs_test_'+seq,currency:'eur',amount_total:5390,livemode:false,metadata:p.metadata,client_reference_id:p.client_reference_id,status:'open',payment_status:'unpaid'};sessions.set(s.id,s);return s;},retrieve:async id=>sessions.get(id)}}};
 const catalogue={selection:async()=>({variant:{id:'GLOBAL-CAN-12X16',physicalLabel:'30 × 40 cm',printArea:{name:'default'}},product:{label:'Leinwand'}})};
 const client={quote:async()=>({shippingOptions:[{method:'standard',cost:{amount:'5',currency:'EUR'}}]})};
 const app=createApp({env,stripe,catalogue,client});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>{app.server.close();app.store.close();});const base='http://127.0.0.1:'+app.server.address().port;
 const request=async(path,{method='GET',data,cookie,csrf,headers={}}={})=>fetch(base+path,{method,headers:{...(data?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{}),...headers},...(data?{body:JSON.stringify(data)}:{})});
 async function register(email='anna@example.com'){const response=await request('/api/auth/register',{method:'POST',data:{name:'Anna Test',email,password:'a good test password',consent:true,remember:true}});assert.equal(response.status,201);const data=await response.json();return {...data,cookie:response.headers.get('set-cookie').split(';')[0],fullCookie:response.headers.get('set-cookie')};}
 return {...app,env,sessions,request,register};
}

test('accounts persist securely, isolate customers, require CSRF and recover with a one-use code',async t=>{
 const {store,accounts,request,register}=await fixture(t);const anna=await register();
 assert.match(anna.fullCookie,/HttpOnly/);assert.match(anna.fullCookie,/SameSite=Lax/);assert.match(anna.fullCookie,/Max-Age=2592000/);
 const stored=store.db.prepare('SELECT * FROM customers WHERE id=?').get(anna.user.id);assert.notEqual(stored.password,'a good test password');assert.notEqual(stored.recovery,anna.recoveryCode);
 assert.equal((await request('/api/account/orders')).status,401);
 assert.equal((await (await request('/api/account',{cookie:anna.cookie})).json()).user.email,'anna@example.com');
 const patch={method:'PATCH',cookie:anna.cookie,data:{name:'Anna Neu',address:{line1:'Teststraße 1',townOrCity:'Wien',postalOrZipCode:'1010',countryCode:'AT'}}};
 assert.equal((await request('/api/account',patch)).status,403);
 assert.equal((await request('/api/account',{...patch,csrf:anna.csrf})).status,200);
 const saved=await (await request('/api/account',{cookie:anna.cookie})).json();assert.equal(saved.user.address.postalOrZipCode,'1010');
 assert.equal((await request('/api/auth/login',{method:'POST',data:{email:'anna@example.com',password:'wrong'}})).status,401);
 const login=await request('/api/auth/login',{method:'POST',data:{email:'ANNA@EXAMPLE.COM',password:'a good test password'}});assert.equal(login.status,200);const secondCookie=login.headers.get('set-cookie').split(';')[0];
 const reset={email:'anna@example.com',password:'new good test password',recoveryCode:anna.recoveryCode};
 const recovered=await request('/api/auth/recover',{method:'POST',data:reset});assert.equal(recovered.status,200);const recoveredData=await recovered.json();assert.notEqual(recoveredData.recoveryCode,anna.recoveryCode);
 assert.equal((await (await request('/api/account',{cookie:anna.cookie})).json()).user,null);assert.equal((await (await request('/api/account',{cookie:secondCookie})).json()).user,null);
 assert.equal((await request('/api/auth/recover',{method:'POST',data:reset})).status,401);
 assert.equal((await request('/api/auth/login',{method:'POST',data:{email:'anna@example.com',password:'a good test password'}})).status,401);
 const newCookie=recovered.headers.get('set-cookie').split(';')[0];
 assert.equal((await request('/api/auth/logout',{method:'POST',cookie:newCookie,csrf:recoveredData.csrf,data:{}})).status,200);
 assert.equal(accounts.session({headers:{cookie:newCookie}}),null);
});

test('checkout ownership, saved art and guest claims cannot be obtained by matching an email address',async t=>{
 const {store,payments,request,register,env,sessions}=await fixture(t),anna=await register(),bob=await register('bob@example.com');
 const png=await sharp({create:{width:80,height:120,channels:3,background:'red'}}).png().toBuffer(),art=randomUUID(),expires=Math.floor(Date.now()/1000)+3600;
 const proof=[art,expires,signAsset('mai:'+art+':'+createHash('sha256').update(png).digest('hex'),expires,env.ADMIN_TOKEN)].join('.');
 const persist=await request('/api/portrait/print',{method:'POST',cookie:anna.cookie,csrf:anna.csrf,headers:{'X-Portrait-Token':proof}});
 assert.equal(persist.status,403); // Empty content does not match the proof.
 store.saveArtwork(art,{width:80,height:120,source:'mai'});store.db.prepare('INSERT INTO portraits VALUES(?,?,?)').run(art,Date.now()+3600000,png);
 const order={id:randomUUID(),artworkId:art,variantId:'GLOBAL-CAN-12X16',name:'Anna Test',email:'forged@example.com',saveAddress:true,address:{line1:'Teststraße 1',townOrCity:'Wien',postalOrZipCode:'1010',countryCode:'AT'}};
 const create=(input,cookie,csrf)=>request('/api/checkout/session',{method:'POST',cookie,csrf,data:input,headers:{'X-Portrait-Token':proof}});
 assert.equal((await create(order,anna.cookie)).status,403);
 const response=await create(order,anna.cookie,anna.csrf);assert.equal(response.status,201);const checkout=await response.json();assert.equal(payments.row(order.id).payload.recipient.email,anna.user.email);
 assert.equal((await (await request('/api/account/orders',{cookie:bob.cookie})).json()).orders.length,0);
 assert.equal((await request('/api/account/orders/'+order.id,{cookie:bob.cookie})).status,404);
 assert.equal((await request('/api/account/orders/'+order.id+'/image',{cookie:bob.cookie})).status,404);
 assert.equal((await request('/api/account/artworks/'+art,{cookie:bob.cookie})).status,404);
 assert.equal((await request('/api/account/artworks/'+art,{cookie:anna.cookie})).status,200);
 const restored=await (await request('/api/account/artworks/'+art+'/restore',{cookie:anna.cookie})).json();assert.equal(restored.artworkId,art);assert.ok(restored.token);
 assert.equal((await create(order,bob.cookie,bob.csrf)).status,409);
 assert.equal((await request('/api/account/orders/claim',{method:'POST',cookie:bob.cookie,csrf:bob.csrf,data:{orderId:order.id,token:checkout.token}})).status,404);
 const guest={...order,id:randomUUID(),email:anna.user.email};const guestResult=await (await create(guest)).json();
 assert.equal((await (await request('/api/account/orders',{cookie:anna.cookie})).json()).orders.length,1);
 assert.equal((await request('/api/account/orders/claim',{method:'POST',cookie:anna.cookie,csrf:anna.csrf,data:{orderId:guest.id,token:'forged'}})).status,404);
 assert.equal((await request('/api/account/orders/claim',{method:'POST',cookie:anna.cookie,csrf:anna.csrf,data:{orderId:guest.id,token:guestResult.token}})).status,200);
 assert.equal((await (await request('/api/account/orders',{cookie:anna.cookie})).json()).orders.length,2);
 const row=payments.row(order.id),session=sessions.get(row.session_id);session.status='complete';session.payment_status='paid';
 const detail=await (await request('/api/account/orders/'+order.id,{cookie:anna.cookie})).json();assert.equal(detail.paid,true);assert.equal(detail.quote.totalGrossCents,5390);
});

test('guests pay without creating an account; optional signup copies only verified paid-order data',async t=>{
 const {store,payments,request,env,sessions}=await fixture(t);
 const png=await sharp({create:{width:80,height:120,channels:3,background:'blue'}}).png().toBuffer(),art=randomUUID(),expires=Math.floor(Date.now()/1000)+3600;
 const proof=[art,expires,signAsset('mai:'+art+':'+createHash('sha256').update(png).digest('hex'),expires,env.ADMIN_TOKEN)].join('.');
 store.saveArtwork(art,{width:80,height:120,source:'mai'});store.db.prepare('INSERT INTO portraits VALUES(?,?,?)').run(art,Date.now()+3600000,png);
 const order={id:randomUUID(),artworkId:art,variantId:'GLOBAL-CAN-12X16',name:'Gast Käufer',email:'guest@example.com',address:{line1:'Gastgasse 7',townOrCity:'Graz',postalOrZipCode:'8010',countryCode:'AT'}};
 const response=await request('/api/checkout/session',{method:'POST',data:order,headers:{'X-Portrait-Token':proof}});
 assert.equal(response.status,201);const checkout=await response.json();
 assert.equal(store.db.prepare('SELECT count(*) AS n FROM customers').get().n,0);assert.equal(payments.row(order.id).user_id,null);
 const signup={orderId:order.id,token:checkout.token,password:'guest optional password',consent:true,name:'Forged name',email:'forged@example.com',address:{line1:'Forged'}};
 const register=data=>request('/api/auth/register-after-purchase',{method:'POST',data});
 assert.equal((await register({...signup,token:'forged'})).status,403);
 assert.equal((await register(signup)).status,409);
 assert.equal(store.db.prepare('SELECT count(*) AS n FROM customers').get().n,0);
 const session=sessions.get(payments.row(order.id).session_id);session.status='complete';session.payment_status='paid';
 const created=await register(signup);assert.equal(created.status,201);const account=await created.json();
 assert.equal(account.user.name,order.name);assert.equal(account.user.email,order.email);assert.equal(account.user.address.line1,order.address.line1);
 assert.equal(payments.row(order.id).user_id,account.user.id);assert.ok(account.recoveryCode);
 const cookie=created.headers.get('set-cookie').split(';')[0];
 const orders=await (await request('/api/account/orders',{cookie})).json();assert.equal(orders.orders.length,1);assert.equal(orders.orders[0].paid,true);assert.equal(orders.orders[0].accountSaved,true);
 const artworks=await (await request('/api/account/artworks',{cookie})).json();assert.equal(artworks.artworks[0].id,art);
 assert.equal((await register(signup)).status,409);assert.equal(store.db.prepare('SELECT count(*) AS n FROM customers').get().n,1);
});
