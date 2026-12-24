# Formato contenuti Smartbook

Specifica del **contenuto** di uno smartbook: file, sintassi e convenzioni. Vale per:

- libri scritti a mano in `politost-smartbook/src/content/`;
- output della pipeline `smartbook-builder`;
- payload interno di un file `.ptsb`.

Il **reader** interpreta questi file; il **builder** li genera; **ptsb-pack** li impacchetta. Qualsiasi modifica alla sintassi richiede aggiornamento di parser, validatore e prompt del builder.

---

## Indice

1. [Panoramica sezioni](#1-panoramica-sezioni)
2. [Struttura cartella](#2-struttura-cartella)
3. [smartbook.json](#3-smartbookjson)
4. [Capitoli](#4-capitoli)
5. [Esercizi ed esami](#5-esercizi-ed-esami)
6. [Laboratorio (ide.json)](#6-laboratorio-idejson)
7. [Grafici (grafici.json)](#7-grafici-graficijson)
8. [Creare uno smartbook](#8-creare-uno-smartbook)
9. [Validazione](#9-validazione)
10. [Convenzioni](#10-convenzioni)
11. [Limitazioni](#11-limitazioni)
12. [Stampa](#12-stampa)

---

## 1. Panoramica sezioni

Ogni smartbook espone fino a sette aree nel viewer. Ogni area può essere attivata e rinominata in `smartbook.json`.

| Chiave `sections` | Scopo tipico |
|-------------------|--------------|
| `smartbook` | Testo principale (capitoli) |
| `formulario` | Formule numerate raccolte automaticamente |
| `esercizi` | Domande con suggerimento e soluzione |
| `esami` | Esercizi tipo compito |
| `ide` | Laboratorio codice (Python / MATLAB) |
| `grafici` | Visualizzazioni interattive |
| `risposte` | Soluzioni in sezione separata (di default disabilitata) |

---

## 2. Struttura cartella

```
<id-smartbook>/
├── smartbook.json
├── chapters/
│   ├── 01-benvenuto.md
│   └── ...
├── esercizi.md          # opzionale
├── esami.md             # opzionale
├── ide.json             # opzionale
├── grafici.json         # opzionale
└── assets/              # opzionale — immagini locali
```

### Esempio reale

Vedi `politost-smartbook/src/content/esempio/` — libro dimostrativo integrato nel viewer.

---

## 3. smartbook.json

```json
{
  "id": "esempio",
  "title": "Guida di esempio",
  "subject": "Esempio",
  "access": "public",
  "authors": ["Ada Rossi", "Luca Bianchi"],
  "version": "1.2.0",
  "specVersion": "1.3",
  "sections": {
    "smartbook":  { "enabled": true, "label": "Capitoli" },
    "formulario": { "enabled": true, "label": "Formulario" },
    "esercizi":   { "enabled": true, "label": "Esercizi" },
    "esami":      { "enabled": true, "label": "Prove d'esame" },
    "ide":        { "enabled": true, "label": "Laboratorio" },
    "grafici":    { "enabled": true, "label": "Grafici & Calcoli" },
    "risposte":   { "enabled": false, "label": "Soluzioni" }
  },
  "chapters": [
    {
      "id": "benvenuto",
      "number": 1,
      "title": "Benvenuto",
      "file": "01-benvenuto.md",
      "printable": true
    }
  ]
}
```

| Campo | Descrizione |
|-------|-------------|
| `id` | Slug URL: `/libro/<id>` |
| `title` | Titolo in header e catalogo |
| `subject` | Badge materia in home |
| `access` | `public` (default) o `licensed` — vedi [ptsb.md](https://github.com/SuperTost100/politost-smartbook/blob/main/docs/ptsb.md) |
| `authors` | Opzionale. Lista di nomi, nell'ordine in cui vanno mostrati. Se presente non può essere vuota |
| `version` | Opzionale. Versione del contenuto del libro, decisa dagli autori. Consigliato semver (`1.2.0`), altrimenti il validatore dà un avviso |
| `specVersion` | Opzionale. Versione di questo formato per cui il libro è scritto, forma `MAJOR.MINOR`. Se manca vale `1.0`. Un lettore che trova una versione più nuova della sua mostra un avviso e prova comunque ad aprire il libro |
| `sections` | Le sette chiavi della [panoramica](#1-panoramica-sezioni), ognuna con `enabled` (booleano) e `label` (stringa). Se una manca il validatore dà un avviso |
| `chapters[].id` | Slug capitolo (`a-z`, `0-9`, `-`): `/capitolo/<id>`. Se manca o non è uno slug il validatore dà un avviso |
| `chapters[].number` | Numero per formule `(N.M)` |
| `chapters[].printable` | Abilita versione stampabile |

### Versioni

Questo documento descrive il formato **1.6** (file `VERSION`, costante `CONTENT_FORMAT_VERSION` in content-core).

| Versione | Cambiamenti |
|----------|-------------|
| 1.6 | Le [didascalie](#immagini) e i nomi delle [formule numerate](#formule-numerate) possono contenere formule tra `$` |
| 1.5 | [Svolgimento degli esempi](#svolgimento-degli-esempi): un `:::example` può finire con un blocco `:::solution` che contiene la soluzione svolta, e il lettore lo mostra chiuso sotto l'enunciato. Un libro che lo usa dichiara `"specVersion": "1.5"` (nel profilo `ship` è un errore non farlo) e si pubblica solo dopo il lettore che lo conosce, perché un lettore 1.4 rifiuta il suo pacchetto `.ptsb` (vedi [Lettori più vecchi](#lettori-più-vecchi)). Un libro 1.4 resta valido senza modifiche |
| 1.4 | Regole di validazione più strette, nessuna sintassi nuova: un blocco `:::image` va chiuso da `:::` sulla stessa riga o su quella dopo, il LaTeX tra `\(` `\)` e `\[` `\]` viene controllato come quello tra dollari, il frontmatter finisce a una riga che contiene solo `---`, e un file `.svg` deve essere un disegno semplice, senza script né risorse esterne (vedi [Immagini](#immagini)). Un libro 1.3 che il lettore mostrava correttamente resta valido senza modifiche, con due eccezioni: una riga del frontmatter che inizia con `## pN \|` o `:::` va tolta dal frontmatter, e un `.svg` che il controllo descritto in [Immagini](#immagini) rifiuta va riesportato come SVG semplice, anche se nessun capitolo lo usa |
| 1.3 | [Blocchi](#blocchi-definizioni-teoremi-esempi) `:::definition`, `:::theorem`, `:::proof`, `:::example`, `:::mistake`, `:::remark` nei capitoli. Un libro che li usa dichiara `"specVersion": "1.3"`. Un libro 1.2 resta valido senza modifiche |
| 1.2 | Il testo dei capitoli è CommonMark (markdown-it): elenchi annidati, grassetto e corsivo negli elenchi, citazioni, blocchi di codice, linee orizzontali. Il markup lasciato dal generatore è un errore. `:::hint` mancante dà un avviso solo in `esercizi.md`. Un libro 1.1 resta valido se non contiene markup del generatore |
| 1.1 | Campi opzionali `authors`, `version`, `specVersion` in `smartbook.json`. Un libro 1.0 resta valido senza modifiche |
| 1.0 | Prima versione stabile |

Il formato del contenuto e il formato del pacchetto sono separati. `specVersion` riguarda i file di questo documento. `formatVersion` in `ptsb.json` riguarda il contenitore `.ptsb` (vedi [ptsb.md](https://github.com/SuperTost100/politost-smartbook/blob/main/docs/ptsb.md)).

---

## 4. Capitoli

File: `chapters/*.md`. Sintassi **Markdown esteso** con blocchi `:::`. Parser: `parseChapterMarkdown` in `packages/content-core/src/parser.ts`.

Il file può aprire con frontmatter YAML (`chapter`, `title`). Il parser lo toglie e poi legge i paragrafi.

```markdown
---
chapter: 1
title: Benvenuto
---
```

| Campo | Descrizione |
|-------|-------------|
| `chapter` | Numero del capitolo, allineato a `chapters[].number` |
| `title` | Titolo del capitolo |

### Paragrafi (obbligatori)

```markdown
## p1 | Titolo del paragrafo

Testo del paragrafo…
```

- Formato rigido: `## p<N> | <titolo>`
- ID usato nei link `ref:chapter/N#pM`

### Testo e formule inline

Il testo dentro un paragrafo è [CommonMark](https://spec.commonmark.org/), letto con markdown-it (content-core 0.3.0 e successivi). Formule, `{{formula:…}}` e link `ref:` vengono tolti dal testo prima del parsing, quindi `*` e `_` dentro una formula non diventano corsivo.

| Sintassi | Resa |
|----------|------|
| `**testo**` | Grassetto |
| `*testo*` o `_testo_` | Corsivo |
| `` `codice` `` | Codice inline |
| `- voce`, `1. voce` | Elenco puntato o numerato. Rientro di due o tre spazi per un elenco annidato. Grassetto, corsivo e formule funzionano dentro le voci |
| `> testo` | Citazione |
| ` ``` ` | Blocco di codice (solo recintato; il codice rientrato è disattivato) |
| `---` su una riga, fra righe vuote | Linea orizzontale |
| `### Titolo`, `#### Titolo` | Sottotitolo dentro il paragrafo. `#` e `##` (senza `pN \|`) diventano `###`; `#####` e `######` diventano `####` |
| `[testo](https://…)` | Link esterno. Ammessi solo `http:`, `https:`, `mailto:` |

Un elenco numerato interrotto da una formula display riprende dal numero indicato (`3.` dopo `2.` e la formula).

Formule:

- Inline: `$E = mc^2$`
- Display: `$$\int_0^1 x\,dx$$`

Lasciare uno spazio prima e dopo `**` quando tocca una parola (`Un **campo** è…`, non `Un**campo**è…`). CommonMark non chiude il grassetto se `**` sta fra punteggiatura e una lettera: `**campo:**è` resta testo con gli asterischi.

### Virgola decimale

I decimali si scrivono con la virgola, come nel testo: `$m = 54,0\,\mathrm{g}$`. KaTeX legge la virgola come punteggiatura e ci mette uno spazio dopo ("54, 0"), quindi content-core 0.6.0 e successivi riscrivono `54,0` come `54{,}0` prima di passarlo a KaTeX. Vale ovunque si rendono formule: inline, display, formule numerate e formulario. Il sorgente del libro non cambia.

Una virgola fra due cifre, senza spazi attorno, è decimale, tranne in questi casi, dove resta un separatore:

| Caso | Esempi |
|------|--------|
| Elenco di tre o più elementi uniti da virgole senza spazi. Gli elementi sono numeri, anche con segno, lettere singole o `\dots` | `(3,1,-1)`, `m_l=-1,0,1`, `k=0,1,2,3`, `\{0,1,2,\dots\}` |
| Elenco di tre o più elementi qualsiasi, senza spazi, quando almeno una delle sue virgole non può essere decimale | `(1,2,\pi)`, `(1,2^2,3)`, `(1,2,\sqrt{3})` |
| Due elementi che sono tutto il contenuto di una coppia di parentesi: `()`, `[]`, `\{ \}`, `\lbrack \rbrack`, `\langle \rangle`, anche con `\left`/`\right` o `\bigl`/`\bigr`, anche misti o rovesciati | `(3,4)`, `(-3,4)`, `[0,1)`, `]0,1[`, `\lbrack -1,1\rbrack`, `\vec v=(2,2)\,\mathrm{m/s}` |
| Come sopra, quando un estremo è un'espressione senza spazi, unità o relazioni | `\lbrack 0,2\pi\lbrack`, `(1,1+\varepsilon)`, `(-\sqrt2,0)`, `(6-2,8)` |
| Due elementi che sono tutto il contenuto di un pedice o di un esponente fra graffe. In un pedice anche con segno | `x_{1,2}`, `\lambda_{1,2}`, `a_{-1,2}` |
| Virgola subito dopo un apice o un pedice di un solo carattere, che non può far parte di un numero | `x^2,5`, `a_1,2` |

Restano decimali, anche fra parentesi:

- un numero con unità, spazi o una relazione accanto: `(2,0\,\mathrm{kg})`, `(2,0\text{ kg})`;
- un numero in una graffa che non è un pedice o un esponente: `\frac{15}{63,01}`, `\mathrm{0,5}`;
- l'argomento di una funzione di una variabile: `\log(2,5)`, `\sin(0,5)`;
- un numero con lo zero iniziale dopo la virgola, che un intero non ha: `(1,00)`, `(0,05)`;
- un numero in notazione scientifica: `(6,67\cdot10^{-11})`;
- un esponente con segno: `10^{-9,52}`;
- conti fra decimali in una parentesi, quando ogni virgola può essere decimale: `(2,0-1,0)`, `(0,5\cdot 2,0)`, `\arctan(4,0/3,0)`.

La regola non tocca mai il testo dentro `\text{…}`, `\textbf{…}`, `\mbox{…}`, `\operatorname{…}` e comandi simili, né le dimensioni (`\hspace{1,5em}`). Una formula che scrive già qualche decimale come `{,}` resta com'è: chi l'ha scritta ha segnato i decimali a mano, quindi le altre virgole sono separatori.

Quando la regola sbaglia, il sorgente la corregge con una delle due scappatoie:

- `{,}` forza un decimale: `(273{,}15)`, `\log(0{,}952)`. Dopo il primo `{,}` la formula resta com'è, quindi vanno scritti così tutti i suoi decimali;
- uno spazio dopo la virgola forza un separatore: `i=1, 2`, `0, 1 \in A`.

### Formule numerate

```markdown
:::formula{id="2.1" label="Velocità media"}
$$v = \frac{s}{t}$$
:::
```

- `id` = `capitolo.numero` (deve coincidere con `chapters[].number`)
- Compare nel testo come `(2.1)`, nel formulario e nei riferimenti
- `:::formula{…}` sta a inizio riga e il `:::` di chiusura sta da solo sulla sua riga
- Dal formato 1.6 `label` può contenere formule tra `$`, come `label="Relazione tra $K_p$ e $K_c$"`. Il resto del nome è testo semplice. La graffa `}` chiude gli attributi, quindi la formula va scritta senza graffe: `$\mathbb R^3$`, non `$\mathbb{R}^3$`

### Riferimento hover

```markdown
Come nella {{formula:2.1}}, si ottiene…
```

Spazi prima e dopo `{{formula:X.Y}}`. La formula può stare in un altro capitolo del libro.

### Link interni

| Sintassi | Destinazione |
|----------|--------------|
| `[testo](ref:formula/2.1)` | Formulario, formula (2.1) |
| `[testo](ref:chapter/1#p2)` | Capitolo 1, paragrafo p2 |

Lasciare spazi attorno ai link Markdown come per `{{formula:…}}` (es. `… al [capitolo 2](ref:chapter/2#p1) per …`).

### Immagini

Solo file in `assets/`. Niente URL esterni.

```markdown
:::image{src="assets/schema.svg" alt="Descrizione" caption="Fig. 2.1 — Didascalia"}
:::
```

Formati: `.png`, `.jpg`, `.jpeg`, `.webp`, `.svg`.

`:::image{…}` sta a inizio riga e gli attributi finiscono sulla stessa riga. Il `:::` di chiusura sta da solo sulla riga dopo, oppure sulla stessa riga dopo la graffa (`:::image{…} :::`). Un'immagine senza chiusura resta testo e il validatore la rifiuta.

Dal formato 1.6 `caption` può contenere formule tra `$`, anche con le graffe: `caption="Fig. 2.1 — La secante per $\bar{x}$ e $x_0$"`. Il resto della didascalia è testo semplice, e `alt` lo è per intero.

Un libro che usa formule nelle didascalie o nei nomi non deve dichiarare `specVersion` 1.6: con la 1.6 dichiarata un lettore più vecchio non lo elencherebbe. Senza, di solito lo apre e mostra i dollari, ma può anche rifiutare tutto il libro, perché controlla le didascalie con le barre rovesciate raddoppiate. Succede con un comando senza graffe dopo `_` o `^` (scrivi `$v_{\theta}$`, non `$v_\theta$`) e con ambienti come `matrix`. Perciò pubblica prima il lettore aggiornato, e se il libro deve aprirsi anche con uno più vecchio provalo lì.

Un file `.svg` deve essere un disegno semplice, perché un browser che lo apre come documento esegue gli script che contiene. Il validatore lo rifiuta se ha un `DOCTYPE`, un'istruzione `<?…?>` diversa da `<?xml …?>`, elementi che non disegnano (`script`, `foreignObject`, `a`, animazioni, elementi fuori dal namespace SVG), attributi `on…`, `href` che non cominciano con `#` (sulle `<image>` e sulle `<feImage>` è ammesso anche un `data:image/png`, `jpeg`, `webp` o `gif`), una barra rovesciata in un attributo o in uno `<style>`, oppure CSS con `@import`, `image-set(` o `url(…)` che non comincia con `#`. Il controllo vale per ogni SVG del pacchetto, anche per quelli che nessun capitolo usa. Per farlo content-core usa il `DOMParser` di `globalThis` o, se manca, quello di `globalThis.window`. In Node basta impostare `globalThis.window` con jsdom, lo stesso che serve a DOMPurify, oppure `globalThis.DOMParser`, e senza nessuno dei due ogni SVG viene rifiutato.

### Blocchi: definizioni, teoremi, esempi

Dal formato 1.3 definizioni, teoremi, dimostrazioni, esempi, errori tipici e osservazioni sono blocchi, e il lettore li disegna come riquadri. Numero e nome stanno negli attributi, non nel testo: il lettore compone l'etichetta ("Teorema 1.2 · di Weierstrass").

```markdown
:::theorem{id="1.2" title="di Weierstrass"}
Sia $K \subset \mathbb{R}^n$ compatto e $f$ continua su $K$. Allora

:::formula{id="1.7" label="Weierstrass"}
$$\min_K f \le f(\mathbf{x}) \le \max_K f$$
:::
:::

:::proof
Per la {{formula:1.7}} …
:::
```

| Blocco | Etichetta nel lettore |
|--------|-----------------------|
| `definition` | Definizione |
| `theorem` | Teorema, oppure Proposizione, Corollario, Lemma con `kind` |
| `proof` | Dimostrazione |
| `example` | Esempio |
| `mistake` | Errore tipico |
| `remark` | Osservazione |

#### Righe di apertura e chiusura

- L'apertura è `:::nome` oppure `:::nome{attributi}`, da sola sulla riga e a inizio riga. Una riga come `:::theorem{id="1.2"} Sia…`, con testo dopo la graffa, non apre un blocco e resta testo; il validatore la segnala.
- La chiusura è `:::` da solo sulla riga.
- Dentro un blocco `:::formula` e `:::image` si scrivono come fuori. Le loro righe `:::` chiudono loro, non il blocco che le contiene.
- Un `:::` a metà riga, o dentro un blocco di codice, è testo.
- Fine riga LF o CRLF, come nel resto del capitolo.

#### Attributi

Tutti facoltativi, in qualsiasi ordine, nella forma `nome="valore"` separati da spazi.

| Attributo | Valore |
|-----------|--------|
| `id` | Il numero mostrato: cifre separate da punti, come `1.2` o `3.10.1`. Su `:::proof` è ignorato, con un avviso |
| `title` | Il nome, come `di Weierstrass` o `palla`. Testo semplice e formule inline `$…$`, nient'altro di Markdown. Può contenere `}` e `\`, non `"` |
| `kind` | Solo su `:::theorem`: `proposition`, `corollary` o `lemma`. Senza `kind` è un teorema. Un altro valore, o `kind` su un altro blocco, è un errore |

Un attributo sconosciuto dà un avviso e il parser lo ignora.

I numeri vanno per nome di blocco: Definizione 1.2, Teorema 1.2 e la formula (1.2) possono esistere insieme. Un `id` è univoco fra i blocchi con lo stesso nome nel libro. Proposizioni, corollari e lemmi sono `:::theorem` e condividono la numerazione dei teoremi.

#### Corpo

- Il corpo contiene paragrafi, elenchi, citazioni, formule display, `{{formula:…}}`, link `ref:`, `:::formula` e `:::image`. Non può essere vuoto.
- Una `:::formula` dentro un blocco è una formula numerata del capitolo come le altre: compare nel formulario e nei riferimenti.
- Il corpo non ripete numero e nome. Se comincia con un'etichetta in grassetto come `**Teorema`, `**Definizione`, `**Dimostrazione`, `**Esempio`, `**Errore tipico`, `**Osservazione`, `**Proposizione`, `**Corollario` o `**Lemma`, il validatore dà un avviso.
- Il testo subito dopo la riga `:::` di chiusura, anche senza riga vuota, è fuori dal blocco.

#### Dimostrazioni

Un `:::proof` la cui riga di apertura segue il `:::` di chiusura di un `:::theorem`, con in mezzo solo righe vuote, appartiene a quel teorema. Ogni altro `:::proof` sta da solo. `:::proof` accetta `title` (per esempio `title="per induzione"`).

#### Svolgimento degli esempi

Dal formato 1.5 un esempio può separare l'enunciato dalla soluzione svolta: la soluzione va in un blocco `:::solution` dentro l'`:::example`, come ultima cosa prima del `:::` che chiude l'esempio. Il lettore mostra l'enunciato e, sotto, la riga "Svolgimento", che apre la soluzione.

```markdown
:::example{id="3.2" title="blocco sul piano scabro"}
Siano $m_1 = 2{,}0\,\mathrm{kg}$ e $\theta = 30^\circ$. Si determini l'accelerazione.

:::solution
**1. Forze.** Si orienta l'asse lungo il piano verso monte…

$$a = g\,(\sin\theta - \mu_d\cos\theta)$$
:::
:::
```

- L'enunciato viene prima e non può essere vuoto.
- L'apertura è `:::solution` da sola sulla riga, senza attributi, e anche il suo `:::` di chiusura sta da solo sulla riga.
- Un esempio ha al massimo un `:::solution`, e dopo il suo `:::` di chiusura vengono solo righe vuote e il `:::` dell'esempio.
- Il corpo della soluzione segue le regole del [corpo](#corpo) degli altri blocchi: non può essere vuoto e può contenere `:::formula` e `:::image`, ma non altri blocchi.
- Un esempio senza `:::solution` resta com'era: il lettore lo mostra tutto.
- `:::solution` vale solo dentro `:::example`. Negli altri cinque blocchi resta un errore.

#### Dove si possono usare

Solo nel testo dei paragrafi dei capitoli. Nessuno dei sei blocchi può contenerne un altro, né `:::exercise`, `:::hint` o `:::solution`, tranne il `:::solution` finale di un esempio (vedi [Svolgimento degli esempi](#svolgimento-degli-esempi)). Un blocco dentro un esercizio, un suggerimento, una soluzione o una prova d'esame è un errore. In tutti questi casi il parser non perde testo: un blocco dentro un blocco diventa un blocco annidato, un esercizio dentro un blocco resta testo.

Un blocco senza `:::` di chiusura è un errore che indica la riga di apertura. Il parser gli dà il resto del paragrafo, fino al prossimo `## pN |`, mai il resto del capitolo. Anche un blocco chiuso non può attraversare un `## pN |`: l'intestazione chiude il paragrafo e il blocco resta aperto.

#### Lettori più vecchi

Un lettore che conosce solo il formato 1.2 mostra l'avviso sulla versione più nuova (vedi [Versioni](#versioni)) e apre il libro. Le righe `:::theorem{…}`, `:::proof` e `:::` compaiono come testo nel paragrafo, il testo dei blocchi resta tutto e le formule numerate al loro interno restano nel formulario.

Un lettore del formato 1.3 o 1.4 (content-core 0.8.0 o precedente) tratta un libro 1.5 che usa `:::solution` in due modi diversi, a seconda di come gli arriva:

- **Testo dei capitoli letto direttamente**, come i libri inclusi nel lettore: l'esempio resta un riquadro intero, con l'enunciato e la soluzione aperti uno dopo l'altro. Le righe `:::solution` e `:::` della soluzione compaiono come testo dentro l'esempio, e nessuna parte del testo va persa.
- **Pacchetto `.ptsb`**, aperto con `readPtsb` o `parsePtsbEntries`: il validatore di quel lettore segnala ogni `:::solution` come `Riga N: :::solution non ammesso dentro :::example` e il lettore rifiuta tutto il libro, senza mostrarne nessun capitolo.

Per questo un libro che usa `:::solution` si pubblica solo dopo che è uscito il lettore con content-core 0.9.0 o successivo.

---

## 5. Esercizi ed esami

File: `esercizi.md` e/o `esami.md`.

```markdown
---
type: esercizi
printable: true
---

:::exercise{id="E1.1" chapter="1" difficulty="facile"}
## Domanda
Testo della domanda…

:::hint
Suggerimento (opzionale). Può usare {{formula:1.1}}.
:::

:::solution
Soluzione passo passo.
:::
:::
```

| Attributo exercise | Valori |
|--------------------|--------|
| `id` | Univoco (`E1.1`, `X2024-1`, …) |
| `chapter` | Numero capitolo (badge) |
| `difficulty` | `facile`, `medio`, `difficile` |
| `type` | `esame` in `esami.md` |

`:::exercise{…}` sta a inizio riga, con gli attributi sulla stessa riga. `:::hint` e `:::solution` sono annidati dentro `:::exercise`. Domanda, suggerimento e soluzione possono contenere immagini, scritte come nei capitoli (`:::image{…}` e `:::` sulla riga dopo).

`:::hint` è facoltativo in entrambi i file. Il validatore avvisa se manca in `esercizi.md`, non in `esami.md`: le prove d'esame si esercitano come il giorno del compito, senza suggerimenti. `:::solution` mancante dà un avviso in entrambi.

---

## 6. Laboratorio (ide.json)

Array di snippet:

```json
[
  {
    "id": "ciao",
    "title": "Primo programma",
    "language": "python",
    "description": "Testo sopra l'editor",
    "code": "print('Ciao')"
  }
]
```

| `language` | Runtime nel viewer |
|------------|-------------------|
| `python` | Pyodide (self-hosted) |
| `matlab`, `octave`, `m` | Interprete didattico (sottoinsieme) |

---

## 7. Grafici (grafici.json)

### Tipo `function`

```json
{
  "id": "sinusoide",
  "title": "Curva di esempio",
  "type": "function",
  "config": {
    "functions": [{ "fn": "sin(x)", "label": "sin(x)" }],
    "xDomain": [0, 6.28],
    "yDomain": [-1.2, 1.2],
    "xLabel": "x",
    "yLabel": "y"
  }
}
```

`fn` usa variabile `x` e `^` per le potenze. Servono `config.functions` (almeno una voce, ciascuna con `fn` non vuoto) e `config.xDomain` (`[min, max]`, con `min` minore di `max`). `yDomain`, se c'è, ha la stessa forma, e `label`, `xLabel` e `yLabel` sono stringhe. Se manca qualcosa il validatore dà un avviso e il lettore non disegna quel grafico.

### Tipo `plotly`

Configurazione `data` + `layout` Plotly nativa (barre, scatter, ecc.). `config.data` contiene almeno una traccia e `layout`, se c'è, è un oggetto. Altrimenti il validatore dà un avviso.

---

## 8. Creare uno smartbook

1. `mkdir -p src/content/mio-libro/chapters`
2. Scrivi `smartbook.json` e almeno un capitolo `.md`
3. Aggiungi file ausiliari (`esercizi.md` vuoto, `ide.json` → `[]`, …) se le sezioni sono abilitate
4. `npm run dev` nel viewer — la cartella viene scoperta automaticamente (`import.meta.glob`)
5. Opzionale: `npm run pack:ptsb` — vedi [ptsb.md](https://github.com/SuperTost100/politost-smartbook/blob/main/docs/ptsb.md)

L’URL usa `id` in `smartbook.json`, non il nome cartella.

---

## 9. Validazione

```bash
cd politost-smartbook
npm run validate:chapter -- \
  --file src/content/esempio/chapters/02-nel-libro.md \
  --chapter-number 2
```

Il validatore è `validateChapter` / `validateBundle` in content-core (`packages/content-core/src/validateChapter.ts`). Tra gli errori:

- paragrafi senza `## pN |`, formule con `id` incoerente, blocchi `:::` non chiusi;
- un frontmatter che contiene un `## pN |` o un blocco `:::`: la riga di chiusura non era un `---` da solo, e il parser perderebbe il testo fino al `---` successivo;
- blocchi come `:::theorem` con apertura o attributi non validi, `id` malformato o ripetuto fra blocchi con lo stesso nome, `kind` sbagliato, corpo vuoto, annidati fra loro o con `:::exercise`, `:::hint`, `:::solution` (tranne il `:::solution` finale di un esempio), oppure dentro `esercizi.md` o `esami.md`;
- un `:::solution` in un esempio con attributi o altro testo sulle righe di apertura e chiusura, non in fondo, ripetuto o con il corpo vuoto, e un esempio con `:::solution` ma senza enunciato prima;
- nel profilo `ship`, un libro con `:::solution` negli esempi che dichiara una `specVersion` precedente alla 1.5 o nessuna: un lettore più vecchio lo elencherebbe e poi rifiuterebbe il pacchetto. Nel profilo `dev` è un avviso;
- immagini senza `alt`, senza il `:::` di chiusura, fuori da `assets/` o mancanti nel pacchetto, e file `.svg` che possono eseguire script o caricare risorse esterne (vedi [Immagini](#immagini));
- formule che KaTeX non sa leggere, scritte fra `$…$`, `$$…$$`, `\(…\)` o `\[…\]`: il validatore trova le formule come il lettore;
- capitoli elencati in `smartbook.json` ma assenti, `id` non valido, metadati 1.1 con forma sbagliata;
- **markup del generatore** in un capitolo, in `esercizi.md` o in `esami.md`: tag rimasti dall'output di un modello, come `</markdown>`, `</invoke>`, `<parameter name="…">`, `<function_calls>`, `antml:*`, `tool_use`, `tool_result`. È un errore in tutti i profili (`dev` e `ship`). Chi produce i file deve toglierli prima di esportare.

Danno un avviso, in entrambi i profili: testo prima del primo `## pN |` (il parser lo mette in p1), nei blocchi un attributo sconosciuto, un `id` su `:::proof` o un corpo che comincia con l'etichetta in grassetto, un libro con blocchi che dichiara una `specVersion` precedente alla 1.3 o nessuna, link `ref:chapter/N#pM` verso un paragrafo che non esiste, `sections` incompleto, capitoli senza `id` o con `id` che non è uno slug, grafici senza la `config` descritta in [Grafici](#7-grafici-graficijson), e negli esercizi `chapter` sconosciuto, riferimenti senza destinazione e LaTeX non valido. Codice inline e blocchi di codice sono esclusi dai controlli su `**` e LaTeX.

Il profilo `dev` riporta come avvisi molti controlli che `ship` tratta come errori. Il markup del generatore è un errore in entrambi. L'elenco completo è nei test di content-core.

`ptsb-pack validate` e `ptsb-pack pack` rifiutano lo stesso markup del generatore e le immagini mancanti. Il builder invoca il validatore di content-core dopo la generazione.

---

## 10. Convenzioni

- Formule: `id="capitolo.progressivo"` allineato a `chapters[].number`
- Blocchi: `id` con il numero che il libro mostra, numerato per nome di blocco
- Paragrafi: `p1`, `p2`, … senza salti logici
- Esercizi: `E<cap>.<n>`; esami: `X<anno>-<n>`
- Delimitatori `:::` su righe dedicate
- Fine riga LF. CRLF (Windows) è accettato
- Una riga vuota tra paragrafi di testo

---

## 11. Limitazioni

| Area | Limite |
|------|--------|
| Markdown | No tabelle, no HTML (il testo `<…>` resta testo), no codice rientrato. Immagini solo con `:::image` e solo da `assets/` |
| Python | No import numpy/matplotlib preconfigurati negli snippet |
| MATLAB | Sottoinsieme didattico (no `for`, matrici, funzioni utente) |
| i18n contenuti | Nessuna — l’UI viewer è in italiano |

Per limiti del viewer (upload, DRM, stampa): [reader.md](https://github.com/SuperTost100/politost-smartbook/blob/main/docs/reader.md).

---

## 12. Stampa

Il contenuto decide solo **cosa** si può stampare: `chapters[].printable` in `smartbook.json` e `printable: true` nel frontmatter di `esercizi.md` / `esami.md`. Laboratorio e grafici non si stampano.

Come il reader impagina la stampa (foglio A4 unico, intestazioni e numeri di pagina nei margini `@page`, inchiostro su bianco) è un dettaglio del reader, non del formato: vedi [Print.md](https://github.com/SuperTost100/politost-smartbook/blob/main/docs/Print.md). Nella stampa suggerimenti e soluzioni sono sempre visibili e i link interni stampano la destinazione (`§1.6`, `(2.3)`).
