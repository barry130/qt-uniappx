// Only for service tests that replace the native filesystem/engine boundary.
// check-source-integrity exercises real persistence, verification and the JavaScript host.
export function pluginFixture(snapshot = () => ({ versionCode: 1 }), restore = async () => {}) {
  let previous, revision = 0;
  const pluginRevision = () => {
    const current = JSON.stringify(snapshot());
    if (current !== previous) { previous = current; revision++; }
    return revision;
  };
  const ready = () => snapshot() != null;
  return {
    ensureLocalStateRestored: restore, pluginReady: ready, pluginAllowsAccount: ready,
    pluginSlot: () => ready() ? { active: { sha256: JSON.stringify(snapshot()) } } : null,
    pluginRevision, pluginFingerprint: () => JSON.stringify(snapshot()),
    PLUGINS_CHANGED_EVENT: 'qt-source-plugins-changed', PLUGIN_MISSING_EVENT: 'qt-source-plugin-missing',
    pluginHostSource: () => '// Native test double accepts loadBundle without evaluating it.',
    pluginCompatSource: () => '', pluginLocked: () => false,
    currentPlatform: () => 1101,
    pluginNeedsMigration: () => false, pendingLegacyPlatforms: () => [], hasLegacyCustom: () => false,
    pluginProblem: () => '',
    pluginState: () => ({ revision: pluginRevision(), plugins: [], routes: { get: () => null } }),
    setPluginProblem: () => {},
  };
}
