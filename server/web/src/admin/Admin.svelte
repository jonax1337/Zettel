<script lang="ts">
  import { Button, ConfirmDialog, Dialog, DropdownItem, DropdownMenu, EmptyState, Field, Input, MoreActionsTrigger, Segmented, Select, StatusBadge, Tabs, Toaster, toast, Stat, StatRow } from "$lib/ui";
  import { ArrowRight } from "$lib/brand-icons";

  let dialog = $state(false);
  let confirm = $state(false);
  let select = $state("a");
  let seg = $state("phone");
  const table = { active: { label: "Aktiv", variant: "paid" as const } };
  // A QR stand-in as a data: image.
  const qr = "data:image/svg+xml;base64," + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#fff"/><rect x="1" y="1" width="3" height="3"/></svg>');
</script>

<main class="p-8">
  <Tabs items={[{ href: "/", label: "Eins" }, { href: "/zwei", label: "Zwei" }]} active="/" />
  <StatRow><Stat label="Geräte" value="2" /><Stat label="Daten" value="1,2 GB" /></StatRow>
  <Button id="open-dialog" onclick={() => (dialog = true)}>Dialog <ArrowRight class="size-4" /></Button>
  <Button variant="outline" id="open-confirm" onclick={() => (confirm = true)}>Bestätigen</Button>
  <Button variant="outline" id="toast" onclick={() => toast.success("Gespeichert", "Details")}>Toast</Button>
  <Select items={[{ value: "a", label: "Eins" }, { value: "b", label: "Zwei" }]} bind:value={select} aria-label="Auswahl" id="select" />
  <Segmented bind:value={seg} items={[{ value: "phone", label: "Handy" }, { value: "desktop", label: "Desktop" }]} ariaLabel="Art" />
  <DropdownMenu triggerLabel="Aktionen" triggerClass="menu-trigger">
    {#snippet trigger()}<MoreActionsTrigger variant="ghost" />{/snippet}
    <DropdownItem>Umbenennen</DropdownItem>
    <DropdownItem destructive>Entfernen</DropdownItem>
  </DropdownMenu>
  <StatusBadge status="active" {table} />
  <Field label="Name"><Input value="x" /></Field>
  <img src={qr} alt="QR" width="120" height="120" />
  <EmptyState message="Noch nichts da." />
  <p class="font-display font-extrabold">Nunito 800 <span class="italic">kursiv</span></p>
</main>

<Dialog bind:open={dialog} title="Titel" description="Beschreibung"><p>Inhalt</p></Dialog>
<ConfirmDialog bind:open={confirm} title="Wirklich?" confirmLabel="Ja" onConfirm={() => {}} />
<Toaster />
