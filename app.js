'use strict';
const uploadDialog = document.querySelector('#upload-dialog');
const infoDialog = document.querySelector('#info-dialog');
const input = document.querySelector('#dog-photo');
let product = 'Leinwand';
let size = '40 × 30 cm';
let photoUrl;
let artworkDescription = 'lockiger Hund mit Zahnbürste und Klopapierrolle im Badezimmer';
const defaultArtwork = 'assets/badezimmer-hund.jpg';
let artworkRequest = 0;
const finishes = {
  Leinwand: { finish: 'canvas', caption: 'Dein Motiv auf Leinwand' },
  Gerahmt: { finish: 'framed', caption: 'Dein Motiv im schwarzen Rahmen' },
  Poster: { finish: 'poster', caption: 'Dein Motiv als Fine-Art-Poster' }
};
function updateProductPreview() {
  const variant = finishes[product];
  document.querySelector('.artwork-mockup').dataset.finish = variant.finish;
  document.querySelector('.product-scene').dataset.previewProduct = product;
  document.querySelector('#product-artwork').alt = `${product}: ${artworkDescription}`;
  document.querySelector('#finish-caption').textContent = variant.caption;
}

// Reuse the room for any uploaded photo or future AI-generated artwork URL.
// This compositor never calls an image-generation service.
async function setArtwork(url, description = 'Dein persönliches Hundemotiv') {
  const request = ++artworkRequest;
  const resolved = new URL(url, document.baseURI);
  if (!['https:', 'http:', 'blob:'].includes(resolved.protocol)) throw new Error('Ungültige Bildadresse.');
  const image = new Image();
  image.src = resolved.href;
  await image.decode();
  if (request !== artworkRequest) return;
  document.querySelector('#product-artwork').src = resolved.href;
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
  try {
    await setArtwork(photoUrl);
    uploadDialog.close();
    document.querySelector('.product-scene').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
  } catch {
    document.querySelector('#upload-error').textContent = 'Das Foto konnte nicht in der Raumvorschau geöffnet werden.';
  }
});

function updateSelection() {
  document.querySelector('#selection-note').textContent = `Deine Auswahl: ${product} · ${size}`;
  document.querySelector('#chosen-options').textContent = `${product} · ${size}`;
  updateProductPreview();
}
for (const [selector, key] of [['.product', 'product'], ['.size', 'size']]) {
  document.querySelectorAll(selector).forEach(button => button.addEventListener('click', () => {
    document.querySelectorAll(selector).forEach(other => {
      other.classList.toggle('selected', other === button);
      other.setAttribute('aria-pressed', String(other === button));
    });
    if (key === 'product') product = button.dataset.product;
    else size = button.dataset.size;
    updateSelection();
  }));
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
document.querySelector('#cart-button').addEventListener('click', () => showInfo('Dein Warenkorb ist noch leer.', 'Der Shop wird gerade vorbereitet. Du kannst dein Foto bereits auswählen und Produkte entdecken. Bestellungen und Zahlungen sind noch nicht freigeschaltet.'));
function selectPhoto(file) {
  const error = document.querySelector('#upload-error');
  error.textContent = '';
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { error.textContent = 'Bitte wähle ein Foto im JPG-, PNG- oder WebP-Format.'; input.value = ''; return; }
  if (file.size > 15 * 1024 * 1024) { error.textContent = 'Dein Foto ist zu groß. Bitte wähle eine Datei mit maximal 15 MB.'; input.value = ''; return; }
  const candidate = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    if (photoUrl && document.querySelector('#product-artwork').src !== photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = candidate;
    document.querySelector('#preview-image').src = candidate;
    document.querySelector('#photo-name').textContent = file.name;
    document.querySelector('#photo-preview').hidden = false;
    document.querySelector('#drop-zone').hidden = true;
    document.querySelector('#drop-zone').style.display = 'none';
    updateSelection();
  };
  image.onerror = () => { URL.revokeObjectURL(candidate); error.textContent = 'Dieses Foto konnte nicht geöffnet werden. Bitte wähle eine andere Datei.'; input.value = ''; };
  image.src = candidate;
}
input.addEventListener('change', () => selectPhoto(input.files[0]));
document.querySelector('#change-photo').addEventListener('click', () => input.click());
const dropZone = document.querySelector('#drop-zone');
['dragenter','dragover'].forEach(event => dropZone.addEventListener(event, e => {e.preventDefault();dropZone.classList.add('dragging');}));
['dragleave','drop'].forEach(event => dropZone.addEventListener(event, e => {e.preventDefault();dropZone.classList.remove('dragging');}));
dropZone.addEventListener('drop', e => selectPhoto(e.dataTransfer.files[0]));
updateSelection();
