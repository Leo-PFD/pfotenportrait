# Prodigi-Anbindung

Prodigi Print API v5, serverseitig, Stand 15.12.2026.

## Betrieb

Node 24+, `npm ci`, anschließend `node --env-file=.env server.mjs`. Docker: interner Port 8080. Persistentes Volume für `/app/data` erforderlich. Darin liegen die SQLite-Auftragszuordnung und Druckdateien. Ein Serverprozess / eine Instanz. Kein öffentlicher Zugriff auf Datenbank, Originalfotos, Quellcode oder Umgebungsdateien.

Umgebungsvariablen:

| Variable | Verwendung |
| --- | --- |
| PRODIGI_API_KEY | Prodigi-Schlüssel, nur serverseitig; v5 mit passendem live_/sandbox_-Präfix |
| PRODIGI_MODE | live oder sandbox; Schlüssel und Modus müssen übereinstimmen |
| ADMIN_TOKEN | Optionaler separater Bearer-Token; ohne Angabe wird ein Token per HMAC-SHA256 aus dem Lieferantenschlüssel und einem anwendungsspezifischen Kontext abgeleitet |
| PRODIGI_WEBHOOK_SECRET | Optionaler separater Signaturschlüssel; ohne Angabe wird er mit eigenem HMAC-Kontext aus dem Lieferantenschlüssel abgeleitet |
| PUBLIC_BASE_URL | Öffentliche HTTPS-Shopadresse für signierte Druckdatei-Links |
| DATA_DIR | Persistentes Datenverzeichnis, im Container /app/data |
| LIVE_FULFILMENT_ENABLED | Standard false. Erst nach geprüfter Zahlungsanbindung aktivieren |

Die Schlüssel gehören nicht ins Repository und nicht in Frontend-Dateien. Konfigurationsdateien enthalten nur SKU-Zuordnungen und öffentlich beschreibbare Produktdaten. `catalogue.snapshot.json` dokumentiert die geprüften Katalogdaten; im Betrieb werden die Varianten über die API gelesen und für 15 Minuten zwischengespeichert. Bei Fehlern gibt es keine erfundenen Ersatzmaße.

## Schnittstelle

Alle `/api/admin/*`-Endpunkte brauchen `Authorization: Bearer <ADMIN_TOKEN>`. Einkaufspreise und Lieferanten-Auftragsdaten werden ausschließlich dort ausgegeben.

| Methode | Pfad | Inhalt |
| --- | --- | --- |
| GET | /api/health | Serverstatus |
| GET | /api/catalogue | Drei Produkte mit neun geprüften Varianten, echten Maßen und Druckflächen |
| POST | /api/print-check | `{variantId,width,height}`; unverbindliche Prüfung für Browseranzeige |
| GET | /api/admin/connection | Verbindung prüfen und Katalog aktualisieren |
| POST | /api/admin/catalogue/refresh | Katalog neu abrufen |
| POST | /api/admin/artworks | Binäre JPG-/PNG-/WebP-Datei bis 20 MiB; liefert artworkId als id |
| POST | /api/admin/print-check | `{artworkId,variantId}`; Prüfung anhand serverseitig gelesener Bilddaten |
| POST | /api/admin/quotes | `{variantId,quantity,shippingAddress,shippingMethod?}`; unverbindliche Lieferantenkosten in EUR |
| POST | /api/admin/orders | Bestellentwurf mit `clientOrderId`, `variantId`, `artworkId`, `recipient`, `quantity`, optional `shippingMethod` |
| GET | /api/admin/orders/:clientOrderId | Prodigi-Status und Sendungsverfolgung |
| POST | /api/admin/orders/:clientOrderId/submit | Produktionsfreigabe; standardmäßig gesperrt; benötigt eine vom Betreiber verifizierte paymentReference |
| POST | /api/admin/orders/:clientOrderId/cancel | Stornierung, soweit bei Prodigi noch möglich |
| POST | /api/webhooks/prodigi | Signierte v5-Rückmeldungen mit Replay- und Duplikatprüfung |

Adresse: `line1`, optional `line2` und `stateOrCounty`, `townOrCity`, `postalOrZipCode`, `countryCode` (AT/DE/CH). Empfänger: `name`, `address`, optional `email` und `phoneNumber`. Menge 1–10. Auftragsreferenzen: 8–100 Zeichen aus Buchstaben, Ziffern, Unterstrich und Bindestrich.

