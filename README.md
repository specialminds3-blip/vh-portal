# Vores Hverdag – Portal 1.7.16 · Find

Baseret på GitHub-portal 1.7.15. Erstat `index.html` og `sw.js` i vh-portal.
Find tilføjes i administrationen, skjult som standard, uden at ændre de andre apps.
Tre tryk på VH-logoet → Find → sæt flueben → Gem og afslut.
Find åbner en selvstændig HTTPS-side med Hjem-link til den relevante portal.
På Simply: upload også den nye `find-husk.php` til mappen `/find`.
Parring, frivillig deling og den eksisterende Android-afsender er uændret.
Find skal være åben for at modtage positioner. Den gemte parring er lokal i
Find-sidens browser/WebView – en ny modtager skal parres separat.

---

# Vores Hverdag – Portal 1.7.15 (test af fingerhjælp)

Baseret på den seneste GitHub-portal 1.7.14 (ikke Simply-testen).
Upload kun index.html og sw.js til det eksisterende GitHub-repository.
De øvrige filer er uændrede. Eksisterende indstillinger bevares.

Tre tryk på VH-logoet → Tilgængelighed – hjælp ved berøring.
Slå funktionen til, test talebeskeden, og vælg Gem og afslut.
Standard: slået fra, advarsel efter 1 sekund, gentag efter 5 sekunder.
Gælder iPad/iPhone; ændrer ikke Androids eksisterende native løsning.

Test på iPad: Kontrollér først almindeligt tryk med én finger. Hold derefter
to fingre på forsiden i mindst et sekund, fortsæt i 7–10 sekunder, og løft
den ene finger. Gentag i en underapp på samme domæne og i Forenklet adgang.
Advarsler skal ikke gentages efter løft; allerede påbegyndt tale må afsluttes.
Ved anden aktiv tale/samtale springes forsøget over for at undgå afbrydelser.
Safari kan kræve en forudgående brugerhandling for oplæsning. Testknappen
hjælper med at afklare om dansk tale er tilgængelig. iOS-systembevægelser
og indhold fra andre domæner kan ikke kontrolleres af portalen. Blokering
af tryk er derfor bedst mulig, ikke en garanti. Fysisk iPad-test udestår.

---

# Vores Hverdag – Portal 1.7.13

Ny administration: **Netværk og Wi-Fi** med Android-genvej til Wi-Fi-
indstillinger, separat valg af banner og talebesked, forbindelsesstatus
og test af tale. Advarslen virker på Android og iPad, når portalen er aktiv.
Efter mindst 15 sekunders registreret forbindelsesudfald vises banneret;
talen forsøges én gang. En ny bekræftet forbindelse nulstiller udfaldet.

Wi-Fi-genvejen er kun til Android og kræver portalens aktuelle admin-PIN
samt at systemet/Fully tillader Wi-Fi-intentet. Se START-HER.txt for
indstillinger, alternativ Wifi/Settings PIN og testplan.

Service workeren gemmer kun portalens egne offentlige statiske filer til
begrænset offlineopstart efter første succesfulde installation. De enkelte
apps har fortsat deres egne offlinebegrænsninger. Netværkskontrollen omgår
cachen og bruger den aktuelle manifest-fil på portalens server.

Erstat index.html og sw.js i vh-portal-repositoryet. README.md og
START-HER.txt er dokumentation. Spil og hygge, eksisterende indstillinger,
videoopkald og alle andre kildefiler bevares.

---

# Vores Hverdag – Portal 1.7.12

Ny app: **Spil og hygge** (vh-spil). Opdater index.html og sw.js i portalen. Appen tilføjes automatisk i administrationen, men er skjult på forsiden, indtil den aktiveres. Det bevarer eksisterende enheders valgte layout og apps.

Link: https://specialminds3-blip.github.io/vh-spil/

Tre tryk på VH-logoet → find Spil og hygge → sæt flueben → Gem og afslut. Placering, ikon, farve, URL og skærmretning kan indstilles som for de øvrige apps. Portalens Tilbage-knap er synlig under spil. Den separate app skal være installeret i vh-spil-repositoryet.

Version 1.7.11 (tidligere noter):

Videoopkald har nu to sammenklappelige kontaktmenuer og lokal QR-scanning. Se START-HER.txt for opdatering og betjening. Den eksisterende WebRTC-protokol og kontaktlagring er bevaret. Under den eksisterende testfase er administrationskoden ikke påkrævet; den gemte kode er bevaret.
Upload filerne til roden af vh-portal. Alle otte standardapps bruger VH-adresser. Kendte gamle AES-links migreres automatisk, også ved import af sikkerhedskopi. Brugerdefinerede apps og indstillinger bevares; tidligere standardfarver for ur og vejr korrigeres. Tre tryk på VH-logoet åbner administration; når kodekravet igen er aktivt, er standardkoden 1234. Telefon.html er uændret. Portalen kræver internet. Pinkoden er en lokal betjeningsbarriere, ikke sikker autentifikation.

Den manuelle AES-migreringsknap er fjernet. Automatisk migrering og kompatibilitet med tidligere sikkerhedskopier er bevaret.
