<script lang="ts">
  import type { ServerPairingCode } from "$lib/device/server-setup";
  import { qrImageSource } from "../qr-image";

  let { code }: { code: ServerPairingCode } = $props();

  const validUntil = $derived(
    new Date(code.expiresAt).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }),
  );
</script>

<div class="flex flex-wrap items-center gap-5">
  <!-- The server's SVG is the source of an image, never page markup (qr-image.test.ts). White: the code must be scannable on the dark theme, too. -->
  <img
    src={qrImageSource(code.qrSvg)}
    alt="QR-Code zum Koppeln des Handys mit dem Zettel Server"
    class="size-60 shrink-0 rounded-lg bg-white p-3"
  />
  <div class="min-w-0 flex-1 basis-72 space-y-1 text-sm">
    <p class="text-muted-foreground">Öffne Zettel auf dem Handy und scanne den Code. Oder tippe diesen Code ein:</p>
    <p class="font-mono text-2xl font-bold tracking-wider">{code.code}</p>
    <p class="text-[13px] text-muted-foreground">Gilt einmal und bis {validUntil} Uhr. Das Handy braucht dafür das WLAN, in dem dieser PC ist.</p>
    <p class="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">Adresse des Servers: <code>{code.address}</code></p>
  </div>
</div>
