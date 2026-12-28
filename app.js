'use strict';
const uploadDialog = document.querySelector('#upload-dialog');
const infoDialog = document.querySelector('#info-dialog');
const input = document.querySelector('#dog-photo');
let product = 'Leinwand';
let size = 'Größen werden geladen …';
let catalogueData;
let selectedVariant;
let selectedSizeIndex = 1;
let sourceDimensions = {width:1024,height:1536};
let qualityRequest = 0;
let photoUrl;
let artworkDescription = 'lockiger Hund mit Zahnbürste und Klopapierrolle im Badezimmer';
const defaultArtwork = 'assets/badezimmer-hund.jpg';
let artworkRequest = 0;
let printSource;
const printChoice = document.querySelector('#print-choice');
const savePrint = document.querySelector('#save-print');
const reference = document.querySelector('#print-reference');
savePrint.addEventListener('click', async () => {
  const source = printSource;
  if (!source || savePrint.disabled) return;
  savePrint.disabled = true;
  reference.textContent = 'Motiv wird gespeichert …';
  try {
    const response = await fetch('/api/portrait/print', {
      method:'POST', headers:{'X-Portrait-Token':source.token}, body:source.blob
    });
    const data = await response.json();
    if (source !== printSource) return;
    if (!response.ok || !data.artworkId) throw Error();
    reference.textContent = '24 Stunden vorgemerkt. Motiv-ID: ' + data.artworkId;
    printChoice.dataset.artworkId = data.artworkId;
    document.querySelector('#checkout-open').hidden = !stripeEnabled;
  } catch {
    if (source !== printSource) return;
    reference.textContent = 'Speichern fehlgeschlagen. Bitte erneut versuchen oder die Vorschau neu erstellen.';
    savePrint.disabled = false;
  }
});
const finishes = {
  Leinwand: { finish: 'canvas', caption: 'Dein Motiv auf Leinwand' },
  Gerahmt: { finish: 'framed', caption: 'Dein Motiv im schwarzen Rahmen' },
  Poster: { finish: 'poster', caption: 'Dein Motiv als Fine-Art-Poster' }
};
const rooms = [
 {id:'living',label:'Wohnzimmer',file:'wohnzimmer-vorlage.jpg',sceneWidthCm:190,x:53,y:37},
 {id:'bathroom',label:'Badezimmer',file:'raum-badezimmer.jpg',sceneWidthCm:200,x:50,y:35},
 {id:'kitchen',label:'Küche',file:'raum-kueche.jpg',sceneWidthCm:188,x:50,y:35},
 {id:'office',label:'Büro',file:'raum-buero.jpg',sceneWidthCm:188,x:50,y:35},
 {id:'nursery',label:'Kinderzimmer',file:'raum-kinderzimmer.jpg',sceneWidthCm:165,x:50,y:35}
];
let roomIndex=0,roomRequest=0;
function updateScale(){
 const room=rooms[roomIndex],mockup=document.querySelector('.artwork-mockup');
 const widthCm=(selectedVariant?.widthMm||406.4)/10;
 // Zoom the complete room, preserving the artwork-to-furniture scale.
 const zoom=1+Math.max(0,Math.min(1,(60.96-widthCm)/30.96))*.14;
 const template=document.querySelector('.room-template');
 template.style.setProperty('--room-zoom',zoom.toFixed(4));
 template.style.transformOrigin=`${room.x}% ${room.y}%`;
 mockup.style.width=`${widthCm/room.sceneWidthCm*100}%`;
 mockup.style.left=room.x+'%';mockup.style.top=room.y+'%';
 mockup.style.aspectRatio=`${selectedVariant?.widthMm||304.8}/${selectedVariant?.heightMm||406.4}`;
}
async function selectRoom(index){
 const request=++roomRequest,next=(index+rooms.length)%rooms.length,room=rooms[next];
 const scene=document.querySelector('.product-scene');scene.setAttribute('aria-busy','true');
 try{const img=new Image();img.src='assets/'+room.file;await img.decode();if(request!==roomRequest)return;
 roomIndex=next;const background=document.querySelector('.room-background');background.src=img.src;background.alt=room.label+' mit freier Wand als Raumvorschau';
 document.querySelectorAll('[data-room]').forEach((button,i)=>{button.setAttribute('aria-pressed',String(i===roomIndex));button.classList.toggle('selected',i===roomIndex);});
 document.querySelector('#room-status').textContent='';updateScale();
 }catch{if(request===roomRequest)document.querySelector('#room-status').textContent='Raum konnte nicht geladen werden. Bitte erneut versuchen.';}
 finally{if(request===roomRequest)scene.removeAttribute('aria-busy');}
}
document.querySelector('#room-prev').addEventListener('click',()=>selectRoom(roomIndex-1));
document.querySelector('#room-next').addEventListener('click',()=>selectRoom(roomIndex+1));
document.querySelectorAll('[data-room]').forEach((button,i)=>button.addEventListener('click',()=>selectRoom(i)));
function updateProductPreview() {
  const variant = finishes[product];
  document.querySelector('.artwork-mockup').dataset.finish = variant.finish;
  document.querySelector('.product-scene').dataset.previewProduct = product;
  document.querySelector('#product-artwork').alt = `${product}: ${artworkDescription}`;
  updateScale();
}

