# Vores Hverdag – Portal 1.7.12

Ny app: **Spil og hygge** (vh-spil). Opdater index.html og sw.js i portalen. Appen tilføjes automatisk i administrationen, men er skjult på forsiden, indtil den aktiveres. Det bevarer eksisterende enheders valgte layout og apps.

Link: https://specialminds3-blip.github.io/vh-spil/

Tre tryk på VH-logoet → find Spil og hygge → sæt flueben → Gem og afslut. Placering, ikon, farve, URL og skærmretning kan indstilles som for de øvrige apps. Portalens Tilbage-knap er synlig under spil. Den separate app skal være installeret i vh-spil-repositoryet.

Version 1.7.11 (tidligere noter):

Videoopkald har nu to sammenklappelige kontaktmenuer og lokal QR-scanning. Se START-HER.txt for opdatering og betjening. Den eksisterende WebRTC-protokol og kontaktlagring er bevaret. Under den eksisterende testfase er administrationskoden ikke påkrævet; den gemte kode er bevaret.
Upload filerne til roden af vh-portal. Alle otte standardapps bruger VH-adresser. Kendte gamle AES-links migreres automatisk, også ved import af sikkerhedskopi. Brugerdefinerede apps og indstillinger bevares; tidligere standardfarver for ur og vejr korrigeres. Tre tryk på VH-logoet åbner administration; når kodekravet igen er aktivt, er standardkoden 1234. Telefon.html er uændret. Portalen kræver internet. Pinkoden er en lokal betjeningsbarriere, ikke sikker autentifikation.

Den manuelle AES-migreringsknap er fjernet. Automatisk migrering og kompatibilitet med tidligere sikkerhedskopier er bevaret.