Beispiel für einen Entwurf (nicht automatisch ausführen):

```json
{
  "clientOrderId": "shop-order-000001",
  "variantId": "GLOBAL-BOXM-12X16",
  "artworkId": "ID_AUS_UPLOAD",
  "quantity": 1,
  "shippingMethod": "standard",
  "recipient": {
    "name": "NAME",
    "address": {
      "line1": "STRASSE",
      "townOrCity": "ORT",
      "postalOrZipCode": "PLZ",
      "countryCode": "AT"
    }
  }
}
```

Entwürfe werden mit `submit:false` erstellt. Die lokale Auftragsreferenz, der Inhalt und die Prodigi-Idempotenzkennung werden gespeichert. Wiederholungen mit verändertem Inhalt werden abgewiesen. Nach einem Verbindungsabbruch kann dieselbe Anfrage mit derselben Referenz wiederholt werden. Die API enthält keinen anonymen Weg, Druckaufträge zu erstellen oder freizugeben.

## Bilder und Beschnitt

Bilder werden anhand der tatsächlichen Datei geprüft, nach EXIF-Ausrichtung normalisiert und nach sRGB/JPEG gewandelt. Es gibt keine künstliche Qualitätsaufwertung durch Hochskalieren: die effektive Quellauflösung entscheidet vor der Dateierstellung. Unter 150 dpi (oder einer niedrigeren offiziellen Empfehlung) wird die Produktion verweigert; bis zur empfohlenen Auflösung erscheint ein Hinweis.

Die Druckdatei erhält die von Prodigi vorgegebene Pixelgröße. Das Motiv wird proportional vergrößert und mittig zugeschnitten, sodass die sichtbare Druckfläche ohne zusätzliche weiße Ränder gefüllt ist. Die Vorschau verwendet denselben mittigen Beschnitt. Die effektive Auflösung wird anhand der stärker vergrößerten Achse berechnet. Bei den ausgewählten Leinwänden liegt das Motiv auf der sichtbaren Vorderseite; die zusätzliche Druckfläche erhält weiße Umschlagkanten. Gerahmte Produkte verwenden die kleinere Motivfläche innerhalb des Passepartouts. Der Bestellparameter bleibt `fitPrintArea`, da die Datei bereits exakt auf die Druckfläche vorbereitet wurde.

Prodigi erhält einen signierten HTTPS-Link zur vorbereiteten Datei, der 45 Tage gilt, sowie einen MD5-Hash. Originale bleiben privat. Druckdateien nicht löschen, bevor die jeweilige Bestellung vollständig versandt wurde. Die Software löscht keine Auftragsdateien automatisch; eine passende Aufbewahrungsregel ist vor größerem Kundenbetrieb festzulegen.

## Rückmeldungen

Subscription: `/api/webhooks/prodigi`, Ereignisse `order.updated`, `order.failed`, `order.completed`, `order.cancelled`, `shipment.dispatched`, `shipment.delivered`, `shipment.exception`. Der in Prodigi hinterlegte Signaturschlüssel muss dem Serverwert entsprechen. HMAC-SHA256 über `<timestamp>.<original body>`, Header `X-Prodigi-Signature`, Zeitfenster fünf Minuten. Ereignis-IDs werden dauerhaft dedupliziert. Der geschützte Statusabruf liest den tatsächlichen Prodigi-Status; Webhook-Daten lösen nie Druckaufträge aus.

## Zahlung und Tests

Stripe ist noch nicht angebunden. Ein Browser-Payment-Flag wird nicht als Zahlungsnachweis akzeptiert. Der geschützte Freigabe-Endpunkt ist ein Betreiber-Endpunkt und darf erst nach extern verifizierter Zahlung verwendet werden. Für einen automatischen Shopflow muss die erfolgreiche Stripe-Zahlung zunächst serverseitig verifiziert und dann intern an den Fulfilment-Service weitergereicht werden. `LIVE_FULFILMENT_ENABLED` bleibt bis dahin false.

