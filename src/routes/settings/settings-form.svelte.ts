import { errorMessage } from "$lib/utils/error-message";
import {
  changedNumberCounters,
  loadSettings,
  saveNumberCounters,
  saveSettings,
  type NumberCounters,
} from "$lib/db/queries";
import { removeReplacedLogo } from "$lib/device/upload";
import type { Settings } from "$lib/db/schema";
import { toast } from "$lib/ui/toast.svelte";
import { guardUnsavedChanges } from "$lib/utils/unsaved-guard.svelte";

/** Load/edit/save lifecycle shared by the settings pages that edit the settings row as one form. */
export class SettingsForm {
  settings = $state<Settings | null>(null);
  loading = $state(true);
  saving = $state(false);
  error = $state<string | null>(null);
  // Counters as loaded: only the ones edited here are written back, so a
  // number drawn meanwhile is not overwritten.
  #loadedCounters: NumberCounters | null = null;
  private readonly unsaved = guardUnsavedChanges(
    () => this.settings,
    () => !this.loading,
  );

  /** `validate` returns why the current values must not be saved yet, or null. */
  constructor(private readonly validate: (settings: Settings) => string | null = () => null) {}

  get dirty() {
    return this.unsaved.dirty;
  }

  async load() {
    try {
      this.settings = await loadSettings();
      this.#loadedCounters = { ...this.settings };
    } catch (e) {
      this.error = errorMessage(e);
    } finally {
      this.loading = false;
    }
  }

  async submit(event: SubmitEvent) {
    event.preventDefault();
    if (!this.settings || !this.#loadedCounters) return;
    this.error = this.validate(this.settings);
    if (this.error) return;
    this.saving = true;
    try {
      // As stored now, not as loaded: another page may have saved since.
      const { logoPath: logoBefore } = await loadSettings();
      await saveSettings(this.settings);
      await saveNumberCounters(changedNumberCounters(this.#loadedCounters, this.settings));
      this.#loadedCounters = { ...this.settings };
      this.unsaved.markClean();
      toast.success("Einstellungen gespeichert");
      // Only after the save: until then the stored settings still name the old logo. One left behind only takes space.
      await removeReplacedLogo(logoBefore, this.settings.logoPath).catch((e) =>
        console.warn("[settings] the replaced logo stays:", e),
      );
    } catch (e) {
      this.error = errorMessage(e);
      toast.error("Speichern fehlgeschlagen", errorMessage(e));
    } finally {
      this.saving = false;
    }
  }
}
