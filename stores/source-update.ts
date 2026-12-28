import { reactive } from "vue";
import { pluginUpdates, PLUGIN_BADGE_EVENT } from "@/services/plugin-catalog";
import { pluginReady, pluginNeedsMigration, PLUGINS_CHANGED_EVENT, PLUGIN_MISSING_EVENT } from "@/services/plugin-files";

class SourceUpdateStore {
  updatePending = false;
  missing = false;
  migration = false;

  refresh(): void {
    this.updatePending = pluginUpdates().length > 0;
    this.missing = !pluginReady();
    this.migration = pluginNeedsMigration();
  }
}

const sourceUpdateStore = reactive(new SourceUpdateStore()) as SourceUpdateStore;
for (const event of [PLUGIN_BADGE_EVENT, PLUGINS_CHANGED_EVENT, PLUGIN_MISSING_EVENT]) {
  uni.$on(event, () => sourceUpdateStore.refresh());
}

export function useSourceUpdateStore(): SourceUpdateStore {
  return sourceUpdateStore;
}
