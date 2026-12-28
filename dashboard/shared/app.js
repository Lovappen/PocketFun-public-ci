import {
  SITE_BASE_URL,
  closeMobileSidebar,
  mountSidebarOnce,
  resolveSitePath,
  setActiveNavItem,
} from "./nav.js";
import { renderOverviewView } from "./dashboard-overview.js";
import { SAFE_MODULE_ID_RE, renderModuleView } from "./module-page.js";

const mainEl = document.getElementById("page-main");
const progressEl = document.getElementById("route-progress");
const mobileTitleEl = document.getElementById("mobile-page-title");

let sharedCtx = null;
let routeByPath = new Map();
let moduleMetaById = new Map();
let currentKey = "";
let currentCleanup = () => {};
let navSeq = 0;

function normalizePath(urlStr) {
  const u = new URL(urlStr, SITE_BASE_URL);
  return u.pathname.replace(/\/index\.html$/, "/").replace(/\/?$/, "/");
}

function resolveRouteFromUrl(urlStr) {
  const norm = normalizePath(urlStr);
  const rootNorm = normalizePath(SITE_BASE_URL);
  if (norm === rootNorm) return { view: "overview", moduleId: null, url: SITE_BASE_URL };
  if (routeByPath.has(norm)) {
    const mod = routeByPath.get(norm);
    return { view: "module", moduleId: mod.id, url: resolveSitePath(mod.route) };
  }
  return null;
}

function setLoading(loading) {
  progressEl?.classList.toggle("active", loading);
}

function scrollArenaFragment(hash, focus = false) {
  if (!["#arena-action-gallery", "#sec-visual"].includes(hash)) return false;
  const section = document.getElementById(hash.slice(1));
  if (!section) return false;
  const heading = section.querySelector("h2") ?? section;
  const topbar = document.querySelector(".mobile-topbar")?.getBoundingClientRect().bottom ?? 0;
  if (focus) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  window.scrollTo({ top: window.scrollY + heading.getBoundingClientRect().top - topbar - 12, behavior: "instant" });
  return true;
}

async function renderTarget(target, { pushHistory = false, scrollTop = true } = {}) {
  const key = target.view === "overview" ? "overview" : `module:${target.moduleId}`;
  if (key === currentKey && !pushHistory) return;
  if (key === currentKey && pushHistory) {
    closeMobileSidebar();
    return;
  }

  const seq = ++navSeq;
  closeMobileSidebar();
  setActiveNavItem(target.view === "overview" ? "overview" : target.moduleId);
  setLoading(true);
  let mount;

  if (pushHistory) {
    history.pushState({ view: target.view, moduleId: target.moduleId }, "", target.url);
  }

  try {
    if (target.view === "overview") {
      const res = await renderOverviewView(sharedCtx || {});
      if (seq !== navSeq) {
        res.cleanup?.();
        return;
      }
      currentCleanup();
      currentCleanup = res.cleanup || (() => {});
      mainEl.replaceChildren(res.node);
      document.title = sharedCtx?.registry?.projectTitle || "PocketFun 项目验收 Dashboard";
      if (mobileTitleEl) mobileTitleEl.textContent = sharedCtx?.registry?.projectName || "PocketFun 验收大盘";
    } else {
      const res = await renderModuleView(target.moduleId);
      if (seq !== navSeq) {
        res.cleanup?.();
        return;
      }
      currentCleanup();
      currentCleanup = res.cleanup || (() => {});
      mainEl.replaceChildren(res.node);
      mount = res.mount;
      document.title = res.title || "PocketFun 项目验收 Dashboard";
      if (mobileTitleEl) {
        mobileTitleEl.textContent = res.shortTitle || moduleMetaById.get(target.moduleId)?.shortTitle || target.moduleId;
      }
    }

    currentKey = key;
    const fragment = target.moduleId === "arena-3d" ? location.hash : "";
    if (!scrollArenaFragment(fragment) && scrollTop) window.scrollTo({ top: 0, behavior: "instant" });
    mount?.();
  } finally {
    if (seq === navSeq) setLoading(false);
  }
}

