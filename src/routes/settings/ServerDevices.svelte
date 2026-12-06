<script lang="ts">
  import { onMount } from "svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, FormSection, StatusBadge, toast } from "$lib/ui";
  import { coreServerDevices, setServerDeviceLocked, type ServerDevice } from "$lib/device/core-server";
  import { DEVICE_STATUS, deviceRows } from "./server-devices";

  type Props = {
    /** This app's own entry in the list. */
    ownId: string | null;
  };
  let { ownId }: Props = $props();

  let devices = $state<ServerDevice[] | null>(null);
  let error = $state<string | null>(null);
  let busyId = $state<string | null>(null);

  const rows = $derived(devices ? deviceRows(devices, ownId) : []);

  async function load() {
    error = null;
    try {
      devices = await coreServerDevices();
    } catch (e) {
      error = errorMessage(e);
    }
  }

  onMount(load);

  async function setLocked(device: ServerDevice, locked: boolean) {
    busyId = device.id;
    try {
      const updated = await setServerDeviceLocked(device.id, locked);
      devices = devices?.map((d) => (d.id === updated.id ? updated : d)) ?? null;
      toast.success(locked ? "Gerät gesperrt" : "Gerät entsperrt", updated.name);
    } catch (e) {
      toast.error(locked ? "Gerät konnte nicht gesperrt werden" : "Gerät konnte nicht entsperrt werden", errorMessage(e));
    } finally {
      busyId = null;
    }
  }
</script>

<FormSection
  level={3}
  title="Geräte am Zettel Server"
  description="Ein gesperrtes Gerät kommt nicht mehr an die Daten und muss neu koppeln oder entsperrt werden. Dieses Gerät lässt sich hier nicht sperren."
>
  {#snippet actions()}
    <Button type="button" variant="outline" size="sm" onclick={load}>Aktualisieren</Button>
  {/snippet}

  {#if error}
    <p class="text-sm text-destructive">{error}</p>
  {:else if devices === null}
    <p class="text-sm text-muted-foreground">Lade Geräte…</p>
  {:else}
    <table class="data-list">
      <thead>
        <tr>
          <th>Gerät</th>
          <th>Rolle</th>
          <th>Plattform</th>
          <th>Zuletzt gesehen</th>
          <th>Status</th>
          <th><span class="sr-only">Aktionen</span></th>
        </tr>
      </thead>
      <tbody>
        {#each rows as row (row.device.id)}
          <tr>
            <td class="font-semibold">
              {row.device.name}
              {#if row.own}<span class="ml-1 text-xs font-normal text-muted-foreground">· dieses Gerät</span>{/if}
            </td>
            <td>{row.roleLabel}</td>
            <td>{row.device.platform}</td>
            <td class="whitespace-nowrap">{row.lastSeen}</td>
            <td><StatusBadge status={row.device.locked ? "locked" : "active"} table={DEVICE_STATUS} /></td>
            <td class="text-right">
              {#if row.action}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busyId !== null}
                  onclick={() => setLocked(row.device, row.action === "lock")}
                >
                  {row.action === "lock" ? "Sperren" : "Entsperren"}
                </Button>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</FormSection>
