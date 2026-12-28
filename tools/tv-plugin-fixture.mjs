// Native filesystem and signature callbacks used by the TV component harness.
// The real plugin parser, state transitions and installation UI consume these bytes.
import { createHash } from 'node:crypto';

export function fixtureManifest(platform, overrides = {}) {
  return {
    apiVersion:2, id:'quietmusic.' + platform, platform, format:'script',
    name:'验证平台 ' + platform, versionCode:7, versionName:'7.0',
    systems:[1101, 1102, 1106], permissions:['network','account'],
    auth:{ methods:['cookie'] }, features:{ search:true, playlists:true },
    lines:[{ id:'main', name:'主线路', qualities:['128','320','flac'] }],
    ...overrides,
  };
}

export function pluginText(manifest, signed = true) {
  const content = '/*__QT_PLUGIN__' + JSON.stringify(manifest) + '*/\nvar QuietMusicPlugin = { default: {} };\n';
  return content + (signed ? '/*__QT_SIGN__' + JSON.stringify({ alg:'ed25519', sig:'A'.repeat(86) + '==' }) + '*/' : '');
}

function digest(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function pluginDigest(text, reply) {
  reply({ ok:true, value:digest(text) + ':' + Buffer.byteLength(text), error:'' });
}

export function fixtureEntry(manifest) {
  const text = pluginText(manifest);
  return { manifest, sha256:digest(text), size:Buffer.byteLength(text) };
}

export function pluginFiles(root, platforms) {
  const files = new Map();
  const plugins = platforms.map(platform => {
    const active = fixtureEntry(typeof platform === 'string' ? fixtureManifest(platform) : platform);
    files.set(root + '/source-plugins/' + active.sha256 + '.qtplugin', pluginText(active.manifest));
    return { enabled:true, active };
  });
  if (plugins.length > 0) files.set(root + '/source-plugins/state.json', JSON.stringify({ schema:4, revision:1, plugins, routes:{} }));
  return files;
}