`npm test` prüft Bildmaße, weiße Leinwandkanten, Auflösungsgrenzen, Schlüsselmodus, Auftrags-Idempotenz, gesperrte Produktion, private Dateien, geschützte Endpunkte und signierte Rückmeldungen. Lieferanten-Aufträge werden dabei simuliert. `npm run verify:prodigi` prüft neun echte Produktvarianten und unverbindliche Versandangebote für Österreich, ohne eine Bestellung zu erstellen. `prodigi-verification.json` dokumentiert diesen Test. Es wurde kein kostenpflichtiger Druckauftrag ausgelöst.

Offizielle Quelle: https://www.prodigi.com/print-api/docs/ und die dort veröffentlichte OpenAPI-Spezifikation.

Die Ableitung erfolgt ausschließlich auf dem Server. Admin- und Webhook-Token verwenden unterschiedliche Kontexte. Der Lieferantenschlüssel selbst wird nie als Admin-Bearer-Token akzeptiert. Eine Schlüsselrotation erfordert die Aktualisierung der Webhook-Subscription und aller bisherigen Dateisignaturen; vor einer Rotation offene Druckaufträge beachten.

## Verkaufspreise

`pricing.config.json` ist die zentrale serverseitige Verkaufspreisliste in ganzen Eurocent. Die öffentliche Katalogantwort enthält nur Endkundenpreise und Konditionen; Einkaufspreise und Margen werden nicht ausgeliefert. 20 % Umsatzsteuer sind in den Produktpreisen enthalten. Versand ist nicht enthalten. Die Landingpage zeigt pro Größe und Auswahl den zugehörigen Produktpreis, jedoch keinen Versandbetrag.

`POST /api/checkout/quote` mit `variantId`, `quantity` (1–10), `shippingAddress` ermittelt Standardversand für AT/DE über Prodigi. Rückgabe: Produktbetrag, separater Versandbetrag, Gesamtbetrag und enthaltene Umsatzsteuer, jeweils in Cent. Kundenseitige Preise werden ignoriert. Der Versandpreis ist der Netto-Standardversand von Prodigi plus die kalkulierten 20 % Umsatzsteuer, ohne zusätzlichen Aufschlag. Lieferanten-Produktkosten bleiben privat. Das Angebot ist unverbindlich (`estimated:true`) und erstellt weder Auftrag noch Zahlung. Vor dem späteren Stripe-Checkout erneut serverseitig abrufen. Andere Länder auf Anfrage; keine stillschweigende Zusage günstiger AT-Tarife für die Schweiz.

Preise wurden am 15.12.2026 mit unverbindlichen Einzelstückangeboten für Wien/Österreich und Berlin/Deutschland kalkuliert. Die derzeitige Preisbasis verwendet auf Wunsch des Betreibers 20 % Umsatzsteuer; eine eventuell künftig abweichende Besteuerung einzelner Lieferländer ist im Checkout vor Freischaltung separat zu konfigurieren.

## Gelato, 18.12.2026
GELATO_API_KEY ausschließlich als Runtime-Geheimnis. Die drei Rahmenvarianten verwenden bei konfiguriertem Schlüssel Gelato Premium-Mattpapier 200 g/m² im schwarzen Holzrahmen mit Acrylglas ohne Passepartout. gelato.config.json hält die überprüften Produkt-UIDs und Maße. Poster und Leinwand bleiben bei Prodigi. Gelato-Preisangebote werden live über v4 abgefragt; Zuschläge sind im separaten Versandbetrag enthalten, reine Produktkosten bleiben privat. Katalogdetails werden live validiert. Gelato-Entwürfe sind ausdrücklich orderType=draft. Wiederholungen suchen zuerst nach Referenz; persistente Versuchmarker sperren unklare Wiederholungen nach Netzwerkfehlern. Produktionsfreigabe bleibt über LIVE_FULFILMENT_ENABLED=false gesperrt. Gelato-Stornos erfolgen derzeit manuell im Lieferanten-Dashboard; Statusabruf ist angebunden. Stripe und automatische Gelato-Webhooks sind noch nicht angeschlossen. Es wurden nur Preisangebote und Katalogdaten abgerufen, keine Lieferantenbestellungen erstellt. Gelato-Leinwandwechsel ist noch nicht freigegeben, da Druckumschlag und Materialtiefe gesondert abgeglichen werden müssen.
