<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { onMount } from "svelte";
  import { writeDatabaseCopy } from "$lib/db/database-copy";
  import {
    addTenant,
    chooseTenantDatabase,
    isSandboxActive,
    listTenants,
    relocateActiveTenant,
    removeTenant as forgetTenant,
    setActiveTenant,
    type DatabaseChoice,
    type TenantEntry,
  } from "$lib/device/data-set";
  import { loadSettings } from "$lib/db/queries";
  import { relaunchApp, relaunchOrTakeBack } from "$lib/device/relaunch";
  import { version as appVersion } from "../../../package.json";
  import {
    Button,
    Input,
    Label,
    Dialog,
    DropdownMenu,
    DropdownItem,
    DropdownSeparator,
    toast,
  } from "$lib/ui";
  import {
    ChevronsUpDown,
    Check,
    Plus,
    Trash2,
    Database,
    FolderOpen,
    FilePlus2,
    Upload,
  } from "$lib/brand-icons";

  const DEFAULT_TENANT_ID = "default";

  let tenants = $state<TenantEntry[]>([]);
  let companyName = $state("");
  let manageOpen = $state(false);
  let busy = $state(false);
  // The open DB is the sandbox DB, so moving or switching would mix sandbox
  // data into a real tenant.
  let sandbox = $state(false);
  const actionsLocked = $derived(busy || sandbox);

  let newLabel = $state("");
  let newPath = $state("");

  const current = $derived(tenants.find((t) => t.current) ?? null);
  const currentName = $derived(current ? tenantDisplayName(current) : "Standard");

  function slugify(s: string): string {
    const map: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };
    const base = s
      .trim()
      .toLowerCase()
      .replace(/[äöüß]/g, (m) => map[m] ?? m)
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return base || "zettel";
  }

  async function loadTenants() {
    try {
      tenants = await listTenants();
    } catch (e) {
      tenants = [];
      toast.error("Mandanten konnten nicht geladen werden", errorMessage(e));
    }
  }

  onMount(async () => {
    sandbox = await isSandboxActive();
    await loadTenants();
    try {
      companyName = (await loadSettings()).companyName ?? "";
    } catch (e) {
      console.error("Loading the company name failed", e);
    }
  });

  // The default tenant has no label of its own; the company name stands in for it.
  function tenantDisplayName(t: TenantEntry): string {
    return t.id === DEFAULT_TENANT_ID ? companyName || t.label : t.label;
  }

  // This run stays on the data set it started with (Rust fixed it), whatever the restart does. When the restart fails,
  // `undo` takes the choice back, so no later start opens a tenant this run only seemed to switch to.
  async function changeTenantAndRelaunch(
    failureTitle: string,
    change: () => Promise<unknown>,
    undo: (() => Promise<unknown>) | null,
  ) {
    busy = true;
    try {
      await change();
    } catch (e) {
      toast.error(failureTitle, errorMessage(e));
      busy = false;
      return;
    }
    const failed = undo
      ? await relaunchOrTakeBack(undo)
      : await relaunchApp().then(
          () => null,
          (error: unknown) => ({ error, takenBack: false }),
        );
    if (!failed) return;
    const kept = !undo
      ? "Starte Zettel neu, bevor du weiterarbeitest: Der Mandant zeigt schon auf die Kopie."
      : failed.takenBack
        ? "Zettel bleibt beim geöffneten Mandanten."
        : "Zettel bleibt bis zum nächsten Start beim geöffneten Mandanten.";
    toast.error("Neustart fehlgeschlagen", `${errorMessage(failed.error)} ${kept}`);
    await loadTenants();
    busy = false;
  }

  const takeBackChoice = (open: TenantEntry | null) => () => setActiveTenant(open?.id ?? DEFAULT_TENANT_ID);

  async function switchTenant(id: string) {
    if (actionsLocked) return;
    const target = tenants.find((t) => t.id === id);
    if (!target || target.current) return;
    await changeTenantAndRelaunch("Wechsel fehlgeschlagen", () => setActiveTenant(id), takeBackChoice(current));
  }

  // The dialog is Rust's: `add_tenant` takes only a database the user chose in it.
  async function chooseDatabase(choice: DatabaseChoice) {
    try {
      const path = await chooseTenantDatabase(choice, choice === "new" ? `${slugify(newLabel || companyName)}.db` : null);
      if (path) newPath = path;
    } catch (e) {
      toast.error("Datenbank nicht übernommen", errorMessage(e));
    }
  }

  async function addAndSwitch() {
    if (actionsLocked || !newLabel.trim() || !newPath) return;
    await changeTenantAndRelaunch(
      "Mandant konnte nicht angelegt werden",
      async () => {
        const id = await addTenant(newLabel.trim(), newPath);
        await setActiveTenant(id);
      },
      takeBackChoice(current),
    );
  }

  // Move the *active* DB to a new location (e.g. a cloud folder). Uses
  // VACUUM INTO for a consistent copy of the open DB; the old local file
  // stays behind as a backup. The copy goes only to a place chosen as a new
  // database in Rust's dialog (`local_db.rs`).
  async function moveToCloud(t: TenantEntry) {
    if (actionsLocked || !t.current) return;
    const label = tenantDisplayName(t);
    let dest: string | null;
    try {
      dest = await chooseTenantDatabase("new", `${slugify(label)}.db`);
    } catch (e) {
      toast.error("Verschieben fehlgeschlagen", errorMessage(e));
      return;
    }
    if (!dest) return;
    await changeTenantAndRelaunch(
      "Verschieben fehlgeschlagen",
      async () => {
        await writeDatabaseCopy(dest);
        await relocateActiveTenant(dest, label);
      },
      null,
    );
  }

  async function removeTenant(id: string) {
    if (actionsLocked) return;
    try {
      await forgetTenant(id);
      await loadTenants();
      toast.success("Mandant entfernt", "Die DB-Datei selbst bleibt erhalten.");
    } catch (e) {
      toast.error("Entfernen fehlgeschlagen", errorMessage(e));
    }
  }

  function openManage() {
    newLabel = "";
    newPath = "";
    manageOpen = true;
  }
