# Regeln

Das Plugin postet eine Regel-Nachricht mit Knöpfen. Ein Klick zeigt den jeweiligen Abschnitt nur der Person, die geklickt hat. Alle Nachrichten nutzen Components V2. Die festen Texte auf Discord sind Englisch, das Dashboard ist Deutsch. Unicode-Emojis in Texten erscheinen automatisch als Inline-Code. Knöpfe und eigene Server-Emojis bleiben normal, weil Discord dort keine Formatierung erlaubt beziehungsweise nur den Rohtext zeigen würde.

1. Aktiviere **Regeln** auf der Seite **Plugins** und öffne **Konfigurieren**.
2. Wähle den Regel-Kanal und lege bis zu 25 Abschnitte mit Knopftext, Emoji, Farbe und Regeltext an.
3. **Entwurf speichern** ändert auf Discord nichts. **Veröffentlichen** sendet die Regel-Nachricht oder aktualisiert die vorhandene. Wurde sie auf Discord gelöscht, sendet der Bot eine neue.

Ändert sich nach der ersten Veröffentlichung ein Regeltext, sendet der Bot zusätzlich eine Änderungsnachricht im Git-Diff-Stil: `+` in Grün für neue und `-` in Rot für gelöschte Zeilen. Reihenfolge, Farben und Emojis zählen nicht als Regeländerung. Für kleine Korrekturen lässt sich die Nachricht beim Veröffentlichen abwählen. Sehr große Änderungen werden nach fünf Nachrichten gekürzt; der **Verlauf** im Dashboard zeigt die letzten 20 Änderungen vollständig.

Änderungsnachrichten löschen sich nach der eingestellten Zeit, standardmäßig nach 24 Stunden. Der Termin liegt in der Datenbank und übersteht Neustarts. Schlägt das Löschen fehl, versucht der Bot es mehrmals erneut. Gelöschte Zeilen stehen in einem Kasten mit rotem Rand, neue in einem mit grünem Rand, weil die Discord-App am Handy Codeblöcke nicht einfärbt. Fett, unterstrichen und durchgestrichen wird im Codeblock ohne Formatierungszeichen angezeigt.

Der Bot braucht in den gewählten Kanälen **Kanal ansehen** und **Nachrichten senden**. Lokaler Test: `npm run test:rules`.