// Reuse the room for any uploaded photo or future AI-generated artwork URL.
// This compositor never calls an image-generation service.
async function setArtwork(url, description = 'Dein persönliches Hundemotiv', signal, source) {
  const request = ++artworkRequest;
  const resolved = new URL(url, document.baseURI);
  if (!['https:', 'http:', 'blob:'].includes(resolved.protocol)) throw new Error('Ungültige Bildadresse.');
  const image = new Image();
  image.src = resolved.href;
  await image.decode();
  if (request !== artworkRequest || signal?.aborted) return;
  printSource = source;
  printChoice.hidden = !source;
  delete printChoice.dataset.artworkId;
  document.querySelector('#checkout-open').hidden = true;
  reference.textContent = '';
  savePrint.disabled = false;
  document.querySelector('#product-artwork').src = resolved.href;
  sourceDimensions = {width:image.naturalWidth,height:image.naturalHeight};
  updateQuality();
  artworkDescription = description;
  document.querySelector('#reset-artwork').hidden = resolved.href === new URL(defaultArtwork, document.baseURI).href;
  updateProductPreview();
}
window.PfotenportraitPreview = Object.freeze({ setArtwork });
document.querySelector('#reset-artwork').addEventListener('click', () => {
  setArtwork(defaultArtwork, 'lockiger Hund mit Zahnbürste und Klopapierrolle im Badezimmer').catch(() => {});
});
document.querySelector('#use-photo').addEventListener('click', async () => {
  if (!photoUrl) return;
  cancelEdit();
  try {
    await setArtwork(photoUrl);
    uploadDialog.close();
    document.querySelector('.product-scene').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
  } catch {
    document.querySelector('#upload-error').textContent = 'Das Foto konnte nicht in der Raumvorschau geöffnet werden.';
  }
});