</script>

<DropdownMenu
  align="start"
  side="top"
  class="w-56"
  triggerClass="flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sidebar-foreground transition-colors hover:bg-sidebar-hover"
>
  {#snippet trigger()}
    <span
      class="grid size-6 shrink-0 place-items-center rounded-[7px] bg-coral font-display text-[11px] font-extrabold text-[#241f23]"
      aria-hidden="true"
    >
      {currentName.charAt(0).toUpperCase()}
    </span>
    <span class="min-w-0 flex-1" title={current?.path || "Lokale Datenbank"}>
      <b class="line-clamp-2 block text-[13px] leading-tight font-bold break-words">{currentName}</b>
      <small class="block text-[11px] leading-tight text-sidebar-muted">Mandant</small>
    </span>
    <ChevronsUpDown class="size-4 shrink-0 text-sidebar-muted" />
  {/snippet}

  <div class="px-2 py-1.5 text-[11.5px] font-bold text-muted-foreground">Mandanten</div>
  {#each tenants as t (t.id)}
    <DropdownItem onSelect={() => switchTenant(t.id)} disabled={sandbox && !t.current}>
      <span class="min-w-0 flex-1 truncate">{t.label}</span>
      {#if t.current}
        <Check class="ml-auto size-4 shrink-0 text-primary" />
      {/if}
    </DropdownItem>
  {/each}
  <DropdownItem onSelect={openManage}>
    <Plus class="size-4" />
    <span>Mandanten verwalten…</span>
  </DropdownItem>

  <DropdownSeparator />
  <div class="px-2 py-1 text-xs text-muted-foreground">v{appVersion} · MIT</div>
</DropdownMenu>

<Dialog
  bind:open={manageOpen}
  title="Mandanten"
  description="Mehrere getrennte Datenbanken — z. B. pro Mandant. Lege die DB-Datei in einem Cloud-Ordner (OneDrive o. ä.) ab, um sie geräteübergreifend zu nutzen. Wichtig: nicht gleichzeitig auf zwei Geräten öffnen."
>
  <div class="min-w-0 space-y-4">
    {#if sandbox}
      <p class="rounded-lg bg-status-warn-bg px-3 py-2 text-sm text-status-warn">
        Die Sandbox ist aktiv. Mandanten lassen sich erst wieder wechseln, verschieben, anlegen oder
        entfernen, wenn du die Sandbox verlassen hast (Einstellungen → Daten und Backup).
      </p>
    {/if}
    <div class="space-y-1">
      {#each tenants as t (t.id)}
        <div class="flex items-center gap-2 rounded-lg bg-surface px-3 py-2">
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm font-medium">
              {t.label}
              {#if t.current}
                <span class="ml-1 text-xs font-normal text-muted-foreground">· aktiv</span>
              {/if}
            </div>
            <div
              class="truncate text-xs text-muted-foreground font-mono"
              title={t.path || "Lokale Standard-Datenbank"}
            >
              {t.path || "Lokale Standard-Datenbank"}
            </div>
          </div>
          {#if t.current}
            <Button variant="outline" size="sm" disabled={actionsLocked} onclick={() => moveToCloud(t)} title="Datenbank an einen neuen Ort verschieben (z. B. OneDrive)">
              <Upload class="size-4" /> Verschieben…
            </Button>
          {:else}
            <Button variant="outline" size="sm" disabled={actionsLocked} onclick={() => switchTenant(t.id)}>
              Wechseln
            </Button>
          {/if}
          {#if t.id !== DEFAULT_TENANT_ID && !t.current}
            <button
              type="button"
              onclick={() => removeTenant(t.id)}
              disabled={actionsLocked}
              class="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors disabled:pointer-events-none disabled:opacity-50"
              title="Mandant entfernen (Datei bleibt erhalten)"
              aria-label="Mandant entfernen"
            >
              <Trash2 class="size-4" />
            </button>
          {/if}
        </div>
      {/each}
    </div>

    <p class="text-xs text-muted-foreground">
      Beim Verschieben bleibt die bisherige lokale Datei als Sicherung erhalten.
    </p>

    <div class="space-y-3 rounded-lg bg-surface p-4">
      <div class="flex items-center gap-2 text-sm font-bold">
        <Database class="size-4" /> Neuen Mandanten hinzufügen
      </div>
      <div class="space-y-1.5">
        <Label>Bezeichnung</Label>
        <Input bind:value={newLabel} placeholder="z. B. Firma A" />
      </div>
      <div class="space-y-1.5">
        <Label>Datenbank-Datei</Label>
        {#if newPath}
          <div class="truncate text-xs text-muted-foreground font-mono" title={newPath}>{newPath}</div>
        {/if}
        <div class="flex gap-2">
          <Button variant="outline" size="sm" onclick={() => chooseDatabase("new")}>
            <FilePlus2 class="size-4" /> Neue DB anlegen…
          </Button>
          <Button variant="outline" size="sm" onclick={() => chooseDatabase("existing")}>
            <FolderOpen class="size-4" /> Vorhandene wählen…
          </Button>
        </div>
        <p class="text-xs text-muted-foreground">
          Der Dateiname wird aus der Bezeichnung vorgeschlagen.
        </p>
      </div>
    </div>
  </div>

  {#snippet footer()}
    <Button variant="ghost" onclick={() => (manageOpen = false)}>Schließen</Button>
    <Button disabled={actionsLocked || !newLabel.trim() || !newPath} onclick={addAndSwitch}>
      Hinzufügen & wechseln
    </Button>
  {/snippet}
</Dialog>
