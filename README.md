# Komentáře Novinky.cz

15.11.2026

Rozšíření pro Chrome, které na diskusi k článku Novinek na Lidé.cz ukáže souhrn komentářů a umí je stáhnout do Excelu. Zdrojáky jsou ve složce `lide-extension`, stejná verze je zabalená v `lide-extension.zip`. V prohlížeči se jmenuje **Lidé diskuze** (verze 1.1.0).

Vzorová diskuse:

https://www.lide.cz/diskuze/www.novinky.cz%2Fclanek%2F40608134

![Okno prohlížeče s panelem souhrnu na vzorové diskusi](priklad-panel.png)

## Co panel ukáže

Na adrese s `/diskuze/` se vpravo přes celou výšku stránky otevře panel a obsah článku se odsune doleva, aby ho panel nezakrýval. Panel se vloží přímo do stránky, jakmile na takovou adresu přijdeš, a stejně tak když z jedné diskuse přejdeš na další. Křížkem ho zavřeš; znovu se ukáže po odchodu a návratu, nebo po kliknutí na ikonu rozšíření. Ikona panel také schová, když je otevřený.

V panelu jsou tři boxy vedle sebe:

- počet komentářů
- počet unikátních komentujících
- rozmezí, kdy komentáře přibyly, na dvou řádcích: nahoře **OD** s prvním komentářem a pod ním **DO** s posledním, ve tvaru `14.11.26 08:59`

Pod nimi je top 5 přispěvatelů a u každého typu reakce (srdíčko, naštvaný, smích, smutek) jeden komentář s nejvyšším počtem. Vybrané komentáře se ukazují celé, jejich část se scrolluje a tlačítka dole zůstávají pořád na očích.

První načtení stáhne celou diskusi po stránkách. U vzorového článku je to přes 1600 komentářů, takže nech okno otevřené, dokud se neobjeví souhrn. Do zavření prohlížeče si výsledek pamatuje. Nové komentáře dotáhne tlačítko **Načíst znovu**.

## Excel

Tlačítko **Stáhnout Excel se všemi komentáři** uloží soubor `komentare-<id článku>.xlsx`, list **Komentáře**. Čas je středoevropský a bez pásma, takže ho Excel přijme. Sloupce:

| sloupec | obsah |
| --- | --- |
| id | id komentáře |
| parent_id | id nadřazeného komentáře |
| root_id | id kořene vlákna |
| level | úroveň ve vlákně |
| name | jméno autora |
| created | čas ve středoevropském čase, bez pásma |
| heart, angry, laugh, cry | počty reakcí |
| content | text komentáře |

Řádky jdou po vláknech: nejdřív podle času kořenového komentáře, uvnitř vlákna podle času vzniku.

## Instalace

Rozbal `lide-extension.zip`. V Chrome otevři `chrome://extensions`, zapni **Režim pro vývojáře** a přes **Načíst rozbalené** vyber složku `lide-extension`. Pak otevři diskusi, například vzorovou URL výše.

Po úpravě kódu na `chrome://extensions` u tohoto rozšíření klikni na obnovení, ať se načte nová verze, a diskusi otevři znovu.

## Z čeho se skládá

| soubor | k čemu je |
| --- | --- |
| `manifest.json` | Chrome rozšíření (Manifest V3), běží na `lide.cz` a `www.lide.cz` |
| `popup.js` | panel, stažení diskuse, souhrn a sestavení Excelu |
| `panel.css` | vzhled panelu |
| `background.js` | kliknutí na ikonu otevře nebo zavře panel |
| `icons/` | ikona rozšíření |