function updateSelection() {
  document.querySelector('#chosen-options').textContent = `${product} · ${size}${selectedVariant ? ' · ' + money(selectedVariant.retailPrice) : ''}`;
  updateProductPreview();
}
document.querySelectorAll('.product').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.product').forEach(other => {
    other.classList.toggle('selected', other === button);
    other.setAttribute('aria-pressed', String(other === button));
  });
  product = button.dataset.product;
  renderSizes();
  updateSelection();
}));
document.querySelector('.sizes').addEventListener('click', event => {
  const button = event.target.closest('[data-variant]');
  if (!button) return;
  selectedSizeIndex = Number(button.dataset.index);
  renderSizes();
  updateSelection();
});
function currentProduct() { return catalogueData?.products.find(p => p.label === product); }
function money(price) { return new Intl.NumberFormat('de-AT', {style:'currency',currency:price.currency}).format(price.grossCents / 100); }
function cm(mm) { return new Intl.NumberFormat('de-AT', {maximumFractionDigits:2}).format(mm / 10); }
function renderSizes() {
  const container = document.querySelector('.sizes');
  const p = currentProduct();
  container.replaceChildren();
  if (!p) { selectedVariant = null; renderPrice(); return; }
  selectedVariant = p.variants[Math.min(selectedSizeIndex, p.variants.length - 1)];
  for (const [index, v] of p.variants.entries()) {
    const button = document.createElement('button');
    button.className = 'size' + (v.id === selectedVariant.id ? ' selected' : '');
    button.dataset.variant = v.id; button.dataset.index = index;
    button.setAttribute('aria-pressed', String(v.id === selectedVariant.id));
    const dimensions = document.createElement('span'); dimensions.textContent = v.physicalLabel;
    const price = document.createElement('span'); price.className = 'size-price'; price.textContent = money(v.retailPrice);
    button.append(dimensions, price);
    container.append(button);
  }
  size = selectedVariant.physicalLabel;
  renderPrice();
  document.querySelector('#product-description').textContent = p.description;
  const a = selectedVariant.printArea;
  const mockup = document.querySelector('.artwork-mockup');
  mockup.style.aspectRatio = `${selectedVariant.widthMm} / ${selectedVariant.heightMm}`;
  updateQuality();
}
function renderPrice() {
  const price = selectedVariant?.retailPrice;
  document.querySelector('#selection-price').textContent = price ? money(price) : '';
  document.querySelector('#price-details').textContent = price ? `Inkl. ${Math.round(price.vatRate * 100)} % MwSt. · zzgl. Versand im Bestellvorgang.` : '';
}
async function updateQuality() {
  const id = ++qualityRequest;
  const status = document.querySelector('#print-quality');
  if (!selectedVariant) return;
  try {
    const response = await fetch('/api/print-check', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({variantId:selectedVariant.id,...sourceDimensions})});
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (id !== qualityRequest) return;
    status.dataset.quality = result.quality;
    if (printSource && !result.readyForPrint) {
      status.textContent = 'Geringe Auflösung (' + result.effectiveDpi + ' PPI). Der Druck kann unscharf wirken. Wir verwenden das Original ohne Hochskalierung.';
      return;
    }
    status.textContent = `${result.message} Empfohlen: ${result.recommendedPixels.width.toLocaleString('de-AT')} × ${result.recommendedPixels.height.toLocaleString('de-AT')} Pixel.`;
  } catch {
    if (id === qualityRequest) status.textContent = 'Die Auflösung konnte gerade nicht geprüft werden.';
  }
}
async function loadCatalogue() {
  const note = document.querySelector('.sizes');
  note.textContent = 'Verfügbare Druckformate werden geladen …';
  try {
    const response = await fetch('/api/catalogue');
    if (!response.ok) throw new Error();
    catalogueData = await response.json();
    renderSizes(); updateSelection();
  } catch {
    size = 'Derzeit keine Größen verfügbar';
    note.textContent = 'Die verfügbaren Größen konnten nicht geladen werden. Bitte lade die Seite erneut.';
    updateSelection();
  }
}
function openUpload() { updateSelection(); uploadDialog.showModal(); }
document.querySelector('#upload-open').addEventListener('click', openUpload);
document.querySelector('#info-upload').addEventListener('click', () => { infoDialog.close(); openUpload(); });
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.querySelector('.close-dialog').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', e => {
    const rect = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)) dialog.close();
  });
});
function showInfo(title, text) {
  document.querySelector('#info-title').textContent = title;
  document.querySelector('#info-copy').textContent = text;
  infoDialog.showModal();
}
document.querySelector('#account').addEventListener('click', () => showInfo('Dein persönliches Pfotenportrait', 'Für die Fotoauswahl brauchst du kein Kundenkonto. Wähle dein Lieblingsfoto aus und entdecke die verfügbaren Produkte.'));
document.querySelector('#cart-button').addEventListener('click', () => {if(stripeEnabled && printChoice.dataset.artworkId) openCheckout();else showInfo('Dein Pfotenportrait', 'Erstelle zuerst dein KI-Motiv und bestätige es für den Druck. Danach kannst du deine Bestellung bezahlen.');});
const maiButton = document.querySelector('#mai-create');
const maiStatus = document.querySelector('#mai-status');
const maiOptions = document.querySelector('#mai-options');
let selectedPhoto, pendingEdit, selection = 0, generatedUrl, maiEnabled = false;
fetch('/api/portrait').then(r => r.ok ? r.json() : null).then(config => {
  maiEnabled = config?.enabled === true;
  maiOptions.hidden = !(maiEnabled && selectedPhoto);
}).catch(() => { /* Local previews remain available offline. */ });

