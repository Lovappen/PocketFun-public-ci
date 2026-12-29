#!/usr/bin/env node
import assert from "node:assert/strict";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const [, , directory, playwrightPath] = process.argv;
if (!directory || !playwrightPath) {
  console.error("Usage: smoke-arena-gallery.mjs SITE /path/to/playwright/index.mjs");
  process.exit(81);
}
const { chromium } = await import(pathToFileURL(resolve(playwrightPath))).catch(() => {
  console.error("Arena gallery smoke failed (81)");
  process.exit(81);
});
const root = resolve(directory);
const prefix = "/PocketFun-public-ci/";
const mime = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".png": "image/png", ".mp4": "video/mp4" };
const server = createServer((request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (!pathname.startsWith(prefix)) throw new Error("Invalid site prefix");
    const relative = pathname.slice(prefix.length);
    const file = resolve(root, relative.endsWith("/") || !relative ? relative + "index.html" : relative);
    if (!file.startsWith(root + sep)) throw new Error("Invalid path");
    const { size } = statSync(file);
    const match = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start > end) { response.writeHead(416).end(); return; }
    const headers = { "Content-Type": mime[extname(file)] || "application/octet-stream",
      "Content-Length": end - start + 1, "Accept-Ranges": "bytes" };
    if (match) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    response.writeHead(match ? 206 : 200, headers);
    createReadStream(file, { start, end }).on("error", () => response.destroy()).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
const origin = `http://127.0.0.1:${server.address().port}`;
const site = origin + prefix;
const linkedAction = site + "games/arena-3d/?action=kitsune-p1-1-1#arena-action-gallery";
let phase = 81;
let firstViewWidth;
let firstViewCheck;
const firstViewChecks = ["overview", "overview-entry", "module-entry", "fragment", "inventory", "layout"];
let browser;

function isFirstViewportLink(link) {
  const { left, right, top, bottom } = link.getBoundingClientRect();
  const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
  const sticky = document.querySelector(".mobile-topbar")?.getBoundingClientRect().bottom ?? 0;
  return left >= 0 && right <= innerWidth && top >= sticky && bottom <= innerHeight && link.contains(hit);
}

async function checkViewport(browser, width, touch, renderer) {
  phase = 82;
  firstViewWidth = width;
  firstViewCheck = "overview";
  const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: touch, hasTouch: touch });
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(10000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async value => {
        if (globalThis.denyArenaClipboard) throw new DOMException("Clipboard denied", "NotAllowedError");
        globalThis.copiedArenaLink = value;
      } },
    });
  });
  const requests = [];
  let pageError = false;
  page.on("pageerror", () => { pageError = true; });
  page.on("request", request => requests.push(request.url()));
  await page.goto(site);
  const overviewCard = page.locator('[data-arena-gallery="true"]');
  await overviewCard.waitFor();
  assert.equal(await overviewCard.getAttribute("href"), site + "games/arena-3d/#arena-action-gallery");
  assert.ok((await overviewCard.locator("img").getAttribute("src")).endsWith("luna-s2-0.png"));
  assert.match(await overviewCard.innerText(), /180 张截图 · 180 段视频/);

  const overviewEntry = page.locator('.overview-view .hero-actions [data-spa-module="arena-3d"]');
  firstViewCheck = "overview-entry";
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  assert.equal(await overviewEntry.evaluate(isFirstViewportLink), true);
  await overviewEntry.click();
  await page.waitForURL(site + "games/arena-3d/");
  const entry = page.getByRole("link", { name: "查看全角色动作图集", exact: true });
  firstViewCheck = "module-entry";
  await entry.waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  assert.equal(await entry.evaluate(isFirstViewportLink), true);
  await entry.click();
  firstViewCheck = "fragment-url";
  await page.waitForURL(site + "games/arena-3d/#arena-action-gallery");
  const gallery = page.locator("#arena-action-gallery");
  const captureSource = renderer === "wgpu"
    ? /Ubuntu 24\.04 · ThreeRT WGPU 离屏 · Vulkan 软件驱动 · 12 fps 导出/
    : /Ubuntu 24\.04 · ThreeRT CPU 软件离屏渲染 · 12 fps 导出/;
  await gallery.locator(":scope > p").filter({ hasText: captureSource }).waitFor();
  firstViewCheck = "fragment";
  await gallery.waitFor();
  await page.waitForFunction(() => {
    const title = document.getElementById("arena-gallery-title");
    const bar = document.querySelector(".mobile-topbar");
    const top = bar?.getBoundingClientRect().bottom ?? 0;
    const bounds = title?.getBoundingClientRect();
    const hit = bounds && document.elementFromPoint((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2);
    return bounds && bounds.top >= top && bounds.top <= top + 96 && title.contains(hit) && document.activeElement === title;
  });
  const cards = gallery.locator(".arena-gallery-card");
  firstViewCheck = "inventory";
  assert.equal(await cards.count(), 12);
  assert.equal(await cards.locator('img[loading="lazy"]').count(), 12);
  assert.equal(await gallery.getByRole("heading", { name: "全角色动作图集", exact: true }).count(), 1);
  assert.equal(await gallery.getByRole("combobox", { name: "角色", exact: true }).locator("option").count(), 7);
  firstViewCheck = "layout";
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.match(await gallery.innerText(), /6 个角色 · 180\/180 条完成/);
  assert.ok(requests.includes(site + "data/arena-actions.json"));
  assert.ok(requests.includes(site + "data/modules/arena-3d.json"));

  phase = 83;
  const characters = gallery.getByRole("combobox", { name: "角色", exact: true });
  const actions = gallery.getByRole("combobox", { name: "动作", exact: true });
  await characters.selectOption("kitsune");
  phase = 111;
  assert.equal(await cards.count(), 48);
  await cards.first().click();
  const dialog = gallery.getByRole("dialog");
  await page.keyboard.press("ArrowRight");
  const original = await dialog.getByRole("link", { name: "打开原图", exact: true }).getAttribute("href");
  assert.match(original, /kitsune-s1-1\.png$/);
  assert.equal(new URL(await cards.nth(1).locator("img").getAttribute("src"), page.url()).href, original);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await actions.selectOption({ label: "后方 · 1 档 · 触发 1" });
  phase = 112;
  assert.equal(await cards.count(), 1);
  await cards.first().click();
  await dialog.waitFor();

  phase = 113;
  assert.equal(requests.some(url => url.endsWith(".mp4")), false);
  phase = 116;
  const png = await dialog.getByRole("link", { name: "打开原图", exact: true }).getAttribute("href");
  assert.ok(png.startsWith(site + "media/arena-3d/") && png.endsWith("kitsune-p1-1-1.png"));
  phase = 117;
  await page.waitForFunction(expected => {
    const image = document.querySelector("#arena-action-gallery dialog img");
    return image?.currentSrc === expected && image.complete && image.naturalWidth === 540;
  }, png);
  phase = 118;
  assert.ok(requests.includes(png));
  phase = 119;
  const copy = dialog.getByRole("button", { name: "复制动作链接", exact: true });
  await copy.click();
  phase = 120;
  await page.waitForFunction(expected => globalThis.copiedArenaLink === expected, linkedAction);
  phase = 121;
  await page.evaluate(() => { globalThis.denyArenaClipboard = true; });
  // Exercise manual selection separately from the pointer close path. Mobile
  // browser text-selection UI can retain a system gesture until dismissed.
  await copy.click();
  phase = 122;
  const fallbackLink = dialog.getByRole("textbox", { name: "动作链接", exact: true });
  await fallbackLink.waitFor();
  phase = 123;
  assert.equal(await fallbackLink.inputValue(), linkedAction);
  phase = 124;
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "动作链接");
  phase = 125;
  assert.deepEqual(await fallbackLink.evaluate(field => [field.selectionStart, field.selectionEnd]), [0, linkedAction.length]);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.classList.contains("arena-gallery-card"));
  await page.evaluate(() => { globalThis.denyArenaClipboard = false; });
  await cards.first().click();
  await dialog.waitFor();
  const mp4 = png.replace(/\.png$/, ".mp4");
  phase = 114;
  const supportsH264 = await page.evaluate(() => Boolean(document.createElement("video").canPlayType('video/mp4; codecs="avc1.42E01E"')));
  if (supportsH264) {
    await playAndPause(page, dialog, mp4);
    assert.ok(requests.includes(mp4));
  } else {
    const response = await page.request.get(mp4, { headers: { Range: "bytes=0-31" } });
    assert.equal(response.status(), 206);
    assert.match(response.headers()["content-range"], /^bytes 0-31\/[0-9]+$/);
    assert.equal((await response.body()).toString("ascii", 4, 8), "ftyp");
  }
  assert.ok(requests.filter(url => url.startsWith(origin)).every(url => url.startsWith(site)));

  phase = 126;
  await closeDialog(page, dialog, () => pageError, width, touch, false);
  phase = 127;
  await characters.selectOption("");
  await actions.selectOption("");
  assert.equal(await cards.count(), 180);
  phase = 128;
  const farThumbnail = await cards.last().locator("img").getAttribute("src");
  assert.ok(farThumbnail.endsWith("stella-p3-4-2.png"));
  assert.equal(requests.includes(farThumbnail), false);
  assert.equal(await page.locator("#sec-visual").count(), 1);
  phase = 129;
  await page.goto(site);
  await overviewCard.waitFor();
  await overviewCard.click();
  await page.waitForURL(site + "games/arena-3d/#arena-action-gallery");
  await gallery.waitFor();

  phase = 130;
  await page.goto(site);
  const beforeDeepLink = requests.length;
  await page.goto(linkedAction);
  await dialog.locator(".arena-gallery-dialog-source").filter({ hasText: captureSource }).waitFor();
  await dialog.waitFor();
  phase = 131;
  assert.equal(await characters.inputValue(), "kitsune");
  assert.equal(await cards.count(), 48);
  assert.equal(await dialog.getByRole("link", { name: "打开原图", exact: true }).getAttribute("href"), png);
  await page.waitForFunction(expected => {
    const image = document.querySelector("#arena-action-gallery dialog img");
    return image?.currentSrc === expected && image.complete && image.naturalWidth === 540;
  }, png);
  assert.equal(requests.slice(beforeDeepLink).some(url => url.endsWith(".mp4")), false);
  if (supportsH264) {
    phase = 115;
    await playAndPause(page, dialog, mp4);
  }
  phase = 132;
  await closeDialog(page, dialog, () => pageError, width, touch, true);
  phase = 133;
  await page.waitForURL(site + "games/arena-3d/#arena-action-gallery");
  await page.waitForFunction(() => document.activeElement?.classList.contains("arena-gallery-card"));
  phase = 134;
  await page.goBack();
  await page.waitForURL(site);
  await overviewCard.waitFor();

  phase = 135;
  await page.goto(site + "games/arena-3d/?action=kitsune-p1-9-9#arena-action-gallery");
  await gallery.waitFor();
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await characters.inputValue(), "luna");
  assert.equal(await cards.count(), 12);
  phase = 136;
  await page.locator("#arena-action-gallery").getByRole("link", { name: "查看跨端对照" }).click();
  assert.equal(new URL(page.url()).hash, "#sec-visual");
  await page.waitForFunction(() => {
    const title = document.querySelector("#sec-visual h2");
    const top = document.querySelector(".mobile-topbar")?.getBoundingClientRect().bottom ?? 0;
    const bounds = title?.getBoundingClientRect();
    return bounds && bounds.top >= top && bounds.bottom <= innerHeight && document.activeElement === title;
  });

  await page.close();
  return supportsH264;
}

