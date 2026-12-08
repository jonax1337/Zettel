<script lang="ts">
  import { Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import Field from "$lib/ui/Field.svelte";
  import Input from "$lib/ui/Input.svelte";
  import Segmented from "$lib/ui/Segmented.svelte";
  import StatusBadge from "$lib/ui/StatusBadge.svelte";
  import type { StatusTable } from "$lib/ui/status-meta";
  import { errorMessage } from "$lib/utils/error-message";
  import type { IssuedCode, Role } from "../contract";
  import { countdown, formatTime } from "../format";
  import { qrImageSource } from "../qr";
  import CopyButton from "./CopyButton.svelte";
  import Notice from "./Notice.svelte";

  type Props = {
    issue: (role: Role) => Promise<IssuedCode>;
    /** The admin page's one filled button creates the code; in the setup the step's own button is the filled one. */
    primary?: boolean;
    onIssued?: (role: Role) => void;
  };
  let { issue, primary = false, onIssued }: Props = $props();

  const KINDS = [
    { value: "phone", label: "Handy" },
    { value: "desktop", label: "Desktop-App" },
  ];
  const VALIDITY: StatusTable<"valid" | "expired"> = {
    valid: { label: "Gültig", variant: "paid" },
    expired: { label: "Abgelaufen", variant: "late" },
  };
  const HINTS: Record<Role, string> = {
    phone: "Scanne den QR-Code in der Zettel-App auf dem Handy: Einstellungen, Zettel Server koppeln.",
    desktop: "Kopiere den Link und füge ihn in der Desktop-App unter Einstellungen → Zettel Server ein.",
  };

  let role = $state<Role>("phone");
  let issued = $state<Partial<Record<Role, IssuedCode>>>({});
  let busy = $state(false);
  let problem = $state<string | null>(null);
  let now = $state(new Date());

  $effect(() => {
    const id = setInterval(() => (now = new Date()), 1000);
    return () => clearInterval(id);
  });

  const current = $derived(issued[role]);
  const remaining = $derived(current ? countdown(current.expiresAt, now) : null);
  const action = $derived(current ? (role === "phone" ? "Neuen QR-Code erzeugen" : "Neuen Link erzeugen") : role === "phone" ? "QR-Code erzeugen" : "Link erzeugen");

  async function generate() {
    busy = true;
    problem = null;
    try {
      issued[role] = await issue(role);
      onIssued?.(role);
    } catch (e) {
      problem = errorMessage(e);
    } finally {
      busy = false;
    }
  }
</script>

<div class="space-y-4">
  <Field label="Art des Geräts" hint={HINTS[role]}>
    <Segmented bind:value={() => role, (value) => (role = value as Role)} items={KINDS} ariaLabel="Art des Geräts" />
  </Field>

  <div class="flex flex-wrap items-center gap-3">
    <Button type="button" variant={primary ? "default" : "outline"} disabled={busy} onclick={generate}>
      {#if busy}<Loader2 class="size-4 animate-spin" />Erzeuge…{:else}{action}{/if}
    </Button>
    <span class="text-[13px] text-muted-foreground">Ein Code gilt zehn Minuten und genau einmal.</span>
  </div>

  {#if problem}<Notice tone="bad">{problem}</Notice>{/if}

  {#if current}
    <div class={["animate-enter grid items-start gap-6 border-t pt-5", role === "phone" && "sm:grid-cols-[auto_minmax(0,1fr)]"]}>
      {#if role === "phone"}
        <div class="w-fit rounded-xl border bg-white p-3">
          <img src={qrImageSource(current.qrSvg)} alt="QR-Code zum Koppeln des Handys" width="240" height="240" class="block size-60 max-w-full" />
        </div>
      {/if}
      <dl class="min-w-0 space-y-3 text-sm">
        {#if role === "phone"}
          <div>
            <dt class="text-[13px] text-muted-foreground">Code</dt>
            <dd class="font-display text-2xl font-extrabold tracking-wider tabular-nums">{current.code}</dd>
          </div>
        {:else}
          <div>
            <dt class="mb-1.5 text-[13px] text-muted-foreground"><label for="pairing-link">Kopplungslink</label></dt>
            <dd class="flex items-center gap-2">
              <Input id="pairing-link" value={current.link} readonly onfocus={(e: FocusEvent) => (e.currentTarget as HTMLInputElement).select()} class="mono min-w-0 flex-1" />
              <CopyButton text={current.link} ariaLabel="Kopplungslink kopieren" />
            </dd>
          </div>
        {/if}
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <dt class="text-[13px] text-muted-foreground">Gültig bis</dt>
          <dd class="flex items-center gap-2 font-semibold">
            {formatTime(current.expiresAt)} Uhr
            <StatusBadge status={remaining ? "valid" : "expired"} table={VALIDITY} />
            {#if remaining}<span class="font-normal text-muted-foreground tabular-nums" aria-label="noch {remaining} Minuten">noch {remaining}</span>{/if}
          </dd>
        </div>
        <div class="flex flex-wrap gap-x-3 gap-y-1">
          <dt class="text-[13px] text-muted-foreground">Adresse im Code</dt>
          <dd class="mono">{current.address}</dd>
        </div>
      </dl>
    </div>
  {/if}
</div>