function cancelEdit() {
  pendingEdit?.abort();
  pendingEdit = null;
  maiButton.disabled = false;
  maiStatus.textContent = '';
}
uploadDialog.addEventListener('close', cancelEdit);
maiButton.addEventListener('click', async () => {
  if (!selectedPhoto || pendingEdit) return;
  const controller = pendingEdit = new AbortController();
  const error = document.querySelector('#upload-error');
  error.textContent = '';
  maiButton.disabled = true;
  maiStatus.textContent = 'Dein Porträt wird erstellt …';
  let url;
  try {
    const response = await fetch('/api/portrait', {
      method:'POST', headers:{'X-Portrait-Preview':'1'}, body:selectedPhoto, signal:controller.signal
    });
    if (!response.ok) {
      const problem = await response.json();
      if (!controller.signal.aborted) error.textContent = problem.message || 'Vorschau nicht verfügbar.';
      return;
    }
    const blob = await response.blob();
    if (controller.signal.aborted) return;
    url = URL.createObjectURL(blob);
    await setArtwork(url, 'Dein KI-Badezimmerporträt', controller.signal, {blob,token:response.headers.get('X-Portrait-Token')});
    if (controller.signal.aborted) return;
    if (generatedUrl) URL.revokeObjectURL(generatedUrl);
    generatedUrl = url;
    url = undefined;
    uploadDialog.close();
    document.querySelector('.product-scene').scrollIntoView({block:'center'});
  } catch {
    if (!controller.signal.aborted) error.textContent = 'KI-Vorschau nicht verfügbar. Bitte später erneut versuchen.';
  } finally {
    if (url) URL.revokeObjectURL(url);
    if (pendingEdit === controller) cancelEdit();
  }
});

function selectPhoto(file) {
  const error = document.querySelector('#upload-error');
  error.textContent = '';
  if (!file) return;
  const version = ++selection;
  cancelEdit();
  selectedPhoto = null;
  maiOptions.hidden = true;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { error.textContent = 'Bitte wähle ein Foto im JPG-, PNG- oder WebP-Format.'; input.value = ''; return; }
  if (file.size > 15 * 1024 * 1024) { error.textContent = 'Dein Foto ist zu groß. Bitte wähle eine Datei mit maximal 15 MB.'; input.value = ''; return; }
  const candidate = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    if (version !== selection) return URL.revokeObjectURL(candidate);
    selectedPhoto = file;
    maiOptions.hidden = !maiEnabled;
    if (photoUrl && document.querySelector('#product-artwork').src !== photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = candidate;
    document.querySelector('#preview-image').src = candidate;
    document.querySelector('#photo-name').textContent = file.name;

    document.querySelector('#photo-preview').hidden = false;
    document.querySelector('#drop-zone').hidden = true;
    document.querySelector('#drop-zone').style.display = 'none';
    updateSelection();
  };
  image.onerror = () => { URL.revokeObjectURL(candidate); if (version !== selection) return; error.textContent = 'Dieses Foto konnte nicht geöffnet werden. Bitte wähle eine andere Datei.'; input.value = ''; };
  image.src = candidate;
}
input.addEventListener('change', () => selectPhoto(input.files[0]));
document.querySelector('#change-photo').addEventListener('click', () => input.click());
const dropZone = document.querySelector('#drop-zone');
['dragenter','dragover'].forEach(event => dropZone.addEventListener(event, e => {e.preventDefault();dropZone.classList.add('dragging');}));
['dragleave','drop'].forEach(event => dropZone.addEventListener(event, e => {e.preventDefault();dropZone.classList.remove('dragging');}));
dropZone.addEventListener('drop', e => selectPhoto(e.dataTransfer.files[0]));
updateSelection();