function interceptSpaLinks() {
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const anchor = e.target?.closest?.("a[href]");
    if (!anchor) return;
    if (anchor.target && anchor.target !== "_self") return;
    if (anchor.hasAttribute("download")) return;

    const href = anchor.getAttribute("href");
    if (currentKey === "module:arena-3d" && ["#arena-action-gallery", "#sec-visual"].includes(href)) {
      if (!document.getElementById(href.slice(1))) return;
      e.preventDefault();
      if (location.hash !== href) history.pushState(history.state, "", href);
      scrollArenaFragment(href, true);
      return;
    }
    if (!href || href.startsWith("#")) return;

    // Explicit SPA attributes (fast path)
    if (anchor.dataset.spaNav === "overview") {
      e.preventDefault();
      void renderTarget({ view: "overview", moduleId: null, url: SITE_BASE_URL }, { pushHistory: true });
      return;
    }
    const spaMod = anchor.dataset.spaModule;
    if (spaMod && SAFE_MODULE_ID_RE.test(spaMod) && moduleMetaById.has(spaMod)) {
      e.preventDefault();
      const meta = moduleMetaById.get(spaMod);
      const fragment = spaMod === "arena-3d" && ["#arena-action-gallery", "#sec-visual"].includes(anchor.hash) ? anchor.hash : "";
      void renderTarget({ view: "module", moduleId: spaMod, url: resolveSitePath(meta.route) + fragment }, { pushHistory: true });
      return;
    }

    // Generic same-site dashboard link match (excluding /demos/ sandbox)
    let targetUrl;
    try {
      targetUrl = new URL(anchor.href, location.href);
    } catch {
      return;
    }
    if (targetUrl.origin !== location.origin) return;
    const matched = resolveRouteFromUrl(targetUrl.href);
    if (!matched) return;

    e.preventDefault();
    void renderTarget(matched, { pushHistory: true });
  });

  window.addEventListener("popstate", (e) => {
    const st = e.state;
    if (st && st.view === "overview") {
      void renderTarget({ view: "overview", moduleId: null, url: SITE_BASE_URL }, { pushHistory: false, scrollTop: false });
      return;
    }
    if (st && st.view === "module" && SAFE_MODULE_ID_RE.test(st.moduleId || "")) {
      const meta = moduleMetaById.get(st.moduleId);
      const url = meta ? resolveSitePath(meta.route) : location.href;
      void renderTarget({ view: "module", moduleId: st.moduleId, url }, { pushHistory: false, scrollTop: false });
      return;
    }
    const matched = resolveRouteFromUrl(location.href);
    if (matched) {
      void renderTarget(matched, { pushHistory: false, scrollTop: false });
    }
  });
}

async function boot() {
  const initialView = document.documentElement.dataset.view === "module" ? "module" : "overview";
  const initialModule = document.documentElement.dataset.module || "";
  const activeId = initialView === "module" && SAFE_MODULE_ID_RE.test(initialModule) ? initialModule : "overview";

  sharedCtx = await mountSidebarOnce(activeId);
  routeByPath = new Map();
  moduleMetaById = new Map();
  for (const mod of sharedCtx?.registry?.modules || []) {
    moduleMetaById.set(mod.id, mod);
    routeByPath.set(normalizePath(resolveSitePath(mod.route)), mod);
  }

  history.replaceState(
    { view: activeId === "overview" ? "overview" : "module", moduleId: activeId === "overview" ? null : activeId },
    "",
    location.href,
  );

  interceptSpaLinks();

  await renderTarget(
    activeId === "overview"
      ? { view: "overview", moduleId: null, url: SITE_BASE_URL }
      : { view: "module", moduleId: activeId, url: location.href },
    { pushHistory: false, scrollTop: false },
  );
}

boot();
