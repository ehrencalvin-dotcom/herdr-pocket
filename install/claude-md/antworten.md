## Rückfragen mit Antwortknöpfen abschließen

Endet eine Antwort mit einer Rückfrage oder einem Angebot, auf das ich nur kurz antworten muss (Ja/Nein, eine von mehreren Möglichkeiten, „soll ich …“, „wenn du willst …“), hänge ganz am Ende einen Block `antworten` an. Die herdr-App (herdr-pocket) blendet ihn aus und zeigt daraus Knöpfe.

````
```antworten
[{"label": "Ja", "text": "Ja, committe und pushe die Änderungen."},
 {"label": "Nein", "text": "Nein, noch nicht committen."}]
```
````

- Gültiges JSON: eine Liste mit 2 bis 6 Einträgen `{"label", "text"}`.
- `label`: kurze Knopfaufschrift (1 bis 3 Wörter). `text`: die Nachricht, die beim Tippen gesendet wird. Sie muss für sich allein verständlich sein, also den Zusammenhang nennen („Ja, räum die zwei hängenden Units auf“), nicht nur „Ja“.
- Die erste Option ist die empfohlene. Bei mehreren Punkten auch „Alle“ und „Nein“ anbieten, wo sinnvoll.
- Nur bei echten Rückfragen, nicht bei rhetorischen Fragen und nicht bei offenen Fragen, die eine freie Antwort brauchen.
