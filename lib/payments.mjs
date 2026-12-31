import Stripe from 'stripe';
import {createHash,createHmac} from 'node:crypto';
import {ApiError} from './prodigi.mjs';
import {address} from './service.mjs';
import {checkoutQuote} from './pricing.mjs';
import {equal,verifyAsset} from './security.mjs';

export class Payments {
 constructor({env,store,catalogue,service,secret,stripe}) {
  Object.assign(this,{env,store,catalogue,service,secret});
  this.live=/^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY||'');
  this.stripe=stripe||(env.STRIPE_SECRET_KEY?new Stripe(env.STRIPE_SECRET_KEY,{maxNetworkRetries:2,timeout:20000}):null);
  this.enabled=Boolean(env.STRIPE_ENABLED==='true'&&this.stripe&&env.STRIPE_WEBHOOK_SECRET&&secret&&/^https:\/\/[^/]+$/.test(env.PUBLIC_BASE_URL||''));
  store.db.exec(`CREATE TABLE IF NOT EXISTS checkouts(id TEXT PRIMARY KEY,hash TEXT NOT NULL,payload TEXT NOT NULL,session_id TEXT UNIQUE,url TEXT,state TEXT NOT NULL DEFAULT 'pending',payment_id TEXT,created INTEGER NOT NULL);`);
  if(!store.db.prepare('PRAGMA table_info(checkouts)').all().some(c=>c.name==='user_id'))store.db.exec('ALTER TABLE checkouts ADD COLUMN user_id TEXT');
  store.db.exec('CREATE INDEX IF NOT EXISTS checkouts_user ON checkouts(user_id,created)');
  this.pending=new Map();
 }
 requireEnabled(){if(!this.enabled)throw new ApiError('Zahlungen sind noch nicht freigeschaltet.',503,'stripe_disabled');}
 token(id){return createHmac('sha256',this.secret).update('checkout:'+id).digest('hex');}
 row(id){const r=this.store.db.prepare('SELECT * FROM checkouts WHERE id=?').get(id);return r?{...r,payload:JSON.parse(r.payload)}:null;}
 publicResult(r){return {orderId:r.id,url:r.url,token:this.token(r.id)};}
 async create(input,proof,userId=null){
  this.requireEnabled();
  if(!/^[a-f0-9-]{36}$/.test(input.id||''))throw new ApiError('Ungültige Bestellreferenz.');
  const [artId,expires,signature]=String(proof||'').split('.');
  if(artId!==input.artworkId||!this.store.artwork(artId))throw new ApiError('Bitte zuerst dein KI-Motiv bestätigen.',403);
  const art=this.store.db.prepare('SELECT png FROM portraits WHERE id=? AND expires>?').get(artId,Date.now());
  if(!art||!verifyAsset('mai:'+artId+':'+createHash('sha256').update(art.png).digest('hex'),expires,signature,this.secret))throw new ApiError('Motiv ungültig oder abgelaufen. Bitte erneut erstellen.',403);
  const a=address(input.address);
  if(!['AT','DE'].includes(a.countryCode))throw new ApiError('Versand derzeit nur nach Österreich und Deutschland.',422);
  if(typeof input.name!=='string'||!input.name.trim()||input.name.length>100||typeof input.email!=='string'||input.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email))throw new ApiError('Bitte Namen und gültige E-Mail-Adresse eingeben.',422);
  const recipient={name:input.name.trim(),email:input.email.trim(),address:a};
  const payload={artworkId:artId,variantId:input.variantId,recipient,quantity:1};
  const hash=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const old=this.row(input.id);
  if(old&&(old.hash!==hash||old.user_id!==userId))throw new ApiError('Bestellreferenz bereits verwendet.',409);
  if(old?.session_id)return this.publicResult(old);
  if(this.pending.has(input.id))throw new ApiError('Die Zahlung wird bereits vorbereitet. Bitte kurz warten.',409);
  this.pending.set(input.id,true);
  try{
   let record=old;
   if(!record){
    const {variant,product}=await this.catalogue.selection(input.variantId);
    const supplier=await this.service.quote({variantId:input.variantId,quantity:1,shippingAddress:a,shippingMethod:'standard'});
    payload.quote=checkoutQuote(input.variantId,1,supplier,a.countryCode);
    payload.description=product.label+' · '+variant.physicalLabel;
    // Keep the paid order's exact print source beyond the short preview expiry.
    this.store.db.prepare('UPDATE portraits SET expires=MAX(expires,?) WHERE id=?').run(Date.now()+30*86400000,artId);
    this.store.db.prepare('INSERT INTO checkouts(id,hash,payload,created,user_id) VALUES(?,?,?,?,?)').run(input.id,hash,JSON.stringify(payload),Date.now(),userId);
    record=this.row(input.id);
   }
   if(record.created<Date.now()-25*60000)throw new ApiError('Zahlungsvorbereitung abgelaufen. Bitte erneut beginnen.',410);
   const p=record.payload,q=p.quote,base=this.env.PUBLIC_BASE_URL;
   const session=await this.stripe.checkout.sessions.create({
    mode:'payment',payment_method_types:['card'],locale:'de',client_reference_id:input.id,
    metadata:{shop:'pfotenportrait',order_id:input.id},customer_email:p.recipient.email,
    billing_address_collection:'auto',expires_at:Math.floor(record.created/1000)+3600,
    line_items:[{quantity:1,price_data:{currency:'eur',unit_amount:q.unitGrossCents,tax_behavior:'inclusive',product_data:{name:'Pfotenportrait · '+p.description}}}],
    shipping_options:[{shipping_rate_data:{type:'fixed_amount',fixed_amount:{amount:q.shippingGrossCents,currency:'eur'},display_name:'Standardversand',tax_behavior:'inclusive'}}],
    payment_intent_data:{metadata:{shop:'pfotenportrait',order_id:input.id},shipping:{name:p.recipient.name,address:{line1:a.line1,...(a.line2?{line2:a.line2}:{}),city:a.townOrCity,postal_code:a.postalOrZipCode,country:a.countryCode}}},
    custom_text:{submit:{message:'Preise inklusive 20 % MwSt. Versandkosten werden separat ausgewiesen.'}},
    success_url:base+'/?payment=success&order='+input.id,
    cancel_url:base+'/?payment=cancelled&order='+input.id
   },{idempotencyKey:'pfotenportrait-checkout-'+input.id});
   if(!session.id||!session.url?.startsWith('https://checkout.stripe.com/'))throw Error('Invalid Stripe Checkout response');
   this.store.db.prepare('UPDATE checkouts SET session_id=?,url=? WHERE id=?').run(session.id,session.url,input.id);
   return this.publicResult(this.row(input.id));
  }finally{this.pending.delete(input.id);}
 }
 async reconcile(id){
  const r=this.row(id);if(!r?.session_id)return r;
  const s=await this.stripe.checkout.sessions.retrieve(r.session_id);
  if(s.id!==r.session_id||s.metadata?.shop!=='pfotenportrait'||s.metadata?.order_id!==id||s.client_reference_id!==id||s.currency!=='eur'||s.amount_total!==r.payload.quote.totalGrossCents||s.livemode!==this.live)throw new ApiError('Zahlungsdaten stimmen nicht mit der Bestellung überein.',409,'payment_mismatch');
  if(s.payment_status==='paid'&&s.status==='complete'){
   this.store.db.prepare("UPDATE checkouts SET state='paid',payment_id=? WHERE id=?").run(typeof s.payment_intent==='string'?s.payment_intent:s.payment_intent?.id||s.id,id);
  }else if(s.status==='expired')this.store.db.prepare("UPDATE checkouts SET state='expired' WHERE id=? AND state='pending'").run(id);
  return this.row(id);
 }
 async status(id,token){
  this.requireEnabled();if(!equal(token,this.token(id)))throw new ApiError('Nicht autorisiert.',403);
  const row=await this.reconcile(id);if(!row)throw new ApiError('Bestellung nicht gefunden.',404);
  return this.details(row);
 }
 details(row){const p=row.payload;return {orderId:row.id,status:row.state,paid:row.state==='paid',accountSaved:!!row.user_id,created:row.created,description:p.description,variantId:p.variantId,quote:p.quote,recipient:p.recipient};}
 async paidGuestOrder(id,token){
  this.requireEnabled();
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||typeof token!=='string'||!equal(token,this.token(id)))throw new ApiError('Nicht autorisiert.',403);
  const found=this.row(id);if(!found)throw new ApiError('Bestellung nicht gefunden.',404);
  const row=found.state==='paid'?found:await this.reconcile(id);
  if(row.state!=='paid')throw new ApiError('Bitte zuerst die Zahlung abschließen.',409,'payment_required');
  if(row.user_id)throw new ApiError('Diese Bestellung ist bereits in einem Konto gespeichert. Bitte anmelden.',409,'order_already_saved');
  return row;
 }
 customerOrders(userId){return this.store.db.prepare("SELECT id FROM checkouts WHERE user_id=? AND session_id IS NOT NULL ORDER BY created DESC LIMIT 100").all(userId).map(r=>this.details(this.row(r.id)));}
 async customerOrder(userId,id){const r=this.row(id);if(!r||r.user_id!==userId)throw new ApiError('Bestellung nicht gefunden.',404);return this.details(r.state==='pending'?await this.reconcile(id):r);}
 claim(userId,id,token){const row=this.row(id);if(!row||!equal(token,this.token(id))||(row.user_id&&row.user_id!==userId))throw new ApiError('Bestellung nicht gefunden.',404);this.store.db.prepare('UPDATE checkouts SET user_id=? WHERE id=? AND user_id IS NULL').run(userId,id);return {ok:true};}
 async webhook(raw,signature){
  if(!this.stripe||!this.env.STRIPE_WEBHOOK_SECRET)throw new ApiError('Stripe-Webhook nicht konfiguriert.',503);
  let event;try{event=this.stripe.webhooks.constructEvent(raw,signature,this.env.STRIPE_WEBHOOK_SECRET);}catch{throw new ApiError('Ungültige Stripe-Signatur.',400);}
  if(event.livemode!==this.live)throw new ApiError('Falscher Zahlungsmodus.',400);
  if(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.expired','checkout.session.async_payment_failed'].includes(event.type)){
   const s=event.data.object;
   if(s.metadata?.shop==='pfotenportrait'){
    const r=this.row(s.metadata.order_id);
    if(!r||r.session_id!==s.id)throw new ApiError('Bestellung noch nicht zugeordnet. Erneut zustellen.',409);
    await this.reconcile(r.id);
   }
  }
  this.store.event('stripe:'+event.id,{id:event.id,type:event.type});
  return {received:true};
 }
 list(){return this.store.db.prepare('SELECT id,state,session_id,payment_id,created FROM checkouts ORDER BY created DESC LIMIT 100').all();}
 async prepare(id){const r=this.row(id);if(!r||r.state!=='paid')throw new ApiError('Zahlung noch nicht bestätigt.',409);return this.service.draft({clientOrderId:'stripe-'+id,...r.payload,shippingMethod:'standard'});}
}
