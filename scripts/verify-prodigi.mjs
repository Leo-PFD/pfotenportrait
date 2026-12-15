import {ProdigiClient} from '../lib/prodigi.mjs';
import {Catalogue} from '../lib/catalogue.mjs';
import {writeFile} from 'node:fs/promises';
const client=new ProdigiClient(),catalogue=new Catalogue(client),c=await catalogue.publicCatalogue();
const results=[];
for(const p of c.products)for(const v of p.variants){
 try{const quote=await client.quote({items:[{catalogueVariantId:v.id,quantity:1,attributes:v.attributes}],shippingAddress:{line1:'Unverbindliche Preisabfrage',townOrCity:'Wien',postalOrZipCode:'1010',countryCode:'AT'},currencyCode:'EUR'});results.push({sku:v.id,ok:true,methods:quote.shippingOptions?.map(x=>x.method),currency:quote.total?.currency});}
 catch(e){results.push({sku:v.id,ok:false,error:e.details||e.code});}
}
const report={checkedAt:new Date().toISOString(),mode:client.mode,ordersCreated:0,results};
await writeFile(new URL('../prodigi-verification.json',import.meta.url),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));if(results.some(r=>!r.ok))process.exitCode=1;
