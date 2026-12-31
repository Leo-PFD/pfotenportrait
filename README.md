# Pfotenportrait

Responsive Landingpage für personalisierte Hunde-Kunstwerke.

## Hosting
Node-Backend mit Prodigi Print API v5. Docker-Port: 8080. Persistentes Volume: /app/data. Einrichtung und API: INTEGRATION.md.

## Funktionen
Produkt- und Größenwahl, lokale Fotovorschau (JPG/PNG/WebP bis 15 MB), FAQ und responsive Darstellung. Die große Produktvorschau setzt jedes Motiv in dieselbe feste Wohnzimmer-Vorlage ein. Leinwand, schwarzer Rahmen mit Passepartout und Poster werden im Browser komponiert. Ein hochgeladenes Foto lässt sich mit „Foto im Wohnzimmer ansehen“ direkt einsetzen. Hierfür gibt es keine KI-Anfrage und keine Serverübertragung.

## Status
Vorabversion. Prodigi-Katalog, Druckprüfung, Kostenangebote, Bestellentwürfe, Status/Tracking und signierte Rückmeldungen sind implementiert. Die optionale KI-Vorschau ist vorbereitet. Stripe-Checkout ist noch nicht angeschlossen. Die Produktionsfreigabe ist bis zur geprüften Zahlungsanbindung gesperrt. Die normale Fotovorschau bleibt lokal im Browser. Druckdateien können über die geschützte interne Schnittstelle hochgeladen werden. Es werden keine öffentlichen Bestellungen angenommen und keine Zahlungen ausgelöst. API-Schlüssel gehören ausschließlich in serverseitige Umgebungsvariablen.

## Bildassets
Das aktuelle Motiv wurde mit dem eingebauten Bildgenerator aus dem Nutzerfoto aufbereitet. Bearbeitungsauftrag: Hund, Pose, Zahnbürste und Klopapierrolle erhalten; Rahmen, Passepartout und Glasreflexionen entfernen; Perspektive begradigen, neutrales weiches Licht, natürliche Fellstruktur und zurückhaltende Farben. Portraitformat 2:3. Datei: assets/badezimmer-hund.jpg. Produktdetails: Leinwandstruktur, schwarzer Rahmen, gerollte Posterecke.


## Wiederverwendbare Raumvorschau
`assets/wohnzimmer-vorlage.jpg` wurde einmalig als fotorealistische Wohnzimmeraufnahme erzeugt. Diese Datei bleibt für alle Motive unverändert. Die Wand enthält selbst kein Kunstwerk. Bild, Rahmen, Passepartout, Papier und Schatten sind separate Ebenen. Es werden bei einem Motiv- oder Produktwechsel keine neuen Szenen generiert.

Die Integration für ein fertiges Motiv lautet:

```js
await window.PfotenportraitPreview.setArtwork(artworkUrl, 'Beschreibung des Motivs');
```

Das Bild wird zunächst dekodiert und erst danach in die bestehende Szene eingesetzt. Schnell nacheinander eintreffende Motive überschreiben ein neueres Ergebnis nicht. JPG, PNG und WebP werden im Upload geprüft. Blob-URLs ermöglichen die Vorschau ohne Upload zum Server. Die optionale KI-Vorschau übergibt das Ergebnis ebenfalls an `setArtwork`.

Platzierung und Produktmaterialien stehen in `style.css` unter „Permanent room template“. Die feste 3:4-Szene wird an Desktop und Smartphone proportional beschnitten; Wand, Sofa und Kunstwerk bleiben im selben Koordinatensystem.

Einmaliger Hintergrund-Prompt: Fotorealistisches europäisches Wohnzimmer mit leerer warmweißer Wand im oberen Teil, Leinensofa mit cremefarbenen und olivgrünen Kissen im unteren Teil, Pflanze links, weichem Tageslicht, ohne Kunstwerk oder Rahmen an der Wand. Die Mitte bleibt frei für die programmatische Produktdarstellung.

## Microsoft Foundry – optionale KI-Vorschau

In Microsoft Foundry **MAI-Image-2.7** (Preview) bereitstellen. In Coolify für die App folgende Laufzeitvariablen setzen, den Schlüssel als Secret hinterlegen und neu deployen.

```dotenv
MAI_ENABLED=true
MAI_ENDPOINT=https://RESSOURCENNAME.services.ai.azure.com
MAI_DEPLOYMENT=NAME-DES-DEPLOYMENTS
MAI_API_KEY=
MAI_DAILY_LIMIT=20
PUBLIC_BASE_URL=https://SHOP-HOSTNAME
```

PUBLIC_BASE_URL muss der aktuellen Shop-Origin entsprechen. Beim Domainwechsel anpassen. Zum Abschalten MAI_ENABLED=false setzen und neu deployen. Ohne vollständige Konfiguration bleibt nur die lokale Vorschau sichtbar. GET /api/portrait gibt lediglich den Aktivierungsstatus zurück, prüft keine Azure-Zugangsdaten.

