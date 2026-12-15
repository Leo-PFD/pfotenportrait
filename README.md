# Pfotenportrait

Responsive Landingpage für personalisierte Hunde-Kunstwerke.

## Hosting
Node-Backend mit Prodigi Print API v5. Docker-Port: 8080. Persistentes Volume: /app/data. Einrichtung und API: INTEGRATION.md.

## Funktionen
Produkt- und Größenwahl, lokale Fotovorschau (JPG/PNG/WebP bis 15 MB), FAQ und responsive Darstellung. Die große Produktvorschau setzt jedes Motiv in dieselbe feste Wohnzimmer-Vorlage ein. Leinwand, schwarzer Rahmen mit Passepartout und Poster werden im Browser komponiert. Ein hochgeladenes Foto lässt sich mit „Foto im Wohnzimmer ansehen“ direkt einsetzen. Hierfür gibt es keine KI-Anfrage und keine Serverübertragung.

## Status
Vorabversion. Prodigi-Katalog, Druckprüfung, Kostenangebote, Bestellentwürfe, Status/Tracking und signierte Rückmeldungen sind implementiert. KI-Bildgenerierung und Stripe-Checkout sind noch nicht angeschlossen. Die Produktionsfreigabe ist bis zur geprüften Zahlungsanbindung gesperrt. Die normale Fotovorschau bleibt lokal im Browser. Druckdateien können über die geschützte interne Schnittstelle hochgeladen werden. Es werden keine öffentlichen Bestellungen angenommen und keine Zahlungen ausgelöst. API-Schlüssel gehören ausschließlich in serverseitige Umgebungsvariablen.

## Bildassets
Das aktuelle Motiv wurde mit dem eingebauten Bildgenerator aus dem Nutzerfoto aufbereitet. Bearbeitungsauftrag: Hund, Pose, Zahnbürste und Klopapierrolle erhalten; Rahmen, Passepartout und Glasreflexionen entfernen; Perspektive begradigen, neutrales weiches Licht, natürliche Fellstruktur und zurückhaltende Farben. Portraitformat 2:3. Datei: assets/badezimmer-hund.jpg. Produktdetails: Leinwandstruktur, schwarzer Rahmen, gerollte Posterecke.


## Wiederverwendbare Raumvorschau
`assets/wohnzimmer-vorlage.jpg` wurde einmalig als fotorealistische Wohnzimmeraufnahme erzeugt. Diese Datei bleibt für alle Motive unverändert. Die Wand enthält selbst kein Kunstwerk. Bild, Rahmen, Passepartout, Papier und Schatten sind separate Ebenen. Es werden bei einem Motiv- oder Produktwechsel keine neuen Szenen generiert.

Die Integration für ein fertiges Motiv lautet:

```js
await window.PfotenportraitPreview.setArtwork(artworkUrl, 'Beschreibung des Motivs');
```

Das Bild wird zunächst dekodiert und erst danach in die bestehende Szene eingesetzt. Schnell nacheinander eintreffende Motive überschreiben ein neueres Ergebnis nicht. JPG, PNG und WebP werden im Upload geprüft. Blob-URLs ermöglichen die Vorschau ohne Upload zum Server. Einbindung eines späteren KI-Backends: das einmal erstellte Kunstwerk über `setArtwork` weiterreichen; die Raumvorschau selbst ruft keine Bild-KI auf.

Platzierung und Produktmaterialien stehen in `style.css` unter „Permanent room template“. Die feste 3:4-Szene wird an Desktop und Smartphone proportional beschnitten; Wand, Sofa und Kunstwerk bleiben im selben Koordinatensystem.

Einmaliger Hintergrund-Prompt: Fotorealistisches europäisches Wohnzimmer mit leerer warmweißer Wand im oberen Teil, Leinensofa mit cremefarbenen und olivgrünen Kissen im unteren Teil, Pflanze links, weichem Tageslicht, ohne Kunstwerk oder Rahmen an der Wand. Die Mitte bleibt frei für die programmatische Produktdarstellung.
