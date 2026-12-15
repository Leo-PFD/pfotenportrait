import {readFile} from 'node:fs/promises';
const config=JSON.parse(await readFile(new URL('../pricing.config.json',import.meta.url)));
export function retailPrice(sku){
 const grossCents=config.prices[sku];
 if(!Number.isSafeInteger(grossCents)||grossCents<=0)throw new Error('Verkaufspreis fehlt: '+sku);
 return {grossCents,currency:config.currency,vatRate:config.vatRate,shipping:{...config.shipping,countries:[...config.shipping.countries]},version:config.version};
}

export function checkoutQuote(sku,quantity,supplierQuote,countryCode){
 if(!Number.isInteger(quantity)||quantity<1||quantity>10)throw new Error('Ungültige Menge.');
 const price=retailPrice(sku);
 if(!price.shipping.countries.includes(countryCode))throw new Error('Für dieses Lieferland ist noch kein Versandpreis hinterlegt.');
 const option=supplierQuote.shippingOptions?.find(x=>x.method===price.shipping.method);
 if(!option||option.cost?.currency!==price.currency)throw new Error('Standardversand derzeit nicht verfügbar.');
 const netShipping=Number(option.cost.amount);
 if(!Number.isFinite(netShipping)||netShipping<0)throw new Error('Ungültiger Versandpreis.');
 const shippingGrossCents=Math.round(netShipping*100*(1+price.vatRate));
 const merchandiseGrossCents=price.grossCents*quantity;
 const totalGrossCents=merchandiseGrossCents+shippingGrossCents;
 const taxCents=totalGrossCents-Math.round(totalGrossCents/(1+price.vatRate));
 return {currency:price.currency,variantId:sku,quantity,unitGrossCents:price.grossCents,merchandiseGrossCents,shippingGrossCents,totalGrossCents,taxCents,vatRate:price.vatRate,shippingMethod:option.method,countryCode,estimated:true};
}