Der zusätzliche Button sendet das ausgewählte Einzelbild an POST /api/portrait. Der Server prüft Format und Größe, korrigiert die Ausrichtung, entfernt Metadaten und sendet ein JPEG mit maximal 1536 Pixeln Kantenlänge an /mai/v1/images/edits. Das PNG bleibt zunächst lokal. „Motiv für den Druck vormerken“ überträgt exakt das angezeigte PNG mit einer 24 Stunden gültigen Signatur an POST /api/portrait/print. Die zurückgegebene artworkId ist für den bestehenden geschützten Bestellentwurf mit variantId und Empfänger verwendbar. Das Vormerken allein bestellt nichts. Die temporären Bilddaten in SQLite laufen nach 24 Stunden ab, Bereinigung stündlich und beim Start. Für stabile Signaturen ADMIN_TOKEN setzen. Proxy für den Rückupload bis 32 MiB konfigurieren.

MAI-Druckpfad: Das unveränderte PNG wird bei Entwurfserstellung als separate Druckdatei abgelegt und über die bestehende signierte URL (45 Tage gültig) bereitgestellt. Kein Resampling, kein weißer Leinwandrand im Bild, keine erneute Generierung. Geringe PPI bleiben eine Warnung. Der Lieferant kann je nach Format beschneiden, umschlagen oder die Datei ablehnen. Vor Freigabe den tatsächlichen Ausschnitt beim Anbieter prüfen. Admin-Uploads ohne MAI behalten den bisherigen JPEG-Pfad. Azure-Verarbeitung und Datenschutzhinweise vor Freischaltung prüfen.

Standardmäßig 20 Azure-Versuche pro UTC-Tag für den gesamten Shop inklusive fehlgeschlagener Aufrufe. Zähler in der bestehenden SQLite-Datenbank, /app/data persistent einbinden. Ein aktiver Auftrag pro Prozess. Vor öffentlichem Start zusätzlich Besucherraten am Proxy begrenzen und Azure-Budgetalarme konfigurieren. Proxy für über 90 Sekunden Antwortzeit auslegen.

Test mit node --test test/mai.test.mjs ohne echte Azure-Kosten. Danach mit eigenem Testfoto den neuen Button, Motivtreue und Bildausschnitt in allen Druckgrößen kontrollieren.
[Microsoft-Dokumentation](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-mai-image)

Anbieterentscheidung: Direkte Microsoft-Foundry-Anbindung für **MAI-Image-2.7**, ohne Flash oder automatischen Modellwechsel. Die Datei `mai.env.example` enthält ausschließlich leere Konfigurationsvorlagen. Das Deployment muss diesem Modell zugeordnet sein; der Deploymentname ist kein universeller Modell-Identifier. Modell-Zugriff und Billing müssen im Azure-Konto verfügbar sein. Ohne Key, Ressourcen-Endpoint und Deployment bleibt die Generierung deaktiviert.

Das vom Anbieter gelieferte PNG wird auf Decodierbarkeit geprüft und anschließend byteidentisch für Vorschau und Druck übernommen; auch beim ersten Empfang findet keine PNG-Neukodierung statt. Ein echter MAI-End-to-End-Test steht bis zur Hinterlegung der Zugangsdaten aus.


## Stripe Checkout

Stripe Checkout ist serverseitig angebunden. Laufzeitvariablen in Coolify:

```
STRIPE_ENABLED=false
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
```

