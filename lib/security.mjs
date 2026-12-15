import {createHmac,timingSafeEqual} from 'node:crypto';
export function equal(a,b){const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length>0&&x.length===y.length&&timingSafeEqual(x,y);}
export function signAsset(id,expires,secret){return createHmac('sha256',secret).update(`${id}.${expires}`).digest('hex');}
export function verifyAsset(id,expires,signature,secret,now=Date.now()){return /^\d+$/.test(String(expires))&&Number(expires)*1000>now&&equal(signature,signAsset(id,expires,secret));}
export function verifyWebhook(body,header,secret,now=Date.now()){
  if(!secret)return false;const parts=Object.fromEntries(String(header||'').split(',').map(p=>p.trim().split('=')));
  if(!/^\d+$/.test(parts.t||'')||Math.abs(now/1000-Number(parts.t))>300)return false;
  const expected=createHmac('sha256',secret).update(parts.t+'.').update(body).digest('hex');return equal(expected,parts.v1);
}

export function derivedSecret(key,purpose){return key?createHmac('sha256',key).update('pfotenportrait/'+purpose+'/v1').digest('hex'):'';}
