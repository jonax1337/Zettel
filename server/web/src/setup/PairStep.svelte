<script lang="ts">
  import { ArrowRight } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import FormSection from "$lib/ui/FormSection.svelte";
  import type { SetupApi } from "../api";
  import PairingPanel from "../ui/PairingPanel.svelte";
  import StepActions from "../ui/StepActions.svelte";

  type Props = { api: SetupApi; onIssued: () => void; onNext: () => void; onBack: () => void };
  let { api, onIssued, onNext, onBack }: Props = $props();
</script>

<FormSection
  title="Geräte koppeln"
  description="Koppele jetzt das erste Gerät. Weitere Geräte koppelst du später in der Verwaltung unter „Koppeln“."
>
  <PairingPanel issue={api.issueCode} onIssued={onIssued} />
</FormSection>

<StepActions back={onBack}>
  <Button type="button" class="group" onclick={onNext}>Weiter<ArrowRight class="size-4 transition-transform group-hover:translate-x-0.5" /></Button>
</StepActions>