Das geöffnete Konto ist DuoDev (`acct_1UI5oAGDpJPPs2l0`). Ein separater, eingeschränkter Schlüssel für Pfotenportrait soll Checkout Sessions erstellen und lesen können. Der Webhook ist `PUBLIC_BASE_URL/api/webhooks/stripe`; Ereignisse: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`. API-Key und Webhook-Signaturgeheimnis ausschließlich als Laufzeit-Secrets hinterlegen. Erst nach gültiger Konfiguration `STRIPE_ENABLED=true` setzen. Es wird kein veröffentlichbarer Schlüssel im Frontend benötigt.

Nach Erstellung und Vormerkung eines signierten MAI-Motivs erscheint „Zur Kasse“. Name, E-Mail und Lieferadresse werden an den eigenen Server übermittelt. Der Server ermittelt Produktpreis aus der Preisliste und den Standardversand aus dem Lieferantenangebot; beide enthalten die vereinbarten 20 % Umsatzsteuer. Stripe zeigt die Gesamtsumme vor der Zahlung an. Es gibt keine clientseitige Preisübernahme und keine gespeicherten Kartendaten im Shop.

Eine Zahlung wird ausschließlich nach Signaturprüfung und/oder serverseitigem Abruf der Checkout Session bestätigt. Bestellreferenz, Stripe Session, Gesamtbetrag, Währung und Test-/Live-Modus müssen übereinstimmen. Webhook-Wiederholungen sind unschädlich. Die Bestellung wird dauerhaft in SQLite gespeichert; das Druckmotiv wird beim Checkout für 30 Tage aufbewahrt. Neue Checkout-Versuche mit geändertem Inhalt erhalten eine neue Referenz.

**Produktion bleibt separat:** `GET /api/admin/checkouts` listet Zahlungen. `POST /api/admin/checkouts/:id/prepare` erstellt für eine als bezahlt gespeicherte Bestellung einen Lieferantenentwurf. Die bestehende geschützte Produktionsfreigabe bleibt erforderlich; ein Zahlungseingang löst keine kostenpflichtige Produktion aus. Der automatische Versandablauf und Bestell-E-Mails sind noch nicht Teil dieser Zahlungsintegration. Vor Shopstart echte Testzahlungen, fehlgeschlagene Zahlungen, Webhook-Zustellung und operative Bearbeitung bezahlter Bestellungen prüfen.

## Kundenkonten und Checkout

Kunden können als Gast bestellen oder ein Konto mit Name, E-Mail und Passwort anlegen. Konten, Adressen, Sitzungen, gespeicherte Motive und die Zuordnung zu Bestellungen liegen in der persistenten SQLite-Datenbank unter `DATA_DIR`. Die Docker-Anwendung benötigt weiterhin das bestehende Volume für `/app/data`; Datenbank und WAL-Dateien regelmäßig zusammen sichern.

Passwörter werden mit Node `scrypt` und zufälligem Salt gespeichert. Sitzungen verwenden zufällige, serverseitig nur gehasht gespeicherte Tokens und in Produktion `__Host-`/Secure/HttpOnly/SameSite=Lax-Cookies. Schreibende Kontoanfragen benötigen zusätzlich einen CSRF-Token. Anmeldung und Wiederherstellung sind begrenzt. Hinter Coolifys einzelnem vertrauenswürdigem Proxy setzt das Dockerfile `TRUST_PROXY=true`; bei direkter Bereitstellung ohne diesen Proxy auf `false` setzen.

Bei Registrierung erscheint einmalig ein persönlicher Wiederherstellungscode. Passwort-Zurücksetzen funktioniert derzeit über diesen Code, **nicht per E-Mail**. Der Code wird nur gehasht gespeichert, nach Nutzung ersetzt und alle bisherigen Sitzungen werden ungültig. E-Mail-Verifizierung und automatischer E-Mail-Versand sind nicht eingerichtet. Unbestätigte E-Mail-Adressen gewähren keinen Zugriff auf frühere Bestellungen: Gastbestellungen können nur mit dem ursprünglichen geheimen Bestelltoken zugeordnet werden.

Die Kontoansicht bietet Bestellungen mit serverseitig geprüftem Zahlungsstatus, gespeicherte Motive (bis zu einem Jahr), Lieferadresse, Namensänderung, Passwortänderung und Abmeldung. Kartendaten werden nur durch Stripe verarbeitet. Der Checkout zeigt vor der Weiterleitung die Lieferadresse, den tatsächlichen Lieferantenversand und die Gesamtsumme inklusive 20 % Umsatzsteuer. Ein bestätigtes Motiv wird lokal im Browser für die Rückkehr von Stripe zwischengespeichert, aber kein Originalfoto und keine Lieferadresse. Bei Abmeldung wird dieser Entwurf entfernt.

Die MAI-Anbindung bleibt ohne Zugangsdaten deaktiviert. Ohne bestätigtes serverseitig signiertes KI-Motiv wird keine Checkout-Session angelegt. Lokale UI-Prüfungen mit simulierten Anbietern sind kein Live-Zahlungs- oder Produktionstest. Bezahlte Bestellungen werden gespeichert; automatische Lieferanten-Produktionsfreigabe bleibt unverändert deaktiviert.

### Gast zuerst

Beim Einstieg in den Checkout steht „Als Gast fortfahren“ als erste und größte Aktion oben. „Anmelden“ und „Registrieren“ stehen gleich darunter. Angemeldete Kunden überspringen diese Auswahl. Der Gastcheckout enthält ausschließlich Kontakt, Lieferadresse, Versand und Zahlung; optionale Kontofelder oder Passwörter werden dort nicht abgefragt. Der Adresszusatz ist eingeklappt. Stripe fragt Rechnungsadressen nur ab, wenn sie für die Zahlung benötigt werden (`billing_address_collection: auto`).

Erst nach serverseitiger Bestätigung einer bezahlten Gastbestellung erscheint die freiwillige Frage, ob ein Konto mit den Bestelldaten erstellt werden soll. Mit einem neu gewählten Passwort übernimmt `/api/auth/register-after-purchase` Namen, E-Mail, Lieferadresse, Motiv und Bestellung aus dem verifizierten serverseitigen Datensatz. Clientseitig mitgesendete Namen, E-Mail-Adressen oder Adressen werden ignoriert. Ohne gültigen geheimen Bestelltoken oder vor bestätigter Zahlung entsteht auf diesem Weg kein Konto. „Nein, danke“ blendet das Angebot aus. Existiert schon ein Konto, kann der Käufer sich anmelden und die Bestellung mit dem Bestelltoken zuordnen.
