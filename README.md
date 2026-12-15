# Pfotenportrait

Responsive Landingpage für personalisierte Hunde-Kunstwerke.

## Hosting
Dockerfile mit Nginx. Interner Port: 80. Keine Build-Abhängigkeiten.

## Funktionen
Produkt- und Größenwahl, lokale Fotovorschau (JPG/PNG/WebP bis 15 MB), FAQ und responsive Darstellung. Die große Produktvorschau zeigt dasselbe Badezimmer-Hundemotiv als Leinwand, schwarzen Rahmen mit Passepartout oder Poster. Die Präsentation erfolgt in CSS, die Bilddatei bleibt bei jedem Produkt unverändert.

## Status
Vorabversion. KI-Bildgenerierung, Stripe-Checkout und Prodigi-Fulfillment sind noch nicht angeschlossen. Es werden keine Fotos zum Server übertragen, keine Bestellungen angenommen und keine Zahlungen ausgelöst. API-Schlüssel gehören ausschließlich in serverseitige Umgebungsvariablen.

## Bildassets
Das aktuelle Motiv wurde mit dem eingebauten Bildgenerator aus dem Nutzerfoto aufbereitet. Bearbeitungsauftrag: Hund, Pose, Zahnbürste und Klopapierrolle erhalten; Rahmen, Passepartout und Glasreflexionen entfernen; Perspektive begradigen, neutrales weiches Licht, natürliche Fellstruktur und zurückhaltende Farben. Portraitformat 2:3. Datei: assets/badezimmer-hund.jpg. Produktdetails: Leinwandstruktur, schwarzer Rahmen, gerollte Posterecke.
