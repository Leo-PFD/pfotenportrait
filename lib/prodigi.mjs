export class ApiError extends Error {
  constructor(message, status = 400, code = 'validation_error', details) { super(message); Object.assign(this, { status, code, details }); }
}
export class ProdigiClient {
  constructor({key = process.env.PRODIGI_API_KEY, mode = process.env.PRODIGI_MODE || 'live', fetchImpl = fetch} = {}) {
    this.mode = mode;
    if (!['live','sandbox'].includes(mode)) throw new Error('PRODIGI_MODE muss live oder sandbox sein.');
    if (key && /^(live|sandbox)_/.test(key) && !key.startsWith(mode+'_')) throw new Error('Prodigi-Key und Modus stimmen nicht überein.');
    this.key = key ? (/^(live|sandbox)_/.test(key) ? key : `${mode}_${key}`) : '';
    this.fetch = fetchImpl;
  }
  async request(path, {method = 'GET', body, idempotencyKey} = {}) {
    if (!this.key) throw new ApiError('Die Lieferantenverbindung ist noch nicht eingerichtet.', 503, 'supplier_unconfigured');
    let r;
    try { r = await this.fetch('https://api.prodigi.com/v5'+path, {
      method, headers: {'X-API-Key':this.key, ...(body ? {'Content-Type':'application/json'}:{}), ...(idempotencyKey ? {'Idempotency-Key':idempotencyKey}:{})},
      body:body ? JSON.stringify(body):undefined, signal:AbortSignal.timeout(25000)
    }); } catch { throw new ApiError('Prodigi ist momentan nicht erreichbar.', 503, 'supplier_unavailable'); }
    const j = await r.json().catch(()=>({}));
    if (!r.ok) throw new ApiError('Die Anfrage wurde vom Lieferanten abgelehnt.', r.status===429?429:502, 'supplier_error', {upstreamStatus:r.status,correlationId:r.headers.get('x-correlation-id'),retryAfter:r.headers.get('retry-after'),issues:j.issues,message:j.message});
    return j;
  }
  async variant(sku) { return (await this.request('/catalogue/variants/'+encodeURIComponent(sku))).data; }
  async quote(body) { const result=(await this.request('/quotes/order',{method:'POST',body})).data; if(result?.shippingOptions)result.shippingOptions=result.shippingOptions.map(option=>({...option,method:String(option.method).toLowerCase()})); return result; }
  async createDraft(body, key) { return (await this.request('/orders',{method:'POST',body:{...body,submit:false},idempotencyKey:key})).data; }
  async order(id) { return (await this.request('/orders/'+encodeURIComponent(id))).data; }
  async submit(id) { return (await this.request('/orders/'+encodeURIComponent(id)+':submit',{method:'POST'})).data; }
  async cancel(id) { return (await this.request('/orders/'+encodeURIComponent(id)+':cancel',{method:'POST',body:{}})).data; }
  async shipments(id) { return (await this.request('/orders/'+encodeURIComponent(id)+'/shipments')).data; }
}