function closeClickCode(error, width, deepLink) {
  const message = error instanceof Error ? error.message : "";
  const interception = message.split("\n").reverse().find(line => /intercepts pointer events/i.test(line));
  if (interception) {
    if (/<(?:input|textarea)\b/i.test(interception)) return 138;
    if (/<(?:video|img)\b|arena-gallery-dialog-media/i.test(interception)) return 139;
    if (/mobile-topbar|sidebar|backdrop/i.test(interception)) return 140;
  }
  const expected = [
    /target (?:page|context|browser).*closed|page has been closed/i,
    /strict mode violation/i,
    /waiting for scheduled navigations|waiting for navigation/i,
    /element is not stable/i,
    /intercepts pointer events/i,
    /outside of the viewport/i,
    /scroll.*failed|failed.*scroll|scrolling into view failed|not attached to the DOM|detached from the DOM/i,
    /timeout|timed out/i,
  ];
  // Playwright can log recovered retries. Its last matching line describes
  // the terminal obstacle more closely than an earlier failed attempt.
  const lines = message.split("\n");
  const details = lines.slice(1).reverse();
  let category = -1;
  for (const line of details) {
    category = expected.findIndex(pattern => pattern.test(line));
    if (category >= 0) break;
  }
  if (category < 0) category = expected.findIndex(pattern => pattern.test(lines[0]));
  if (category < 0) return 141;
  const viewport = [320, 390, 1440].indexOf(width);
  return 143 + (viewport * 2 + Number(deepLink)) * expected.length + category;
}

