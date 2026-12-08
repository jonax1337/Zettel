<script lang="ts">
  import DropdownItem from "$lib/ui/DropdownItem.svelte";
  import DropdownMenu from "$lib/ui/DropdownMenu.svelte";
  import MoreActionsTrigger from "$lib/ui/MoreActionsTrigger.svelte";
  import type { DeviceInfo } from "../../contract";

  type Props = {
    device: DeviceInfo;
    onRename: () => void;
    onToggleLock: () => void;
    onRemove: () => void;
  };
  let { device, onRename, onToggleLock, onRemove }: Props = $props();
</script>

<DropdownMenu triggerLabel="Aktionen für {device.name}">
  {#snippet trigger()}<MoreActionsTrigger variant="ghost" label="Aktionen für {device.name}" />{/snippet}
  <DropdownItem onSelect={onRename}>Umbenennen</DropdownItem>
  <DropdownItem onSelect={onToggleLock}>{device.locked ? "Entsperren" : "Sperren"}</DropdownItem>
  <DropdownItem destructive onSelect={onRemove}>Entfernen</DropdownItem>
</DropdownMenu>
