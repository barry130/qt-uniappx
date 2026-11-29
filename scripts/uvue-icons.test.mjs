import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "@vue/compiler-sfc";
import { scriptIconMetadata, usedIcons } from "../tools/uvue-icons.mjs";

function icons(template) {
  const { descriptor, errors } = parse("<template>" + template + "</template>");
  assert.deepEqual(errors, []);
  return [...usedIcons(descriptor.template.ast)];
}

test("collects static names and literal bindings in either tag spelling", () => {
  assert.deepEqual(icons(`
    <QtIcon name="play" />
    <qt-icon name='pause' />
    <QtIcon :name="'refresh'" />
    <QtIcon v-bind:name='"close"' />
  `), ["play", "pause", "refresh", "close"]);
});

test("ignores comparison values while preserving nested conditional outputs", () => {
  assert.deepEqual(icons(`
    <QtIcon :name="broadcast.state == 'error' ? 'refresh' : broadcast.state == 'playing' ? 'pause' : 'play'" />
    <QtIcon :name="volume > 0 ? 'volume' : 'volume-mute'" />
  `), ["refresh", "pause", "play", "volume", "volume-mute"]);
});

test("preserves unknown result names for validation", () => {
  assert.deepEqual(icons(`
    <QtIcon :name="state == 'error' ? 'missing-icon' : (playing ? 'pause' : 'play')" />
    <QtIcon name="another-missing-icon" />
    <QtIcon :name="showError ? 'error' : 'alert'" />
  `), ["missing-icon", "pause", "play", "another-missing-icon", "error", "alert"]);
});

test("handles fallback values without treating lookup keys and function arguments as icons", () => {
  assert.deepEqual(icons(`
    <QtIcon :name="selectedIcon || 'play'" />
    <QtIcon :name="selectedIcon ?? 'pause'" />
    <QtIcon :name="state == 'playing' &amp;&amp; 'volume'" />
    <QtIcon :name="icons['playing']" />
    <QtIcon :name="resolveIcon('error')" />
  `), ["play", "pause", "volume"]);
});

test("visits conditional and repeated template branches without reading comments", () => {
  assert.deepEqual(icons(`
    <view>
      <!-- <QtIcon name="comment-only" /> -->
      <QtIcon v-if="active" name="play" />
      <qt-icon v-else name="pause" />
      <view v-for="item in items" :key="item.id">
        <QtIcon :name="item.current ? 'volume' : 'music'" />
      </view>
    </view>
  `), ["play", "pause", "volume", "music"]);
});

test("extracts only rendered icon names from the production broadcast bar", () => {
  const file = new URL("../uni_modules/qt-ui/components/qt-broadcast-bar/qt-broadcast-bar.uvue", import.meta.url);
  const { descriptor, errors } = parse(readFileSync(file, "utf8"));
  assert.deepEqual(errors, []);
  assert.deepEqual(icons(descriptor.template.content), ["refresh", "pause", "play", "close"]);
});

test("collects icon metadata and local factory icon arguments without unrelated text", () => {
  assert.deepEqual([...scriptIconMetadata(`
    function card(id: string, icon: string) { return { id, icon }; }
    const entries = [card("fm", "radio"), card("broadcast", "antenna")];
    const item = { icon: "music", title: "error", actionIcon: active ? "play" : "pause" };
    item.secondaryIcon = state == "playing" ? "square" : "";
    item.title = "unrelated";
  `)].filter(Boolean), ["radio", "antenna", "music", "play", "pause", "square"]);
});

test("counts discovery factory and secondary action icons as referenced", () => {
  const file = new URL("../uni_modules/qt-ui/components/qt-home-discovery/qt-home-discovery.uvue", import.meta.url);
  const { descriptor, errors } = parse(readFileSync(file, "utf8"));
  assert.deepEqual(errors, []);
  const names = scriptIconMetadata(descriptor.scriptSetup.content);
  for (const name of ["radio", "antenna", "square"]) assert.ok(names.has(name), name);
  for (const name of ["playing", "loading", "error"]) assert.ok(!names.has(name), name);
});