async function closeDialog(page, dialog, hasPageError, width, touch, deepLink) {
  const close = dialog.getByRole("button", { name: "关闭", exact: true });
  try {
    if (touch) {
      // A modal is in the top layer, outside the scrollable gallery's hit
      // region. Tap its real viewport coordinates without scrolling the page
      // behind it. Require both a visible target and a trusted activation.
      await close.waitFor();
      const point = await close.evaluate(async button => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const rect = button.getBoundingClientRect();
        const x = Math.floor(rect.left + rect.width / 2);
        const y = Math.floor(rect.top + rect.height / 2);
        if (button.disabled || rect.height < 44 || rect.width < 36 ||
            !button.contains(document.elementFromPoint(x, y))) return null;
        globalThis.arenaCloseTapped = false;
        button.addEventListener("click", event => { globalThis.arenaCloseTapped = event.isTrusted; }, { once: true });
        return { x, y };
      });
      assert.ok(point);
      await page.touchscreen.tap(point.x, point.y);
      await page.waitForFunction(() => globalThis.arenaCloseTapped);
    } else await close.click();
  } catch (error) {
    if (page.isClosed()) phase = closeClickCode(error, width, deepLink);
    else if (hasPageError()) phase = 137;
    else if (await close.count() !== 1) phase = 138;
    else if (!await close.isVisible() || !await close.isEnabled()) phase = 139;
    else if (await close.evaluate(button => {
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return !button.contains(hit);
    })) phase = 140;
    else phase = closeClickCode(error, width, deepLink);
    throw error;
  }
  try {
    await page.locator("#arena-action-gallery dialog[open]").waitFor({ state: "detached" });
    await dialog.waitFor({ state: "hidden" });
  } catch (error) {
    phase = hasPageError() ? 137 : 142;
    throw error;
  }
}

