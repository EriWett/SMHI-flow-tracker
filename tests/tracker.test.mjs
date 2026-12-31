import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import worker from "../worker.mjs";
import { normalizeModelSeries, normalizeObservedSeries } from "../flow-data.mjs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const appScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
const bootstrap = '    els.addForm.addEventListener("submit"';
const markup = "Gauge <b>name</b> <script>station label</script>";
const day = 24 * 60 * 60 * 1000;
const now = new Date(2026, 10, 30, 12).getTime();

class TestElement {
  children = [];
  style = {};
  classList = { add() {}, remove() {} };
  value = "";
  constructor(tagName, text = "") {
    this.tagName = tagName;
    this.textContent = text;
  }
  set innerHTML(_) {
    assert.fail("Rendered data through an HTML parser");
  }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.append(child); }
  replaceChildren(...children) { this.children = children; }
  addEventListener() {}
  setAttribute() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
}

function startTracker() {
  const elements = new Map();
  const app = runInNewContext(appScript.slice(0, appScript.indexOf(bootstrap)) + `
    ;({ state, els, normalizeFavorite, saveFavoriteRange, preferredRangeFor, preferredRangeStatus,
        describeRangeStatus, renderFavorites, renderDetails, renderLegend, updateSuggestions, handlePointerMove, showCursorTooltip })`, {
    window: { location: { protocol: "https:" } },
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, new TestElement(id));
        return elements.get(id);
      },
      createTextNode: (text) => new TestElement("#text", text),
      createElement: (tag) => new TestElement(tag)
    },
    fetch: async () => ({ ok: true, json: async () => ({ suggestions: [{ value: markup, data: "123" }] }) }),
    requestAnimationFrame: () => 1
  });
  return app;
}

function descendants(element) {
  return [element, ...element.children.flatMap(descendants)];
}

function assertLiteralText(element) {
  const nodes = descendants(element);
  assert.ok(nodes.some((node) => node.textContent.includes(markup)));
  assert.ok(nodes.every((node) => node.tagName !== "b" && node.tagName !== "script"));
}

test("Hydronu suggestions and station labels are rendered as literal text", async () => {
  const app = startTracker();
  const { state, els } = app;
  const point = { time: now, value: 0 };
  const station = { subid: "123", label: markup, modelHistory: [point], forecast: [], latestObserved: point,
    observedStation: { name: markup, distanceKm: 4 } };
  state.favorites = [app.normalizeFavorite({ subid: "123", label: markup })];
  state.selected.add("123");
  state.stations.set("123", station);

  els.stationInput.value = "123";
  await app.updateSuggestions();
  app.renderFavorites();
  app.renderDetails();
  app.renderLegend();
  for (const element of [els.suggestions, els.favorites, els.details, els.legend]) assertLiteralText(element);
  assert.match(descendants(els.details).find((node) => node.className === "metric-note").textContent, /4\.0 km in a straight line from the selected Hydronu point/);

  state.hoverPoints = [{ x: 15, y: 20, item: { label: markup, type: "observed" }, point }];
  app.handlePointerMove({ clientX: 15, clientY: 20 });
  assertLiteralText(els.tooltip);

  state.chartGeometry = { domain: { x0: now - day, x1: now + day }, plot: { left: 0, right: 800, top: 0 } };
  state.cursorTime = now;
  app.showCursorTooltip();
  assertLiteralText(els.tooltip);
});

test("a distant SMHI gauge remains visible and can still supply the range status", () => {
  const app = startTracker();
  const point = Object.freeze({ time: Date.now() - 1_000, value: 10, quality: "G" });
  const gauge = Object.freeze({ name: "Test gauge", key: "456", distanceKm: 60.25 });
  const station = { subid: "123", label: "Hydronu point", observedStation: gauge, latestObserved: point,
    modelHistory: [], forecast: [{ time: point.time, value: 3 }] };
  app.state.favorites = [app.normalizeFavorite({ subid: "123", preferredMin: 8, preferredMax: 12 })];
  app.state.selected.add("123");
  app.state.stations.set("123", station);

  app.renderFavorites();
  app.renderDetails();
  const status = app.preferredRangeStatus(station, app.preferredRangeFor("123"));
  assert.equal(status.classification, "in");
  assert.strictEqual(status.point, point);
  assert.equal(status.point.quality, "G");

  for (const mount of [app.els.favorites, app.els.details]) {
    const text = descendants(mount).map((node) => node.textContent).join(" ");
    assert.match(text, /SMHI gauge: Test gauge \(station 456\) · 60\.3 km in a straight line from the selected Hydronu point/);
    assert.match(text, /SMHI quality code: G/);
    assert.match(text, /In range · SMHI observed flow at Test gauge/);
  }
});

