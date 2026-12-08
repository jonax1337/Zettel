<script lang="ts">
  import { onMount, tick } from "svelte";
  import Button from "$lib/ui/Button.svelte";
  import ConfirmDialog from "$lib/ui/ConfirmDialog.svelte";
  import Dialog from "$lib/ui/Dialog.svelte";
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import Field from "$lib/ui/Field.svelte";
  import { focusFirstInvalid } from "$lib/ui/field-a11y";
  import Input from "$lib/ui/Input.svelte";
  import AdminPageHeader from "../../ui/AdminPageHeader.svelte";
  import StatusBadge from "$lib/ui/StatusBadge.svelte";
  import { toast } from "$lib/ui/toast.svelte";
  import { push } from "svelte-spa-router";
  import { errorMessage } from "$lib/utils/error-message";
  import type { DeviceInfo } from "../../contract";
  import { createLoader } from "../../loader.svelte";
  import ListSummary from "../../ui/ListSummary.svelte";
  import LoadBoundary from "../../ui/LoadBoundary.svelte";
  import { DEVICE_STATUS, deviceRows, deviceSummary } from "../admin-state";
  import { adminApi } from "../session.svelte";
  import DeviceMenu from "./DeviceMenu.svelte";

  const NAME_MAX_LENGTH = 64;
  const devices = createLoader(adminApi.devices);
  onMount(devices.load);

  const now = new Date();
  let renaming = $state<DeviceInfo | null>(null);
  let newName = $state("");
  let nameProblem = $state<string | null>(null);
  let renameBusy = $state(false);
  let removing = $state<DeviceInfo | null>(null);
  let renameForm = $state<HTMLFormElement>();

  const replace = (updated: DeviceInfo) => (devices.data = devices.data?.map((d) => (d.id === updated.id ? updated : d)) ?? null);

  function askRename(device: DeviceInfo) {
    renaming = device;
    newName = device.name;
    nameProblem = null;
  }

  async function rename(event: SubmitEvent) {
    event.preventDefault();
    const device = renaming!;
    nameProblem = newName.trim() === "" ? "Gib dem Gerät einen Namen." : null;
    if (nameProblem) {
      await tick();
      return void focusFirstInvalid(renameForm!);
    }
    renameBusy = true;
    try {
      replace((await adminApi.renameDevice(device.id, newName.trim())).device);
      renaming = null;
      toast.success("Gerät umbenannt", newName.trim());
    } catch (e) {
      nameProblem = errorMessage(e);
      await tick();
      focusFirstInvalid(renameForm!);
    } finally {
      renameBusy = false;
    }
  }

  /** Locking is undone with one click, so it needs no question; unlocking likewise. */
  async function toggleLock(device: DeviceInfo) {
    const lock = !device.locked;
    try {
      const { device: updated } = lock ? await adminApi.lockDevice(device.id) : await adminApi.unlockDevice(device.id);
      replace(updated);
      if (lock) toast.action(`Gerät gesperrt: ${updated.name}`, { label: "Rückgängig", onClick: () => toggleLock(updated) });
      else toast.success("Gerät entsperrt", updated.name);
    } catch (e) {
      toast.error(lock ? "Gerät konnte nicht gesperrt werden" : "Gerät konnte nicht entsperrt werden", errorMessage(e));
    }
  }

  async function remove() {
    const device = removing!;
    try {
      await adminApi.removeDevice(device.id);
      devices.data = devices.data?.filter((d) => d.id !== device.id) ?? null;
      toast.success("Gerät entfernt", device.name);
    } catch (e) {
      toast.error("Gerät konnte nicht entfernt werden", errorMessage(e));
    }
  }
</script>

<AdminPageHeader title="Geräte" subtitle="Gekoppelte Handys und Desktop-Apps. Ein gesperrtes Gerät kommt nicht mehr an die Daten.">
  {#snippet actions()}
    {#if devices.data && devices.data.length > 0}<Button href="/pair">Gerät koppeln</Button>{/if}
  {/snippet}
</AdminPageHeader>

<LoadBoundary loader={devices} what="Die Geräte">
  {#snippet children(list)}
    {#if list.length === 0}
      <EmptyState message="Noch kein Gerät gekoppelt. Koppele ein Handy oder eine Desktop-App, dann erscheint es hier." actionLabel="Gerät koppeln" onAction={() => push("/pair")} />
    {:else}
      {@const rows = deviceRows(list, now)}
      <table class="data-list hidden md:table">
        <thead>
          <tr><th>Name</th><th>Rolle</th><th>Plattform</th><th>Gekoppelt</th><th>Zuletzt gesehen</th><th>Zustand</th><th><span class="sr-only">Aktionen</span></th></tr>
        </thead>
        <tbody>
          {#each rows as row (row.device.id)}
            <tr>
              <td class="max-w-[16rem] font-semibold [overflow-wrap:anywhere]">{row.device.name}</td>
              <td>{row.roleLabel}</td>
              <td>{row.device.platform}</td>
              <td class="whitespace-nowrap tabular-nums">{row.created}</td>
              <td class="whitespace-nowrap">{row.lastSeen}</td>
              <td><StatusBadge status={row.status} table={DEVICE_STATUS} /></td>
              <td class="text-right">
                <DeviceMenu device={row.device} onRename={() => askRename(row.device)} onToggleLock={() => toggleLock(row.device)} onRemove={() => (removing = row.device)} />
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
      <ul class="divide-y border-y md:hidden">
        {#each rows as row (row.device.id)}
          <li class="flex items-start gap-2 py-3">
            <div class="min-w-0 flex-1 space-y-1 text-sm">
              <p class="font-semibold [overflow-wrap:anywhere]">{row.device.name}</p>
              <p class="text-muted-foreground">{row.roleLabel} · {row.device.platform}</p>
              <p class="text-[13px] text-muted-foreground">Zuletzt gesehen: {row.lastSeen}</p>
              <StatusBadge status={row.status} table={DEVICE_STATUS} />
            </div>
            <DeviceMenu device={row.device} onRename={() => askRename(row.device)} onToggleLock={() => toggleLock(row.device)} onRemove={() => (removing = row.device)} />
          </li>
        {/each}
      </ul>
      <ListSummary segments={deviceSummary(list)} />
    {/if}
  {/snippet}
</LoadBoundary>

<Dialog bind:open={() => renaming !== null, (open) => !open && (renaming = null)} title="Gerät umbenennen" description="Der Name erscheint in dieser Liste und im Protokoll.">
  <form bind:this={renameForm} onsubmit={rename} novalidate class="grid gap-4">
    <Field label="Name des Geräts" required error={nameProblem}>
      <Input name="device-name" autocomplete="off" maxlength={NAME_MAX_LENGTH} bind:value={newName} />
    </Field>
    <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Button type="button" variant="outline" onclick={() => (renaming = null)}>Abbrechen</Button>
      <Button type="submit" disabled={renameBusy}>{renameBusy ? "Speichere…" : "Speichern"}</Button>
    </div>
  </form>
</Dialog>

<ConfirmDialog
  bind:open={() => removing !== null, (open) => !open && (removing = null)}
  title={`Gerät „${removing?.name ?? ""}“ entfernen?`}
  description="Das Gerät verliert sofort den Zugriff auf die Daten. Um es wieder zu nutzen, musst du es neu koppeln."
  confirmLabel="Gerät entfernen"
  cancelLabel="Behalten"
  destructive
  onConfirm={remove}
/>