async function playAndPause(page, dialog, mp4) {
  await dialog.getByRole("button", { name: "播放短视频", exact: true }).click();
  const video = dialog.locator("video[controls]");
  assert.equal(await video.evaluate(element => element.src), mp4);
  await page.waitForFunction(() => document.querySelector("#arena-action-gallery video[controls]").currentTime > 0);
  await video.evaluate(element => element.pause());
  assert.equal(await video.evaluate(element => element.paused), true);
}

async function checkChromePlayback() {
  const executablePath = process.env.ARENA_CHROME_EXECUTABLE;
  assert.ok(executablePath, "Chromium without H.264 needs Chrome for Testing");
  let chrome;
  const startup = Date.now();
  const cutoff = setTimeout(() => { void chrome?.kill().catch(() => {}); }, 26000);
  try {
    chrome = await chromium.launchServer({ executablePath, timeout: 8000 });
    assert.ok(Date.now() - startup < 26000);
    const fallback = await chromium.connect(chrome.wsEndpoint(), { timeout: 5000 });
    const page = await fallback.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(6000);
    await page.goto(linkedAction);
    const gallery = page.locator("#arena-action-gallery");
    const dialog = gallery.getByRole("dialog");
    const png = await dialog.getByRole("link", { name: "打开原图", exact: true }).getAttribute("href");
    assert.ok(png.startsWith(site + "media/arena-3d/") && png.endsWith("kitsune-p1-1-1.png"));
    await playAndPause(page, dialog, png.replace(/\.png$/, ".mp4"));
  } finally {
    try { await chrome?.kill(); }
    finally { clearTimeout(cutoff); }
  }
}

try {
  const manifest = JSON.parse(readFileSync(resolve(root, "data/arena-actions.json"), "utf8"));
  const { arenaActions } = await import("../dashboard/shared/arena-actions.js");
  const { renderer, ...cpuManifest } = manifest;
  arenaActions(manifest);
  assert.deepEqual(arenaActions(cpuManifest), arenaActions({ ...cpuManifest, renderer: "wgpu" }));
  for (const invalidRenderer of ["cpu", "", "Vulkan", null, undefined, true]) {
    assert.throws(() => arenaActions({ ...cpuManifest, renderer: invalidRenderer }), /Invalid Arena action gallery manifest/);
  }
  browser = await chromium.launch({ channel: "chromium" });
  const narrow = await checkViewport(browser, 320, true, renderer);
  const mobile = await checkViewport(browser, 390, true, renderer);
  const desktop = await checkViewport(browser, 1440, false, renderer);
  if (!narrow || !mobile || !desktop) {
    phase = process.env.ARENA_CHROME_EXECUTABLE ? 84 : 87;
    await checkChromePlayback();
  }
  console.log("Arena gallery mobile and desktop, Pages prefix, and H.264 playback verified.");
} catch {
  const viewport = [320, 390, 1440].indexOf(firstViewWidth);
  const check = firstViewChecks.indexOf(firstViewCheck);
  const code = phase === 82 && viewport >= 0 && firstViewCheck === "fragment-url" ? 108 + viewport
    : phase === 82 && viewport >= 0 && check >= 0
    ? 90 + viewport * firstViewChecks.length + check
    : phase;
  process.exitCode = code;
  console.error(`Arena gallery smoke failed (${code})`);
} finally {
  try {
    await browser?.close();
  } catch {
    if (!process.exitCode) {
      process.exitCode = 86;
      console.error("Arena gallery smoke failed (86)");
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