loadCatalogue();

let stripeEnabled=false;
const checkoutDialog=document.querySelector('#checkout-dialog');
fetch('/api/payments/config').then(r=>r.json()).then(c=>{stripeEnabled=c.enabled===true;document.querySelector('#checkout-open').hidden=!(stripeEnabled&&printChoice.dataset.artworkId);}).catch(()=>{});
function openCheckout(){
 if(!stripeEnabled||!printChoice.dataset.artworkId||!printSource?.token)return;
 document.querySelector('#checkout-summary').textContent=product+' · '+size+' · '+money(selectedVariant.retailPrice);
 document.querySelector('#checkout-error').textContent='';checkoutDialog.showModal();
}
document.querySelector('#checkout-open').addEventListener('click',openCheckout);
let checkoutAttempt;
document.querySelector('#checkout-form').addEventListener('submit',async e=>{
 e.preventDefault();const button=document.querySelector('#checkout-pay'),error=document.querySelector('#checkout-error');
 if(button.disabled||!printSource?.token)return;
 button.disabled=true;error.textContent='';
 const fields=Object.fromEntries(new FormData(e.target));
 const order={artworkId:printChoice.dataset.artworkId,variantId:selectedVariant.id,name:fields.name,email:fields.email,address:{line1:fields.line1,line2:fields.line2,townOrCity:fields.townOrCity,postalOrZipCode:fields.postalOrZipCode,countryCode:fields.countryCode}};
 const fingerprint=JSON.stringify(order);
 if(checkoutAttempt?.fingerprint!==fingerprint)checkoutAttempt={id:crypto.randomUUID(),fingerprint};
 try{
  const response=await fetch('/api/checkout/session',{method:'POST',headers:{'Content-Type':'application/json','X-Portrait-Token':printSource.token},body:JSON.stringify({...order,id:checkoutAttempt.id})});
  const data=await response.json();if(!response.ok)throw Error(data.message||'Die Zahlung konnte nicht vorbereitet werden.');
  const target=new URL(data.url);if(target.origin!=='https://checkout.stripe.com')throw Error('Ungültige Zahlungsadresse.');
  sessionStorage.setItem('checkout-'+data.orderId,data.token);
  location.assign(target.href);
 }catch(problem){error.textContent=problem.message;button.disabled=false;}
});
async function paymentReturn(){
 const query=new URLSearchParams(location.search),id=query.get('order');
 if(!['success','cancelled'].includes(query.get('payment'))||!id)return;
 const token=sessionStorage.getItem('checkout-'+id);
 if(query.get('payment')==='cancelled'){showInfo('Zahlung abgebrochen','Es wurde keine Bestellung als bezahlt bestätigt. Du kannst deinen Einkauf erneut beginnen.');return;}
 if(!token){showInfo('Zahlung prüfen','Bitte prüfe deine Zahlungsbestätigung. Bei Rückfragen gib deine Bestellreferenz '+id+' an.');return;}
 try{const response=await fetch('/api/checkout/'+encodeURIComponent(id),{headers:{'X-Checkout-Token':token}});const data=await response.json();if(!response.ok)throw Error();
 showInfo(data.paid?'Vielen Dank für deine Bestellung!':'Zahlung wird geprüft',data.paid?'Deine Zahlung wurde bestätigt und deine Bestellung gespeichert. Bestellreferenz: '+id:'Die Zahlungsbestätigung steht noch aus. Bitte lade die Seite später erneut.');
 }catch{showInfo('Zahlungsstatus derzeit nicht verfügbar','Bitte versuche es später erneut. Bestellreferenz: '+id);}
}
paymentReturn();
