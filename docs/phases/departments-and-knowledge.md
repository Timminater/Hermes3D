# Afdelingen en kennisbank

Open het kantoor en kies **HQ openen**. De onderdelen hieronder gebruiken de taal van Studio. Je stelt die in via **Studio-instellingen → Taal**.

## Personeel aanvragen via een afdelingshoofd

De zelfstandige Hermes-adapter ondersteunt dit met `HERMES_ADAPTER_HR=1`, een adaptertoken en een model dat functies kan aanroepen. Volg de [installatiestappen voor HR](hr.md#connect-a-test-office). De andere runtimes tonen deze bevoegdheid alleen als ze de HR-functie uitdrukkelijk ondersteunen.

1. Stel onder **HQ → HR-afdeling → Beleid** de afdelingslimieten en het projectbudget in.
2. Kies bij **Afdelingshoofd met aanvraagrecht** een actieve medewerker van de afdeling of een actieve medewerker zonder toegewezen afdeling. Geef zo nodig inwerkinstructies op voor nieuwe specialisten. Controleer en bewaar het beleid.
3. Open onder **Personeelsbezetting** de chat met het afdelingshoofd. Geef de rol, de taak, het project, het aantal personeelscredits en de looptijd op. Bijvoorbeeld “Vraag voor project Handboek tijdelijk een redacteur aan voor twee credits om de eerste drie hoofdstukken te controleren.”
4. Controleer de aanvraag en de aanvrager in HR. Een operator beslist over de aanvraag, ook als automatisch aannemen aanstaat. Bij een nieuwe aanstelling controleert HR zowel de afdelingslimiet als de twee budgetten. Personeelscredits begrenzen de factuur van een modelprovider niet.

Een hoofd kan voor één afdeling personeel aanvragen. Een functie in het organigram geeft geen aanvraagrecht. Kies **Geen afdelingshoofd met aanvraagrecht** om de bevoegdheid in te trekken. Bij wijziging van de afdeling tijdens een chatbeurt weigert de adapter de oude aanvraag. Eerder ingediende verzoeken blijven zichtbaar.

## Eigen kantoren in 2D en 3D

Stel onder **HQ → Organisatie** de afdelingen, leden en afdelingshoofden in en sla de organisatie op. Kies vervolgens **Studio-instellingen → Indeling van het 2D-kantoor** of **Indeling van het 3D-kantoor** en selecteer **Afdelingskantoren**. De browser onthoudt deze keuze bij het wisselen van weergave.

Elke afdeling heeft zes teamplekken en een eigen kantoor voor het hoofd. Er is één directiekantoor voor een medewerker met een passende rol zoals `directeur`, `director` of `COO`. De directieplek gaat voor de hoofdplek. Overige medewerkers kunnen vrije plekken in het hoofdkantoor gebruiken. De 2D-kaart heeft eigen vaste bureaus en kan de vrije meubelposities van de 3D-bouwer niet exact weergeven.

De kamerindeling volgt het opgeslagen organigram. De extra wanden en bureaus worden bij het tekenen opgebouwd. Bij terugkeer naar de standaardindeling zijn de opgeslagen meubels en bureaureserveringen behouden. De binnenplaats blijft een aparte 3D-indeling.

## Centraal kennisgeheugen

De kennisbank is gedeeld door de gebruikers van dezelfde Studio-installatie en gateway. Verbind Studio met de gewenste gateway en open **HQ → Kennis**.

1. Kies **Notitie toevoegen**. Vul een titel en tekst in. Vermeld desgewenst een bron, zoals een chat, een overleg of een webpagina.
2. Kies **Notitie controleren**. Bekijk de voorgestelde tekst, de bron en vergelijkbare notities. Een waarschuwing voor een mogelijk duplicaat is gebaseerd op overeenkomst in de tekst.
3. Sla een nieuwe notitie op, kies een bestaande notitie om aan te vullen of annuleer het voorstel. Annuleren brengt je terug naar het concept. Een open concept verdwijnt als je het paneel sluit.
4. Zoek op woorden uit de titel, tekst of bron. Open een treffer om alle bijdragen met hun bronnen te lezen. Met **Fragment met bronnen kopiëren** kun je de passage zelf delen in een chat.

Studio haalt geen webpagina’s op, importeert geen privégesprekken en stuurt geen notities automatisch naar agents. Behandel aangeleverde tekst en links als onbevestigde informatie. Iedereen met toegang tot dezelfde Studio en gateway kan de notities lezen. Neem geen geheimen op in tekst of bronlinks.

### Opslag en herstel

De server controleert of het verzoek bij de ingestelde gateway hoort. Studio bewaart bevestigde bijdragen als genummerde bestanden in `$HERMES_STATE_DIR/hermes3d/knowledge/<sha256 van de gateway-URL>/`. Gebruik een lokaal bestandssysteem met ondersteuning voor harde koppelingen. Reserveer een blijvend volume voor de statusmap. Een andere gateway-URL kan een andere kennisbank openen.

Een voorstel blijft maximaal 15 minuten in het serverproces beschikbaar. Controleer het opnieuw na een herstart, bij een verlopen voorstel of als de doelnotitie intussen gewijzigd is. Een bevestiging opnieuw aanbieden met hetzelfde voorstel-ID maakt geen extra bijdrage. Studio schrijft eerst een tijdelijk bestand, synchroniseert het bestand en publiceert een volledig volgnummer via een harde koppeling. Op andere platforms dan Windows wordt ook de map gesynchroniseerd. De garanties bij stroomuitval hangen af van het bestandssysteem.

Een notitievoorstel bevat maximaal 12.000 tekens tekst. De kennisbank ondersteunt 2.000 bevestigde bijdragen per gateway, inclusief aanvullingen. Zoekresultaten tonen maximaal 30 treffers. Stop Studio voordat je de hele map kopieert of uit een back-up herstelt. Bij een ontbrekend tussenbestand of onleesbare gegevens weigert Studio het logboek te verwerken. Verwijder of hernummer geen losse bijdragen.

## Mobiele beeldkwaliteit

Zonder opgeslagen voorkeur begint 3D op **Laag** bij softwarematige rendering. Op schermen tot en met 768 CSS-pixels breed geldt dat ook bij een grove aanwijsinrichting zoals een touchscreen of wanneer de browser maximaal 4 GB apparaatgeheugen meldt. Andere apparaten beginnen op **Evenwichtig**. De instelling **Beeldkwaliteit** heeft voorrang. Verminderde beweging blijft onafhankelijk instelbaar.

De renderer past de interne resolutie aan aan de gemeten frametijd. Op **Laag** vervallen onder meer dynamische schaduwen en decoratieve deeltjes. De interactieve simulatie pauzeert op een verborgen tabblad. Een expliciete streamopname houdt haar eigen klok.

## Herkomst

Deze aanpassingen zijn voor Hermes3D uitgewerkt op basis van onderstaande openbare revisies. Bij alle zes revisies kwam het licentiebestand byte voor byte overeen met de [MIT-licentie van Hermes3D](../../LICENSE). De nummers hieronder horen bij de aanvullende forkselectie en staan los van het oorspronkelijke R-register.

| Selectie | Bron en auteur | Overgenomen idee |
| --- | --- | --- |
| #1 | sprout-main · [c52fcfc](https://github.com/sprout-main/Hermes3D/commit/c52fcfc9ebbc6396c337650c74e826e35fe4ecf6) en [0b4c891](https://github.com/sprout-main/Hermes3D/commit/0b4c8910efb819ae03faaa0430cc8e2f17c07ee1) | Aanvraag door afdelingshoofd, rol en werkinstructies |
| #2 | sprout-main · [c625c14](https://github.com/sprout-main/Hermes3D/commit/c625c1438bb583e59b293ed7105798e24fba11a6) en [0b4c891](https://github.com/sprout-main/Hermes3D/commit/0b4c8910efb819ae03faaa0430cc8e2f17c07ee1) | Afdelingskamers en directiekantoor in beide weergaven |
| #3 | onursi · Codex [173d2d9](https://github.com/onursi/Hermes3D/commit/173d2d913913b6c60db389195f8e97de7b6d203d) en Onur Sinoplu [d212963](https://github.com/onursi/Hermes3D/commit/d21296341b37d1553f7a5474a5da23352cf49a74) | Bevestiging voor opslag en zoeken met bronvermelding |
| #13 | kvnloo · Hermes Agent [9a43734](https://github.com/kvnloo/Hermes3D/commit/9a4373458342666f6f5837a536ef8725a86f6391) | Adaptieve mobiele rendering |
