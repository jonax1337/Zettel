<script lang="ts">
  import { SERVER_SETUP_UNSUPPORTED } from "$lib/device/server-install";
</script>

<div class="space-y-1.5 text-sm">
  <p class="font-semibold">{SERVER_SETUP_UNSUPPORTED}</p>
  <p class="text-muted-foreground">
    Unter macOS und Linux läuft der Zettel Server als Container (<code>docker-compose.yml</code>) oder aus dem Archiv. Beide geben beim ersten Start einen Link zur Einrichtung im Browser aus; die Anleitung steht unter „Einrichten“ in <code>docs/server-betrieb.md</code>.
  </p>
</div>
