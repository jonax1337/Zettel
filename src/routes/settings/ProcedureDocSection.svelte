<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, toast, FormSection } from "$lib/ui";
  import { FileText } from "$lib/brand-icons";
  import { loadProcedureDoc } from "$lib/reports/procedure-doc-load";
  import { isSandboxActive } from "$lib/device/data-set";
  import { toIsoDate, nowUnix } from "$lib/utils/date";
  import { saveTextFileWithDialog } from "../parts/reports/save-text-file";

  let exporting = $state(false);

  async function generate() {
    exporting = true;
    try {
      const saved = await saveTextFileWithDialog({
        defaultPath: `Zettel_Verfahrensdokumentation_${toIsoDate(nowUnix())}.md`,
        filterName: "Markdown",
        extension: "md",
        content: await loadProcedureDoc(new Date(), await isSandboxActive()),
      });
      if (saved) toast.success("Verfahrensdokumentation gespeichert");
    } catch (e) {
      toast.error("Verfahrensdokumentation nicht gespeichert", errorMessage(e));
    } finally {
      exporting = false;
    }
  }
</script>

<FormSection level={3}
  title="Verfahrensdokumentation"
  description="Die GoBD verlangen eine Beschreibung, wie du Belege erfasst, aufbewahrst und sicherst. Zettel erzeugt sie als Markdown-Datei und trägt ein, was es aus Einstellungen und Daten kennt; was es nicht wissen kann, steht in [eckigen Klammern] zum Ausfüllen. Jedes Jahresarchiv enthält eine neu erzeugte, vorausgefüllte Fassung vom Tag der Archiverstellung; die ergänzte und unterschriebene Fassung bewahrst du gesondert auf."
>
  <Button type="button" variant="outline" onclick={generate} disabled={exporting}>
    <FileText /> {exporting ? "Erzeuge…" : "Verfahrensdokumentation erzeugen"}
  </Button>
</FormSection>
