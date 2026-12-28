import { reactive } from "vue";
import { legacyMigrationRunning, pluginUpdates, PLUGIN_BADGE_EVENT } from "@/services/plugin-catalog";
import { hasLegacyCustom, pendingLegacyPlatforms, pluginReady, pluginNeedsMigration, PLUGINS_CHANGED_EVENT, PLUGIN_MISSING_EVENT } from "@/services/plugin-files";

class SourceUpdateStore {
  updatePending = false;
  missing = false;
  migration = false;
  migrating = false;
  pendingCount = 0;
  legacyCustom = false;

  refresh(): void {
    this.updatePending = pluginUpdates().length > 0;
    this.missing = !pluginReady();
    this.migration = pluginNeedsMigration();
    this.pendingCount = pendingLegacyPlatforms().length;
    this.migrating = this.pendingCount > 0 && legacyMigrationRunning();
    this.legacyCustom = hasLegacyCustom();
  }
}

const sourceUpdateStore = reactive(new SourceUpdateStore()) as SourceUpdateStore;
for (const event of [PLUGIN_BADGE_EVENT, PLUGINS_CHANGED_EVENT, PLUGIN_MISSING_EVENT]) {
  uni.$on(event, () => sourceUpdateStore.refresh());
}

export function useSourceUpdateStore(): SourceUpdateStore {
  return sourceUpdateStore;
}