test("min-only, max-only and a closed range at zero use inclusive limits", () => {
  const app = startTracker();
  const station = { subid: "123", latestObserved: { time: now, value: 0 } };
  for (const [bounds, expected, min, max] of [
    [{ preferredMin: 0 }, "in", 0, null],
    [{ preferredMin: 1 }, "below", 1, null],
    [{ preferredMax: 0 }, "in", null, 0],
    [{ preferredMax: -1 }, "above", null, -1],
    [{ preferredMin: 0, preferredMax: 0 }, "in", 0, 0]
  ]) {
    app.state.favorites = [app.normalizeFavorite({ subid: "123", ...bounds })];
    const range = app.preferredRangeFor("123");
    assert.equal(range.min, min);
    assert.equal(range.max, max);
    assert.equal(app.preferredRangeStatus(station, range, now).classification, expected);
  }
  assert.equal(app.normalizeFavorite({ subid: "123", preferredMin: "", preferredMax: null }).hasPreferredRange, false);
});

test("a reversed range stays visible for correction and cannot be saved from the editor", async () => {
  const app = startTracker();
  const station = { subid: "123", latestObserved: { time: now, value: 5 } };
  const favorite = app.normalizeFavorite({ subid: "123", preferredMin: 8, preferredMax: 3 });
  app.state.favorites = [favorite];
  app.state.editingRange = "123";
  assert.equal(app.preferredRangeStatus(station, app.preferredRangeFor("123"), now).classification, "invalid");
  await app.saveFavoriteRange("123", "10", "4");
  assert.match(app.els.statusText.textContent, /Minimum flow must be less than or equal to maximum/);
  assert.equal(favorite.preferredMin, 8);
  assert.equal(favorite.preferredMax, 3);
  assert.equal(app.state.editingRange, "123");
});

test("old data cannot yield in-range status and the source and local timestamp are visible", () => {
  const app = startTracker();
  const range = { min: 0, max: 1 };
  const point = { time: now - 3 * day, value: 0 };
  const status = app.preferredRangeStatus({ latestObserved: point, forecast: [{ time: now + day, value: 0 }] }, range, now);
  assert.equal(status.classification, "stale");
  assert.equal(status.point.time, point.time);
  assert.match(app.describeRangeStatus(status), /48 hours old.*SMHI observed flow.*0\.000 m3\/s.*2026.*local time/);
});

test("missing and stale observations fall back to today's forecast, then genuine model history", () => {
  const app = startTracker();
  const range = { min: 0, max: 1 };
  const forecast = [{ time: now + 60_000, value: 0 }, { time: now, value: 2 }];
  const modelHistory = [{ time: now - 60_000, value: 0 }];
  const classify = (station) => app.preferredRangeStatus(station, range, now);

  assert.equal(classify({ forecast, modelHistory, latestObserved: { time: now, value: 0 } }).source, "SMHI observed flow");
  for (const latestObserved of [null, { time: now, value: null }, { time: now - 3 * day, value: 0 }]) {
    const status = classify({ latestObserved, forecast, modelHistory });
    assert.equal(status.source, "Hydronu forecast");
    assert.equal(status.classification, "above");
  }
  assert.equal(classify({ modelHistory }).source, "Hydronu model history");
  assert.equal(classify({ latestModel: forecast[0] }).classification, "missing");
});

test("a gauge directory outage still returns the Hydronu forecast", async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { configurable: true, value: {
    default: { match: async () => undefined, put: async () => {} }
  } });
  t.after(() => descriptor ? Object.defineProperty(globalThis, "caches", descriptor) : delete globalThis.caches);
  t.mock.method(globalThis, "fetch", async url => String(url).includes("/data/point")
    ? Response.json({ poiCenter: [500000, 6600000], chartData: { coutForecast: { data: [[now, 0]] } } })
    : new Response(null, {status: 503}));
  const response = await worker.fetch(new Request("https://tracker.test/api/station/123"), {}, { waitUntil() {} });
  assert.equal(response.status, 200);
  const station = await response.json();
  assert.equal(station.observationLookupFailed, true);
  assert.equal(station.latestObserved, null);
  assert.deepEqual(station.forecast, [{ time: now, value: 0 }]);
});

test("upstream normalization drops blanks and sorts observations while preserving zero", () => {
  assert.deepEqual(normalizeModelSeries([[3, null], [2, "0"], [1, "1.5"], [0, " "], null]), [
    { time: 1, value: 1.5 }, { time: 2, value: 0 }
  ]);
  assert.deepEqual(normalizeObservedSeries([{ date: 3, value: "" }, { date: 2, value: 0 }, { date: null, value: 8 }]), [
    { time: 2, value: 0, quality: "" }
  ]);
});

