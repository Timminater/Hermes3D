# Afdelingsverdiepingen

Kies **Afdelingsverdiepingen** onder **Studio-instellingen → Indeling van het 3D-kantoor** of **Indeling van het 2D-kantoor**. Links verschijnt het liftpaneel. Op een breed scherm staat de naam van elke verdieping naast het nummer. Op een smal scherm blijven de nummers zichtbaar en staat de volledige naam bij elke knop voor wie een schermlezer gebruikt. Je kunt door de afdelingen scrollen. Knop **0** blijft bereikbaar.

- **0 · Begane grond** opent het bestaande kantoor als gedeelde ruimte. Je houdt de huidige meubels, bureautoewijzingen, vergaderruimte en werkstations. Open je een gedeeld werkstation via HQ terwijl je op een verdieping bent, dan gaat Studio terug naar de begane grond.
- **Elke afdeling** uit **HQ → Organisatie** krijgt een teamruimte en een kamer voor het afdelingshoofd. De kiezer toont het aantal zichtbare agents in de afdeling. Klik of tik op een agent om de bestaande chat te openen. De begane grond blijft toegankelijk voor de hele groep.

De instellingen **Standaard**, **Afdelingskantoren** en **Binnenplaats** blijven beschikbaar. Studio onthoudt de gekozen indeling in de browser. Na een herlaadbeurt opent de begane grond opnieuw. Wisselen tussen 2D en 3D behoudt de geselecteerde verdieping. De camerastream blijft het bestaande gedeelde kantoor tonen.

## Bureaus en gateway

De verdiepingen tonen één bestaande Hermes-gateway en haar agents. Een verdieping wisselen maakt geen nieuwe verbinding, accounts of reserveringen aan. Een eerder gereserveerd afdelingsbureau behoudt zijn ID en gaat voor de indeling op basis van het organigram. De begane grond houdt de oorspronkelijke reserveringen. Voor de overige plekken gebruikt Studio dezelfde regels als in **Afdelingskantoren**. Deze plekken zijn onderdeel van de weergave.

De 3D-weergave toont de agents aan hun bureau of in de open ruimte van hun verdieping en geeft hun live status weer. Gezamenlijke activiteiten en het bewerken van gedeelde meubels vinden plaats op de begane grond. Studio slaat openstaande meubelwijzigingen op voordat het 3D-kantoor naar een verdieping wisselt. De 2D-versie gebruikt de bestaande vaste pixelmeubels.

Het liftpaneel wisselt de verdieping die jij bekijkt. De agents komen op hun afdelingsverdieping terecht via het organigram of een gereserveerd afdelingsbureau. Een agent kan in deze versie zelf geen liftbestemming kiezen. Op de begane grond blijft het gedeelde kantoor met de volledige groep beschikbaar.

## Herkomst

De verdiepingenkiezer grijpt terug op de vroegere navigatie van Hermes3D. De afdelingskamers hergebruiken de bestaande afdelingsindeling. [Oude verdiepingenkiezer](https://github.com/iamlukethedev/Hermes3D/blob/26e8308aefd4bc8e942b4604fb7a855cca227bcf/src/features/office/components/OfficeFloorNav.tsx) · [Afdelingskamers in sprout-main](https://github.com/sprout-main/Hermes3D/commit/c625c1438bb583e59b293ed7105798e24fba11a6)
