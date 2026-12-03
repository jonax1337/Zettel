# Icons

Die App bezieht alle Icons aus `$lib/brand-icons`. Die Formen stammen aus [Phosphor Icons](https://phosphoricons.com) (`@phosphor-icons/core`, MIT); die Exportnamen sind die bisherigen, damit kein Import in der App wechselt.

```svelte
<script lang="ts">
  import { FileText, Plus, Search } from "$lib/brand-icons";
</script>

<FileText class="size-5" />
<Plus size={20} />
<Search size={24} color="currentColor" aria-label="Suchen" />
<item.icon class="size-4" filled={active} />
```

Unterstützt werden die SVG-Eigenschaften sowie `size`, `color`, `filled`, `class`, `style`, Ereignisse, ARIA-Attribute, `title` und Svelte-`children`. Standard ist das Gewicht `regular`. `filled` zeichnet das Gewicht `fill` und ist für aktive Zustände gedacht (aktiver Eintrag der Seitenleiste, gewählte Option); die Komponente, die den Zustand kennt, setzt die Prop. Phosphor zeichnet Linien als Flächen, eine Strichstärke lässt sich deshalb nicht einstellen. Die Icons erben die Textfarbe. Dekorative Icons sind für Screenreader ausgeblendet, mit Beschriftung werden sie als Grafik ausgegeben.

`nodes.ts` wird erzeugt, nicht bearbeitet:

```
node scripts/gen-brand-icons.mjs          # nach Änderung am Mapping oder Phosphor-Update
node scripts/gen-brand-icons.mjs --check  # prüft, dass nodes.ts aktuell ist
```

Der Generator bricht ab, wenn das Mapping nicht genau die Exporte abdeckt, zwei Exporte dasselbe Glyph nutzen oder einem Glyph das Gewicht `fill` fehlt. Ein neues Icon braucht drei Stellen: eine Zeile im Mapping `PHOSPHOR_BY_EXPORT` des Skripts, eine Komponente `<Name>.svelte` nach dem Muster der vorhandenen und den Export in `index.ts`.
