import { bindings } from "starhermit:input";
import { localizedStyle as __l10nStyle } from "./l10n/font.ts";
// localization-runtime:attached
import { openLocalizedOptions as __l10nOptions } from "./l10n/menu.ts";
// The browser build's DOM shell (index.html + js/ui.js + css/game.css) as
// starhermit:ui, built every frame: the header status bar (title, Coins /
// Earned / Clock / Served chips, the drawer and menu buttons), the left rail
// (objective, progress bar, hint, lesson step), the right rail (the station
// mirror — tray, door queue, every open table with its Serve button, the
// kitchen with Pick up — and the upgrade grid), the action tray over the
// playfield, the countdown banner, the toast and the caption line, and the
// full-window screens (title over its key art, modes, Learn, the Journey
// grid, Practice, Challenges, the daily, settings, help, profile, the
// leaderboard, pause, results with the score table). The browser's media
// queries are layouts picked by the window's logical size: wide (≥ 1024 px:
// both rails docked, swapped when left-handed), compact (rails as drawers
// from the header buttons; "Always show station panel" docks the right one),
// portrait phone (≤ 700 px: the tray's buttons in rows of three across the
// bottom) and short landscape (≤ 500 px tall: the tray a column at the
// right, the title without its key art). The room is framed into what the
// rails and the tray leave (render.frameRoom).
// The browser build's DOM shell (index.html + js/ui.js + css/game.css) as
// starhermit:ui, built every frame: the header status bar (title, Coins /
// Earned / Clock / Served chips, the drawer and menu buttons), the left rail
// (objective, progress bar, hint, lesson step), the right rail (the station
// mirror — tray, door queue, every open table with its Serve button, the
// kitchen with Pick up — and the upgrade grid), the action tray over the
// playfield, the countdown banner, the toast and the caption line, and the
// full-window screens (title over its key art, modes, Learn, the Journey
// grid, Practice, Challenges, the daily, settings, help, profile, the
// leaderboard, pause, results with the score table). The browser's media
// queries are layouts picked by the window's logical size: wide (≥ 1024 px:
// both rails docked, swapped when left-handed), compact (rails as drawers
// from the header buttons; "Always show station panel" docks the right one),
// portrait phone (≤ 700 px: the tray's buttons in rows of three across the
// bottom) and short landscape (≤ 500 px tall: the tray a column at the
// right, the title without its key art). The room is framed into what the
// rails and the tray leave (render.frameRoom).
import { clipboard, frame } from "starhermit:engine";
import * as ui from "starhermit:ui";
import { requestSignIn } from "starhermit:platform";
import { TextureLoader, type Texture } from "starhermit:scene";
import { Content, Rules, Store, type BoardEntry, type Cfg, type Dish, type Guest, type Item, type ServiceOption, type State, type Table } from "./classic.ts";
import { t, tx } from "./i18n.ts";
import * as platform from "./platform.ts";
import * as render from "./render.ts";
import {
  app, backToContext, buyLabel, cfgName, countdownLabel, dispatch, doHint, endGame, fmtClock, game, hintText, keyName, keysText, lessonStepText,
  nextLesson, nextStage, pauseGame, pickupTap, playAgain, restartCurrent, resumeGame, serveTable, settings, showScreen, starsFor, startGame, startPractice,
  campaignRun, changeServicePlan, dishName, kitchenActionLabel, openCampaign, restartCampaign, startCampaignDay,
  toast, toggleSpeed, undo, utcDate, type ScreenName,
} from "./main.ts";

// ------------------------------------------------------------------ layout
interface Layout { lw: number; lh: number; sc: number; wide: boolean; portrait: boolean; shortLand: boolean; ox: number; oy: number }
function layoutNow(): Layout {
  const v = ui.viewport!();
  const lw = Math.max(1, v.width), lh = Math.max(1, v.height), sc = v.scale;
  const shortLand = lw > lh && lh <= 500;
  return { lw, lh, sc, wide: lw >= 1024, portrait: lw <= 700 && lh > lw, shortLand, ox: v.x, oy: v.y };
}
const lastHeight = new Map<string, number>();
const cw = (L: Layout, max: number): number => Math.max(120, Math.min(max, L.lw - (L.portrait ? 26 : 38)));

function textWidth(text: string, style: string | readonly string[], kind?: "button"): number {
  return ui.measureText(text, { ...(kind ? { kind } : {}), style: typeof style === "string" ? style : [...style] }).width / ui.preferences().scale;
}
const buttonWidth = (text: string, style: readonly string[]): number => textWidth(text, style, "button") + 2;

interface Btn { id: string; text: string; style?: string[]; disabled?: boolean; act: () => void }
const PLAIN = ["btn"];
/** A button `width` wide (null: its text's); a label too long for it wraps inside. */
function button(b: Btn, width: number | null = null): void {
  const style = b.style ?? PLAIN;
  const opts: ui.ButtonOptions = b.disabled ? { disabled: true } : {};
  const s: ui.Style = width != null ? { width } : {};
  if (width != null && buttonWidth(b.text, style) > width) {
    const inner = width - 34;
    const bold = style.includes("btn-primary");
    opts.content = () => { ui.paragraph(b.text, inner, bold ? { weight: "700", ...(style.includes("btn-big") ? { size: 18 } : {}) } : {}); };
  }
  if (ui.style(...__l10nStyle(style), __l10nStyle(s)).id(b.id).button(b.text, opts)) b.act();
}
/** Buttons at their own widths in rows that wrap at `width` (CSS flex-wrap). */
function flow(label: string, list: Btn[], width: number, align: "start" | "center" = "start", gap = 9.6): void {
  ui.row(label, () => {
    for (const b of list) button(b, buttonWidth(b.text, b.style ?? PLAIN) > width ? width : null);
  }, { wrap: true, width, gap, justify: align, align: "center" });
}
/** Text up to `width` wide: one label when it fits, else a paragraph. */
function para(text: string, width: number, cls?: string, id?: string, center = false): void {
  if (!text) return;
  const styles: (string | ui.Style)[] = cls ? [cls] : [];
  if (center) styles.push({ text: { align: "center" } });
  let u = ui.style(...__l10nStyle(styles));
  if (id) u = u.id(id);
  if (ui.measureText(text, { style: styles }).width / ui.preferences().scale <= width) u.label(text);
  else u.paragraph(text, width);
}

const TALL_SCREENS = new Set(["help", "results", "profile", "settings", "modes", "learn", "campaign", "journey", "challenge"]);
/** A full-window screen (the browser's `.screen` over `.sheet`): its content
 * centred, scrolling from the top when taller than the window. */
function screen(key: string, L: Layout, build: (width: number) => void, width = cw(L, 720), spacing = 12, align: "start" | "center" = "start"): void {
  const pad = L.portrait ? 16 : 22;
  const avail = Math.max(120, L.lh - pad * 2);
  const h = lastHeight.get(key) ?? (TALL_SCREENS.has(key) ? avail + 1 : 0);
  ui.place(`scr-${key}`, "top-start", () => {
    const body = (): void => {
      const r = ui.column(`${key}-body`, () => build(width), { width, spacing, align });
      lastHeight.set(key, r.height / L.sc);
    };
    if (h > avail) ui.scrollArea(`${key}-scroll`, { width: Math.min(L.lw - 8, width + 16), height: avail }, body);
    else ui.column(`${key}-center`, body, { height: avail, justify: h > avail * 0.72 ? "start" : "center", align: "center" });
  }, { style: "screen", width: L.lw, height: L.lh, align: "center", padding: { top: pad, bottom: pad } });
}
function heading(text: string, cls = "screen-h"): void { ui.style(__l10nStyle(cls)).heading(text); }
function backBtn(id: string, text: string, act: () => void): void { button({ id, text, act }); }
const back = (): void => showScreen("title");

// ------------------------------------------------------------------ art
let keyArt: Texture | null = null, winArt: Texture | null = null, loseArt: Texture | null = null;
export function loadArt(): void {
  const loader = new TextureLoader();
  // Missing art never breaks a screen: it is left out.
  loader.loadAsync("assets/key-art.webp").then((tex) => { keyArt = tex; }, () => undefined);
  loader.loadAsync("assets/results-win.webp").then((tex) => { winArt = tex; }, () => undefined);
  loader.loadAsync("assets/results-lose.webp").then((tex) => { loseArt = tex; }, () => undefined);
}
function art(tex: Texture | null, cls: string, width: number, aspect: number): void {
  if (!tex || tex.width <= 0) return;
  ui.style(__l10nStyle(cls)).image("", tex, { width, height: Math.round(width / aspect) });
}

// ------------------------------------------------------------------ the frame
function firstLabel(name: ScreenName): string | null {
  switch (name) {
    case "title": return t("title.play");
    case "modes": return t("mode.learn");
    case "campaign": return null;
    case "learn": return t("l.serve", null, "Serve a guest");
    case "journey": return t("jcell.aria", { n: 1, name: cfgName(Content.JOURNEY[0]), stars: platform.progress.journeyStars[Content.JOURNEY[0]!.id] ?? 0 });
    case "practice": return t("pd.calm");
    case "challenge": return cfgName(Content.CHALLENGES[0]);
    case "daily": return t(platform.progress.dailiesDone[utcDate()] != null ? "daily.replay" : "daily.start");
    case "settings": return t("set.captions");
    case "help": case "leaderboard": return t("back");
    case "profile": return t("profile.reset");
    case "paused": return t("pause.resume");
    case "results": return null;
  }
}

function drawScreensImmediate(): void {
  const L = layoutNow();
  if (app.focusNext && app.screen && frame().frame - app.openedFrame >= 2) {
    const first = firstLabel(app.screen);
    if (first) ui.setFocus(first);
    app.focusNext = false;
  }
  const g = game;
  if (g) hud(L, g.state);
  if (app.screen) {
    switch (app.screen) {
      case "title": titleScreen(L); break;
      case "modes": modesScreen(L); break;
      case "campaign": campaignScreen(L); break;
      case "learn": learnScreen(L); break;
      case "journey": journeyScreen(L); break;
      case "practice": practiceScreen(L); break;
      case "challenge": challengeScreen(L); break;
      case "daily": dailyScreen(L); break;
      case "settings": settingsScreen(L); break;
      case "help": helpScreen(L); break;
      case "profile": profileScreen(L); break;
      case "leaderboard": leaderboardScreen(L); break;
      case "paused": pauseScreen(L); break;
      case "results": resultsScreen(L); break;
    }
  }
}
let toastH = 40;

// ------------------------------------------------------------------ HUD
/** The playfield (logical, safe-area relative) and the tray's extent, last frame. */
const pf = { x: 0, y: 0, w: 1, h: 1 };
let trayH = 0;
let topH = 48;

function hud(L: Layout, st: State): void {
  const g = game!;
  const cfg = g.cfg;
  // --- header status bar
  const hasUpgrades = (["capacity", "helper", "stove", "expand"] as Item[]).some((it) => cfg.mechanics[it]);
  const chips: { id: string; label: string; value: string; cls: string }[] = [];
  if (hasUpgrades) chips.push({ id: "chip-coins", label: t("chip.coins"), value: String(st.coins), cls: "chip-value" });
  chips.push(
    { id: "chip-earned", label: t("chip.earned"), value: st.earned + (cfg.goal > 0 ? "/" + cfg.goal : ""), cls: cfg.goal > 0 && st.earned >= cfg.goal ? "chip-ok" : "chip-value" },
    { id: "chip-clock", label: "", value: fmtClock(Math.max(0, (st.dayTicks - st.tick) * Rules.TICK_MS)), cls: (st.dayTicks - st.tick) * Rules.TICK_MS < 30000 ? "chip-low" : "chip-value" },
    { id: "chip-served", label: t("chip.served"), value: String(st.score.served), cls: "chip-value" },
  );
  // The carried dishes (the Pick up icon, no new text); lit while the tray holds one.
  const carried = st.waiters[0]!;
  chips.push({ id: "chip-tray", label: "", value: `🍽 ${carried.carrying}/${carried.capacity}`, cls: carried.carrying > 0 ? "chip-ok" : "chip-value" });
  const compact = !L.wide;
  const docked = compact && !!settings.boardMirror;
  if (compact && !docked && !st.kitchen) {
    chips.push({ id: "chip-stock", label: t("service.kitchen", null, "Kitchen"), value: String(st.stock), cls: st.stock > 0 ? "chip-ok" : "chip-value" });
  }
  if (g.streak >= 2) {
    chips.push({ id: "chip-streak", label: "", value: `★ ×${g.streak}`, cls: "chip-ok" });
  }
  const chipW = (c: (typeof chips)[number]): number => (c.label ? textWidth(c.label, "chip-label") + 5 : 0) + textWidth(c.value, c.cls) + 26;
  const canBuyAny = (["capacity", "helper", "stove", "expand"] as Item[]).some((it) => cfg.mechanics[it] && Rules.buyInfo(st, it).ok);
  const btns: Btn[] = [];
  if (compact) {
    btns.push({ id: "btn-drawer-left", text: t("rail.objective"), style: ["btn", "btn-icon", "btn-small"], act: () => { app.drawer = app.drawer === "left" ? null : "left"; } });
    if (!docked) btns.push({ id: "btn-drawer-right", text: t("rail.stations"), style: ["btn", "btn-icon", "btn-small", ...(canBuyAny ? ["btn-primary"] : [])], act: () => { app.drawer = app.drawer === "right" ? null : "right"; } });
  }
  btns.push({ id: "btn-menu", text: t("aria.menu"), style: ["btn", "btn-icon", "btn-small"], act: () => { if (game && !game.over) pauseGame(); else showScreen("title"); } });
  const brandW = textWidth("Bistro Builder", "brand") + (L.portrait ? 0 : textWidth(t("shell.sub"), "brand-sub") + 8);
  const btnsW = btns.reduce((n, b) => n + buttonWidth(b.text, b.style!) + 8, 0);
  const chipsW = chips.reduce((n, c) => n + chipW(c) + 9.6, 0);
  const inner = L.lw - 25.6;
  const oneRow = brandW + chipsW + btnsW + 20 <= inner;
  const brandFits = brandW + btnsW + 12 <= inner;
  const drawChip = (c: (typeof chips)[number]): void => {
    ui.row(c.id, () => {
      if (c.label) ui.style(__l10nStyle("chip-label")).label(c.label);
      ui.style(__l10nStyle(c.cls)).id(`${c.id}-v`).label(c.value);
    }, { style: "stat-chip", spacing: 5, align: "center" });
  };
  const chipRow = (label: string, subset: (typeof chips) = chips): void => {
    // the chips wrap (they never cut off)
    const rows: (typeof chips)[] = [[]];
    let used = 0;
    for (const c of subset) {
      const w = chipW(c);
      if (rows[rows.length - 1]!.length && used + w + 9.6 > inner) { rows.push([]); used = 0; }
      used += w + 9.6;
      rows[rows.length - 1]!.push(c);
    }
    ui.column(label, () => {
      rows.forEach((row, ri) => ui.row(`${label}-${ri}`, () => {
        for (const c of row) drawChip(c);
      }, { spacing: 9.6, align: "center" }));
    }, { spacing: 6 });
  };
  const brand = (): void => {
    ui.row("brand", () => {
      ui.style(__l10nStyle("brand")).label("Bistro Builder");
      if (!L.portrait) ui.style(__l10nStyle("brand-sub")).label(t("shell.sub"));
    }, { spacing: 8, align: "center" });
  };
  const buttons = (width?: number): void => {
    ui.row("top-btns", () => {
      for (const b of btns) { if (ui.style(...__l10nStyle(b.style!)).id(b.id).button(b.text)) { b.act(); ui.setFocus(null); } }
    }, { spacing: 8, align: "center", ...(width ? { width, wrap: true, justify: "end" } : {}) });
  };
  const clockChip = chips.find((c) => c.id === "chip-clock");
  const top = ui.place("topbar", "top-start", () => {
    if (oneRow) {
      ui.row("top-row", () => { brand(); chipRow("chips"); ui.spacer(); buttons(); }, { width: inner, spacing: 9.6, align: "center" });
    } else {
      ui.column("top-col", () => {
        if (brandFits) {
          ui.row("top-row", () => { brand(); ui.spacer(); buttons(); }, { width: inner, spacing: 9.6, align: "center" });
          chipRow("chips");
        } else if (clockChip && chipW(clockChip) + btnsW + 12 <= inner) {
          ui.row("top-row", () => { drawChip(clockChip); ui.spacer(); buttons(); }, { width: inner, spacing: 8, align: "center" });
          chipRow("chips", chips.filter((c) => c.id !== "chip-clock"));
        } else {
          buttons(inner);
          chipRow("chips");
        }
      }, { spacing: 6, width: inner });
    }
    if (st.kitchen && compact && !docked) serviceOrders(st, inner);
  }, { style: "topbar", width: L.lw });
  topH = top.height / L.sc;

  // --- rails
  const leftHanded = !!settings.leftHanded;
  const railH = L.lh - topH;
  const leftW = L.wide ? 240 : 0;
  const rightW = L.wide || docked ? 260 : 0;
  // left-handed: the action panel (stations) sits under the left hand
  const objX = leftHanded ? L.lw - leftW : 0;
  const staX = leftHanded ? 0 : L.lw - rightW;
  if (leftW) rail("rail-left", objX, topH, leftW, railH, "rail", () => objectiveRail(leftW - 25.6, st));
  if (rightW) rail("rail-right", staX, topH, rightW, railH, "rail", () => stationsRail(rightW - 25.6, st, L.wide));
  const occL = (leftHanded ? rightW : leftW), occR = (leftHanded ? leftW : rightW);
  pf.x = occL; pf.y = topH; pf.w = Math.max(1, L.lw - occL - occR); pf.h = Math.max(1, railH);

  // --- the action tray over the playfield
  const kb = (action: string): string => (L.wide ? ` [${keyName(action)}]` : "");
  const items: Btn[] = [
    { id: "btn-pickup", text: tx("hud.pickup") + kb("pickup"), act: pickupTap },
    { id: "btn-hint", text: tx("hud.hint") + kb("hint"), act: doHint },
  ];
  if (cfg.kitchen?.prep && compact && !docked) {
    items[0] = { id: "btn-kitchen", text: t("service.kitchen", null, "Kitchen"), act: () => { app.drawer = app.drawer === "kitchen" ? null : "kitchen"; } };
  }
  if (cfg.mechanics.undo) items.push({ id: "btn-rewind", text: tx("hud.rewind") + kb("undo"), act: undo });
  items.push({ id: "btn-speed", text: tx("hud.speed") + (g.speed === 2 ? " 2×" : " 1×") + kb("speed"), act: toggleSpeed });
  if (!L.portrait) items.push({ id: "btn-pause", text: tx("hud.pause") + kb("pause"), act: pauseGame });
  const canPickNow = st.stock > 0 && carried.carrying < carried.capacity;
  const anyWaitingNow = st.tables.some((tb) => tb.open && st.guests.some((gu) => gu.tableId === tb.id && gu.status === "seated"));
  const tap = (b: Btn, width: number | null): void => {
    const baseStyle: ui.Style = width != null ? { width } : {};
    if (L.portrait && items.length >= 4) Object.assign(baseStyle, { padding: { start: 4, end: 4, top: 8, bottom: 8 }, text: { size: 13 } });
    const dimPickup = b.id === "btn-pickup" && !canPickNow;
    const speedActive = b.id === "btn-speed" && g.speed === 2;
    const primary = b.id === "btn-pickup" && canPickNow && !anyWaitingNow;
    const cls = primary ? ["btn", "btn-hud", "btn-primary"] : ["btn", "btn-hud"];
    if (dimPickup) baseStyle.opacity = 0.58;
    if (speedActive) {
      baseStyle.border = { width: 2, color: "$accent" };
      baseStyle.text = { ...(baseStyle.text ?? {}), color: "$accent" };
    }
    if (ui.style(...__l10nStyle(cls), __l10nStyle(baseStyle)).id(b.id).button(b.text)) { b.act(); ui.setFocus(null); }
  };
  let camRect = { ...pf };
  const liveHint = (): string => {
    const h = Rules.hint(st);
    if (g.countdown && h.key === "hint.upgrade") return t("banner.start");
    return hintText(h);
  };
  // Compact/portrait always-visible status/lesson strip above the 3D room (hidden once round/lesson ends)
  let stripH = 0;
  if (compact && !L.shortLand && !app.screen && !g.over && g.lessonEndIn < 0) {
    const sw = pf.w - 20;
    const sr = ui.place("compact-strip", { anchor: "top-start", x: pf.x + 10, y: pf.y + 8 }, () => {
      ui.column("compact-strip-body", () => {
        if (g.lesson && g.lesson.steps[g.lesson.step]) {
          const titleLine = t("lesson.prefix", { title: t("l." + g.lesson!.id, null, g.lesson!.title) }).replace(/\s*[—–-]\s*$/, "");
          para(titleLine, sw - 16, "lesson-strong", "strip-lesson-title");
          para(lessonStepText(), sw - 16, "lesson-text", "strip-lesson-text");
        } else {
          if (cfg.goal > 0) {
            const frac = Math.min(1, st.earned / cfg.goal);
            ui.stack("strip-progress", () => {
              ui.column("strip-progress-fill", () => undefined, { style: "progress-fill", width: Math.max(frac > 0 ? 8 : 0, (sw - 16) * frac), height: 6 });
            }, { style: "progress-track", width: sw - 16, height: 6, align: "start" });
          }
          para(liveHint(), sw - 16, "hint-line", "strip-hint");
        }
      }, { style: g.lesson ? "lesson-step" : "objective", width: sw, spacing: 4 });
    });
    stripH = sr.height / L.sc + 12;
    camRect = { ...camRect, y: camRect.y + stripH, h: Math.max(1, camRect.h - stripH) };
  }
  if (L.shortLand) {
    const colW = Math.min(pf.w * 0.4, Math.max(...items.map((b) => buttonWidth(b.text, ["btn", "btn-hud"]))));
    const r = ui.place("tray", { anchor: "top-start", x: pf.x + pf.w - colW - 6.4, y: pf.y + pf.h / 2 - (lastHeight.get("tray") ?? 200) / 2 }, () => {
      ui.column("tray-col", () => { for (const b of items) tap(b, colW); }, { spacing: 8, width: colW });
    });
    lastHeight.set("tray", r.height / L.sc);
    trayH = 0;
    camRect = { ...camRect, w: Math.max(1, camRect.w - colW - 12) };
  } else {
    const avail = pf.w - 16;
    let rows: Btn[][];
    let width: number | null = null;
    if (L.portrait) {
      // phones: fit up to 4 buttons on 1 crisp single row across the thumb zone
      const cols = Math.min(items.length, 4);
      width = Math.floor((avail - (cols - 1) * 6) / cols);
      rows = items.length <= 4 ? [items] : [items.slice(0, 3), items.slice(3)];
    } else {
      rows = [[]];
      let used = 0;
      for (const b of items) {
        const bw = buttonWidth(b.text, ["btn", "btn-hud"]);
        if (rows[rows.length - 1]!.length && used + 8 + bw > avail) { rows.push([]); used = 0; }
        used += (rows[rows.length - 1]!.length ? 8 : 0) + bw;
        rows[rows.length - 1]!.push(b);
      }
    }
    // Portrait quick-serve row right above the thumb tray whenever guests are waiting and serveable
    const quickTables = L.portrait && !app.screen && (st.stock + carried.carrying > 0)
      ? st.tables.filter((tb) => tb.open && st.guests.some((gu) => gu.tableId === tb.id && gu.status === "seated")).slice(0, 4)
      : [];
    const h = lastHeight.get("tray") ?? 52;
    const r = ui.place("tray", { anchor: "top-start", x: pf.x + 8, y: pf.y + pf.h - h - 9.6 }, () => {
      ui.column("tray-col", () => {
        if (quickTables.length) {
          ui.row("quick-serve-row", () => {
            for (const tb of quickTables) {
              const gu = st.guests.find((x) => x.tableId === tb.id && x.status === "seated")!;
              const urgent = gu.patience / gu.maxPatience < 0.3;
              const lbl = `${t("m.serve")} ${tb.id + 1} · ${Math.ceil(gu.patience / 10)}s`;
              if (ui.style(...__l10nStyle(["btn", "btn-small", "btn-primary"])).id(`quick-table-${tb.id}`).button(urgent ? `! ${lbl}` : lbl, { disabled: !!g.countdown })) {
                serveTable(tb.id);
                ui.setFocus(null);
              }
            }
          }, { spacing: 6, wrap: true, width: avail, justify: "center" });
        }
        rows.forEach((row, i) => ui.row(`tray-${i}`, () => { for (const b of row) tap(b, width); }, { spacing: L.portrait ? 6 : 8 }));
      }, { spacing: 8, align: "center", width: avail });
    });
    lastHeight.set("tray", r.height / L.sc);
    trayH = r.height / L.sc + 9.6;
    camRect = { ...camRect, h: Math.max(1, camRect.h - trayH) };
  }
  app.toastOffset = Math.ceil(trayH) + (L.portrait && anyWaitingNow ? 26 : 16);

  // --- floating world-projected coin / tip / streak popups
  const tNow = frame().time;
  if (g.pops.length && !app.screen) {
    for (let i = g.pops.length - 1; i >= 0; i--) {
      const pop = g.pops[i]!;
      const age = tNow - pop.born;
      if (age >= pop.dur) { g.pops.splice(i, 1); continue; }
      const frac = Math.min(1, Math.max(0, age / pop.dur));
      const proj = pop.table != null ? render.projectTable(pop.table) : null;
      const lx = proj ? (proj.x - L.ox) / L.sc : pf.x + pf.w / 2;
      const ly = (proj ? (proj.y - L.oy) / L.sc : pf.y + pf.h * 0.35) - frac * 38;
      const popW = 120;
      const px = Math.max(pf.x + 8, Math.min(pf.x + pf.w - popW - 8, lx - popW / 2));
      const py = Math.max(pf.y + 8, Math.min(pf.y + pf.h - trayH - 36, ly - 18));
      const cls = pop.kind === "loss" ? "chip-low" : "chip-ok";
      ui.place(`pop-${pop.id}`, { anchor: "top-start", x: px, y: py }, () => {
        ui.column(`pop-c-${pop.id}`, () => {
          ui.style(__l10nStyle(cls)).label(pop.text);
          if (pop.sub) ui.style(__l10nStyle("mini")).label(pop.sub);
        }, { style: "stat-chip", align: "center", spacing: 0 });
      }, { width: popW, align: "center" });
    }
  }

  // --- banner (persistent during countdown so low-FPS devices never show a silent freeze), caption line
  const banText = !app.screen ? (app.banner?.text ?? countdownLabel(g)) : null;
  if (banText) {
    ui.place("banner", { anchor: "top-start", x: pf.x, y: pf.y + stripH + pf.h * 0.08 }, () => {
      ui.style(__l10nStyle("banner")).label(banText);
    }, { width: pf.w, align: "center" });
  }
  if (app.caption) {
    const w = Math.min(pf.w * 0.9, 480);
    ui.place("caption", { anchor: "top-start", x: pf.x + (pf.w - w) / 2, y: pf.y + pf.h - trayH - 16 - toastH - 34 }, () => {
      para(app.caption!.text, w - 22, "caption-line", "caption-text");
    }, { width: w, align: "center" });
  }

  // --- compact: the rails as drawers from the header buttons (with subtle scrim behind)
  if (compact && app.drawer && !app.screen) {
    const w = Math.min(300, L.lw * 0.84);
    const left = app.drawer === "left";
    const fromLeft = left !== leftHanded;
    ui.place("drawer-scrim", { anchor: "top-start", x: 0, y: topH }, () => {
      if (ui.style({ width: L.lw, height: Math.max(1, railH - trayH), background: "rgba(10,8,6,0.58)", border: { width: 0, color: "transparent" }, radius: 0 }).id("btn-drawer-scrim").button("")) {
        app.drawer = null;
      }
    });
    rail("drawer", fromLeft ? 0 : L.lw - w, topH, w, Math.max(1, railH - trayH), "rail-drawer", () => {
      button({ id: "btn-close-drawer", text: t("back"), style: ["btn", "btn-small"], act: () => { app.drawer = null; } });
      if (left) objectiveRail(w - 25.6, st);
      else if (app.drawer === "kitchen" && st.kitchen) kitchenStations(w - 25.6, st);
      else stationsRail(w - 25.6, st, false);
    });
  }

  // --- the room in what is left
  const f = frame();
  render.frameRoom({ x: L.ox + camRect.x * L.sc, y: L.oy + camRect.y * L.sc, w: Math.max(1, camRect.w * L.sc), h: Math.max(1, camRect.h * L.sc) }, f.width, f.height);
}

/** A rail (or drawer): a fixed column at x, y; its content scrolls when taller. */
function rail(key: string, x: number, y: number, w: number, h: number, cls: string, build: () => void): void {
  const inner = lastHeight.get(key) ?? 0;
  ui.place(key, { anchor: "top-start", x, y }, () => {
    const body = (): void => {
      const r = ui.column(`${key}-body`, build, { spacing: 9.6, width: w - 25.6 });
      lastHeight.set(key, r.height / ui.preferences().scale);
    };
    if (inner > h - 25.6) ui.scrollArea(`${key}-scroll`, { width: w - 12.8, height: h - 25.6 }, body);
    else body();
  }, { style: cls, width: w, height: h });
}

function objectiveRail(w: number, st: State): void {
  const g = game!, cfg = g.cfg;
  ui.style(__l10nStyle("rail-h")).label(t("rail.objective"));
  ui.column("objective", () => {
    para(cfg.goal > 0 ? t("obj.goal", { earned: st.earned, goal: cfg.goal }) : t("obj.earned", { n: st.earned }), w - 25.6, "objective-big", "obj-big");
    para(t("obj.seed", { name: cfgName(cfg), seed: (cfg.seed >>> 0).toString(36) }), w - 25.6, "mini", "obj-seed");
  }, { style: "objective", width: w, spacing: 2 });
  const frac = cfg.goal > 0 ? Math.min(1, st.earned / cfg.goal) : 0;
  ui.stack("progress", () => {
    ui.column("progress-fill", () => undefined, { style: "progress-fill", width: Math.max(frac > 0 ? 8 : 0, w * frac), height: 8 });
  }, { style: "progress-track", width: w, height: 8, align: "start" });
  ui.style(__l10nStyle("rail-h")).label(t("rail.hint"));
  const hNow = Rules.hint(st);
  para(g.countdown && hNow.key === "hint.upgrade" ? t("banner.start") : hintText(hNow), w, "hint-line", "hint-line");
  if (g.lesson && g.lesson.steps[g.lesson.step]) {
    ui.column("lesson-step", () => {
      para(t("lesson.prefix", { title: t("l." + g.lesson!.id, null, g.lesson!.title) }), w - 24, "lesson-strong", "lesson-title");
      para(lessonStepText(), w - 24, "lesson-text", "lesson-text");
    }, { style: "lesson-step", width: w, spacing: 2 });
  } else if (cfg.goal > 0 || cfg.ranked) {
    // Unified live score & target card (actual earned points, zero competing Total lines)
    const basePts = st.score.servePoints;
    const tipPts = st.score.tips;
    const lostPts = -10 * st.score.lost;
    const liveTotal = basePts + tipPts + lostPts;
    const rivals = cfg.ranked ? Content.rivalScores(cfg).sort((a, b) => b.score - a.score) : [];
    const topRival = rivals[0];
    const scoreRows: [string, string][] = [
      [t("r.served"), `+${basePts}`],
      [t("r.tips"), `+${tipPts}`],
      ...(st.score.lost > 0 ? [[t("r.lost"), String(lostPts)] as [string, string]] : []),
      [t("r.total"), String(liveTotal)],
    ];
    ui.style(__l10nStyle("rail-h")).label(t("r.total"));
    ui.column("live-score-card", () => {
      ui.grid("live-score-grid", () => {
        for (const [k, v] of scoreRows) {
          ui.style(__l10nStyle("mini")).label(k);
          ui.style(__l10nStyle(k === t("r.total") ? "chip-value" : "mini")).label(v);
        }
      }, { columns: [{ fr: 1 }, "auto"], gap: 4, width: w - 24 });
      if (topRival) para(`#1 ${topRival.name} · ${topRival.score}`, w - 24, "mini", "obj-rival");
      else if (cfg.par && cfg.par.score > 0) para(t("r.par", { stars: "★★★", n: cfg.par.score }), w - 24, "mini", "obj-par");
    }, { style: "objective", width: w, spacing: 4 });
  }
}

function orderLabel(guest: Guest): string {
  const delivered = [...(guest.delivered ?? [])];
  return (guest.order ?? []).map((dish) => {
    const at = delivered.indexOf(dish);
    if (at >= 0) delivered.splice(at, 1);
    return (at >= 0 ? "✓ " : "") + dishName(dish);
  }).join(" + ");
}

function serviceOrders(state: State, width: number): void {
  const standing = state.guests.filter((guest) => guest.status === "seated" && guest.order && guest.tableId != null)
    .sort((a, b) => a.patience - b.patience);
  if (!standing.length) return;
  const shown = standing.slice(0, 2).map((guest) => {
    const n = guest.tableId! + 1;
    const order = orderLabel(guest);
    return t("service.order", { n, order }, `Table ${n}: ${order}`);
  });
  if (standing.length > shown.length) shown.push(`+${standing.length - shown.length}`);
  ui.style(__l10nStyle("mini")).paragraph(shown.join(" · "), width);
}

function guestStatus(state: State, table: Table): { label: string; cls: string } {
  if (!table.open) return { label: t("st.walled"), cls: "closed" };
  if (table.guestId == null && table.reservedBy == null) return { label: t("st.free"), cls: "free" };
  for (const g of state.guests) {
    if (g.tableId !== table.id) continue;
    if (g.status === "eating") return { label: t("st.eating"), cls: "eating" };
    if (g.status === "seated") {
      const time = t("st.waiting", { s: Math.ceil(g.patience / 10) });
      return { label: g.order ? `${orderLabel(g)} · ${time}` : time,
        cls: g.patience / g.maxPatience < 0.3 ? "urgent" : "waiting" };
    }
    return { label: t("st.seating"), cls: "free" };
  }
  return { label: t("st.free"), cls: "free" };
}

function stationsRail(w: number, st: State, wide = false): void {
  const p = st.waiters[0]!;
  ui.style(__l10nStyle("rail-h")).label(t("rail.stations"));
  para(t("m.tray", { c: p.carrying, cap: p.capacity, s: st.stock }), w, "mirror-tray", "mirror-tray");
  if (p.tray?.length) {
    flow("tray-dishes", [...new Set(p.tray)].map((dish) => {
      const name = dishName(dish);
      const n = p.tray!.filter((item) => item === dish).length;
      return { id: `tray-${dish}`, text: n > 1 ? `${name} ×${n}` : name,
        style: ["btn", "btn-small", ...(app.trayDish === dish ? ["btn-primary"] : [])],
        act: () => { app.trayDish = app.trayDish === dish ? null : dish; } };
    }), w);
  }
  const queue = st.guests.filter((g) => g.status === "queue" && g.tableId == null).length;
  para(t(queue === 1 ? "m.door1" : "m.doorN", { n: queue }), w, "mini", "mirror-door");
  const anyWaiting = st.tables.some((tb) => tb.open && st.guests.some((gu) => gu.tableId === tb.id && gu.status === "seated"));
  ui.column("stations", () => {
    for (const table of st.tables) {
      if (!table.open) continue;
      const s = guestStatus(st, table);
      const serve = s.cls === "waiting" || s.cls === "urgent";
      const baseLabel = t("m.table", { n: table.id + 1, status: s.label });
      const label = wide ? (serve ? `[${table.id + 1}] ${s.label}` : `[${table.id + 1}] ${baseLabel}`) : baseLabel;
      const bw = serve ? buttonWidth(t("m.serve"), ["btn", "btn-small"]) : 0;
      const serveCls = s.cls === "urgent" || (serve && st.stock + p.carrying > 0) ? ["btn", "btn-small", "btn-primary"] : ["btn", "btn-small"];
      ui.row(`station-${table.id}`, () => {
        para(label, w - 22 - bw - 8, s.cls === "urgent" ? "station-label-urgent" : "station-label", `station-${table.id}-l`);
        if (serve && ui.style(...__l10nStyle(serveCls)).id(`serve-${table.id}`).button(t("m.serve"), { tooltip: t("m.serveAria", { n: table.id + 1 }) })) serveTable(table.id);
      }, { style: "station-" + s.cls, width: w, justify: "space-between", align: "center", spacing: 8 });
    }
    if (st.kitchen) {
      kitchenStations(w, st);
      return;
    }
    const canPick = st.stock > 0 && p.carrying < p.capacity;
    const pw = buttonWidth(t("m.pickup"), ["btn", "btn-small"]);
    const maxProg = Math.max(0, ...st.stoves.map((s) => s.progress));
    const pickCls = canPick && !anyWaiting ? ["btn", "btn-small", "btn-primary"] : ["btn", "btn-small"];
    ui.column("station-kitchen-wrap", () => {
      ui.row("station-kitchen", () => {
        para(t("m.kitchen", { n: st.stock }), w - 22 - pw - 8, "station-label", "station-kitchen-l");
        if (ui.style(...__l10nStyle(pickCls)).id("mirror-pickup").button(t("m.pickup"), { disabled: !canPick })) dispatch({ type: "pickup" });
      }, { width: w - 16, justify: "space-between", align: "center", spacing: 8 });
      if (maxProg > 0) {
        const frac = Math.min(1, maxProg / 40);
        const bw = Math.max(40, w - 20);
        ui.stack("kitchen-cook-bar", () => {
          ui.column("kitchen-cook-fill", () => undefined, { style: "progress-fill", width: Math.max(6, bw * frac), height: 5 });
        }, { style: "progress-track", width: bw, height: 5, align: "start" });
      }
    }, { style: "station", width: w, spacing: 5 });
  }, { spacing: 5.6, width: w });
  const items = (["capacity", "helper", "stove", "expand"] as Item[]).filter((i) => st.cfg.mechanics[i]);
  if (items.length) {
    ui.style(__l10nStyle("rail-h")).label(t("rail.upgrades"));
    const cellW = (w - 6.4) / 2;
    const locked = !!game?.countdown;
    const effectTag: Record<Item, string> = { capacity: "+1", helper: "AI", stove: "+1", expand: `+${st.cfg.expandSize}` };
    const buyAction: Record<Item, string> = { capacity: "buy_tray", helper: "buy_helper", stove: "buy_stove", expand: "buy_expand" };
    ui.grid("upgrades", () => {
      for (const item of items) {
        const info = Rules.buyInfo(st, item);
        const label = buyLabel(item);
        const cost = info.ok ? info.cost + "c" : info.reason === "cap-reached" ? t("buy.max") : info.cost != null ? info.cost + "c" : "—";
        const keyHint = wide ? ` [${keyName(buyAction[item])}]` : "";
        const sub = `${effectTag[item]} · ${cost}${keyHint}`;
        const affordable = info.ok && !locked;
        const cardStyle: ui.Style = affordable ? { width: cellW, border: { width: 2, color: "$accent" } } : { width: cellW };
        const clicked = ui.style(__l10nStyle("btn"), __l10nStyle("btn-upgrade"), __l10nStyle(cardStyle)).id(`buy-${item}`).button(`${label} ${cost}`, {
          disabled: !affordable,
          content: () => {
            ui.column(`buy-${item}-face`, () => {
              if (textWidth(label, "text") <= cellW - 12) ui.label(label, { size: 13.2 }); else ui.paragraph(label, cellW - 12, { size: 13.2 });
              ui.style(__l10nStyle("cost")).label(sub);
            }, { align: "center", spacing: 1 });
          },
        });
        if (clicked) dispatch({ type: "buy", item });
      }
    }, { columns: 2, gap: 6.4, width: w });
  }
}

function kitchenStations(w: number, st: State): void {
  const kitchen = st.kitchen!;
  const items = [...(st.cfg.kitchen?.menu ?? [])] as Dish[];
  if (st.cfg.kitchen?.extras) items.push("side");
  const actions = Rules.legalActions(st).filter((act) => act.type !== "serve" && act.type !== "buy");
  const stock = items.map((dish) => `${dishName(dish)} ${kitchen.stock[dish] ?? 0}`).join(" · ");
  const stored = items.filter((dish) => kitchen.prepared[dish] > 0).map((dish) => `${dishName(dish)} ${kitchen.prepared[dish]}`).join(" · ");
  ui.style(__l10nStyle("rail-h")).label(t("service.kitchen", null, "Kitchen"));
  para(stock, w, "mini", "kitchen-stock");
  if (st.cfg.kitchen?.prep) {
    const { cold, hot } = kitchen.ingredients;
    para(t("service.ingredients", { cold, hot }, `Cold pan ${cold} · Hot pan ${hot}`), w, "mini", "kitchen-pans");
    if (stored) para(t("service.prepared", { items: stored }, `Prepped: ${stored}`), w, "mini", "kitchen-prepared");
  }
  if (st.stoves.some((stove) => stove.dish)) {
    para(t("hint.cooking"), w, "mini", "kitchen-cooking");
  }
  const equipment = st.equipment;
  if (equipment?.closing) para(t("service.closing", null, "Closing checks"), w, "mini", "kitchen-closing");
  if (equipment?.passDirt) para(t("service.dirty", null, "Pass needs wiping"), w, "mini", "kitchen-dirty");
  if (equipment?.belt) {
    const name = dishName(equipment.belt.dish);
    const n = equipment.belt.table + 1;
    para(t("service.onBelt", { dish: name, n }, `${name} on the belt for table ${n}`), w, "mini", "kitchen-belt");
  }
  const task = st.waiters[0]?.task;
  for (let i = 0; i < actions.length; i++) {
    const act = actions[i]!;
    if (act.type === "pickup" && !act.dish) continue;
    const label = kitchenActionLabel(act);
    const { type, dish, table, stove, appliance } = act;
    const pending = type === "prep" && task?.kind === "prep" && task.dish === dish;
    button({ id: `kitchen-${type}-${dish ?? appliance ?? stove ?? "pass"}-${table ?? i}`, text: pending ? `${label}…` : label, style: ["btn", "btn-small"],
      act: () => dispatch({ type, dish, table, stove, appliance }) }, w);
  }
}

// ------------------------------------------------------------------ screens
function accountLine(): string {
  if (app.signedOut) return t("starhermit.signedOut");
  const name = platform.displayName();
  if (!name) return t("acct.offline");
  const s = platform.syncState();
  return t("acct.playingAs", { name }) + " · " + (s === "error" ? t("acct.syncOff") : s === "saving" ? t("acct.saving") : t("acct.synced"));
}

function titleScreen(L: Layout): void {
  screen("title", L, (w) => {
    ui.column("title-hero", () => {
      if (!L.shortLand) art(keyArt, "key-art", Math.min(w, L.lh < 560 ? 300 : 560), 1200 / 672);
      ui.style(__l10nStyle("logo"), __l10nStyle(L.shortLand || L.portrait ? "logo-compact" : null)).label("Bistro Builder");
      para(t("title.tagline"), Math.min(w, 46 * 8.5), "tagline", "tagline", true);
    }, { align: "center", spacing: 8, width: w });
    button({ id: "btn-play", text: t("title.play"), style: ["btn", "btn-primary", "btn-big"], act: () => showScreen("modes") });
    flow("title-menu", [
      { id: "btn-learn", text: t("mode.learn"), act: () => showScreen("learn") },
      { id: "btn-daily", text: t("menu.daily"), act: () => showScreen("daily") },
      { id: "btn-journey", text: t("menu.journey"), act: () => showScreen("journey") },
      { id: "btn-campaign", text: t("service.title", null, "Service run"), act: openCampaign },
      { id: "btn-profile", text: t("menu.profile"), act: () => showScreen("profile") },
      { id: "btn-leaderboard", text: t("menu.leaderboard"), act: () => showScreen("leaderboard") },
      { id: "btn-settings", text: t("menu.settings"), act: () => showScreen("settings") },
      { id: "btn-help", text: t("menu.help"), act: () => showScreen("help") },
    ], w, "center");
    para(accountLine(), w, "mini", "account-line", true);
    const account: Btn[] = [];
    if (!platform.signedIn()) account.push({ id: "btn-sign-in", text: t("starhermit.signIn"), act: () => { void requestSignIn().catch(() => undefined); } });
    const link = platform.inviteLink();
    if (link) {
      account.push({
        id: "btn-invite", text: t("starhermit.invite"),
        act: () => { try { clipboard.writeText(link); toast(t("starhermit.inviteCopied")); } catch { toast(t("starhermit.inviteLink", { link })); } },
      });
    }
    if (account.length) flow("title-account", account, w, "center");
    if (Object.keys(platform.progress.tutorialDone).length < 5) para(t("title.newTip"), w, "mini", "title-tip", true);
  }, cw(L, 720), L.shortLand ? 8 : 12, "center");
}

/** A card button: a title, a description and an optional meta line. */
function card(id: string, title: string, desc: string, meta: string, w: number, act: () => void): void {
  const inner = w - 34;
  const clicked = ui.style(__l10nStyle("card"), __l10nStyle({ width: w })).id(id).button(title, {
    content: () => {
      ui.column(`${id}-face`, () => {
        para(title, inner, "card-title");
        if (desc) ui.style(__l10nStyle("card-desc")).paragraph(desc, inner);
        if (meta) para(meta, inner, "card-meta");
      }, { spacing: 3, width: inner });
    },
  });
  if (clicked) act();
}

function modesScreen(L: Layout): void {
  screen("modes", L, (w) => {
    heading(t("modes.title"));
    for (const [id, ranked] of [["learn", false], ["journey", false], ["daily", true], ["practice", false], ["challenge", true]] as [ScreenName, boolean][]) {
      card(`mode-${id}`, t("mode." + id), t("mode." + id + ".d"), t("mode." + id + ".dur") + "   " + tx(ranked ? "mode.ranked" : "mode.casual"), w, () => showScreen(id));
    }
    card("mode-campaign", t("service.title", null, "Service run"), t("service.desc", null, "Plan the menu and work through three dining rooms."), t("mode.journey.dur") + "   " + tx("mode.casual"), w, openCampaign);
    backBtn("btn-modes-back", t("back"), back);
  });
}
const toModes = (): void => showScreen("modes");

function campaignScreen(L: Layout): void {
  const run = campaignRun();
  const plan = app.servicePlan;
  if (!run || !plan) return;
  const room = Content.campaignRoom(run);
  screen("campaign", L, (w) => {
    heading(t("service.title", null, "Service run"));
    if (!room) {
      para(t("service.complete", null, "All rooms served."), w);
      button({ id: "btn-run-again", text: t("service.newRun", null, "New run"), act: restartCampaign }, w);
      backBtn("btn-run-back", t("back"), back);
      return;
    }
    const roomName = t(`service.room.${room.id}`, null, room.name);
    const day = run.day + 1;
    const total = Content.DINING_ROOMS.reduce((days, entry) => days + entry.days, 0);
    para(t("service.stage", { room: roomName, day, total }, `${roomName} · Service ${day} of ${total}`), w, "tagline");
    const cfg = Content.campaignCfg(run, plan);
    if (cfg) {
      const goal = cfg.goal, seats = plan.seats.length, price = cfg.price;
      para(t("service.target", { goal, seats, price }, `${goal} coins to win · ${seats} tables · ${price} coins per order`), w, "mini");
    }
    heading(t("service.recipes", null, "Recipe book"), "rail-h");
    flow("plan-dishes", run.unlocked.map((dish) => {
      const chosen = plan.menu.includes(dish);
      const lockedMin = chosen && plan.menu.length === 2;
      return { id: `plan-dish-${dish}`, text: dishName(dish), style: ["btn", "btn-small", ...(chosen ? ["btn-primary"] : [])],
        act: () => { if (!lockedMin) changeServicePlan({ menu: chosen ? plan.menu.filter((item) => item !== dish) : [...plan.menu, dish] }); } };
    }), w);
    heading(t("service.seating", null, "Open tables"), "rail-h");
    flow("plan-tables", room.seatNames.map((_, seat) => {
      const chosen = plan.seats.includes(seat);
      const n = seat + 1;
      return { id: `plan-seat-${seat}`, text: t("service.table", { n }, `Table ${n}`),
        style: ["btn", "btn-small", ...(chosen ? ["btn-primary"] : [])],
        disabled: chosen && plan.seats.length === 1,
        act: () => changeServicePlan({ seats: chosen ? plan.seats.filter((item) => item !== seat) : [...plan.seats, seat] }) };
    }), w);
    const select = (kind: "style" | "pace" | "tradeoff", title: string, options: ServiceOption[]): void => {
      const active = Math.max(0, options.findIndex((choice) => choice.id === plan[kind]));
      const names = options.map((option) => t(`service.${kind}.${option.id}`, null, option.name));
      ui.style(__l10nStyle("mini")).label(title);
      const next = ui.style(__l10nStyle({ maxWidth: w })).id(`plan-${kind}`).select(title, active, names);
      if (next !== active && options[next]) changeServicePlan({ [kind]: options[next].id });
      const option = options[active];
      if (option) {
        const desc = planDetails[kind][option.id];
        if (desc) para(t(`service.${kind}.${option.id}.desc`, null, desc), w, "mini");
      }
    };
    select("style", t("service.house", null, "House style"), Content.HOUSE_STYLES);
    select("pace", t("service.pace", null, "Service pace"), Content.SERVICE_PACES);
    select("tradeoff", t("service.tradeoff", null, "Shift tradeoff"), Content.SHIFT_TRADEOFFS);
    const loading = !platform.progress.campaign && platform.importingSave();
    flow("plan-commands", [
      { id: "btn-start-service", text: t("service.start", null, "Start service"), style: ["btn", "btn-primary"], disabled: loading, act: startCampaignDay },
      { id: "btn-campaign-back", text: t("back"), act: back },
    ], w);
    if (loading) para(t("acct.saving"), w, "mini");
  });
}

const planDetails: Record<"style" | "pace" | "tradeoff", Record<string, string>> = {
  style: {
    art: "12 coins · Guests wait 5 seconds longer",
    wallpaper: "8 coins · More patience and a chance of a second main",
    host: "16 coins · Longer waits and more parties ordering a second main",
  },
  pace: {
    fast: "More frequent guests and faster cooking · 6 coins per order",
    careful: "Fewer guests and slower cooking · 11 coins per order",
  },
  tradeoff: {
    hot: "Faster cooking · Smaller tips",
    calm: "More patient guests · Slower cooking",
  },
};

function learnScreen(L: Layout): void {
  screen("learn", L, (w) => {
    heading(t("learn.title"));
    Content.LESSONS.forEach((l, idx) => {
      const done = platform.progress.tutorialDone[l.id];
      card(`lesson-${l.id}`, (done ? "✓ " : "") + t("l." + l.id, null, l.title), t("lx." + l.id, null, l.text), `${idx + 1} / ${Content.LESSONS.length}`, w, () => startGame(l.cfg, "learn", l));
    });
    backBtn("btn-learn-back", t("back.modes"), toModes);
  });
}

function journeyScreen(L: Layout): void {
  const p = platform.progress;
  screen("journey", L, (w) => {
    ui.row("journey-head", () => {
      heading(t("journey.title"));
      ui.spacer();
      backBtn("btn-journey-back", t("back.modes"), toModes);
    }, { width: w, align: "center", spacing: 8 });
    const nextIdx = Content.JOURNEY.findIndex((cfg, i) => (p.journeyStars[cfg.id] ?? 0) === 0 && (i === 0 || (p.journeyStars[Content.JOURNEY[i - 1]!.id] ?? 0) > 0));
    const nextCfg = Content.JOURNEY[nextIdx >= 0 ? nextIdx : 0]!;
    para(t("journey.done", { n: Object.keys(p.journeyStars).length }), w, "mini", "journey-done");
    para(t("jcell.title", { name: cfgName(nextCfg), goal: nextCfg.goal }), w, "mini", "journey-next");
    const cols = Math.max(1, Math.floor((w + 8) / (76 + 8)));
    const cell = (w - 8 * (cols - 1)) / cols;
    ui.grid("level-grid", () => {
      Content.JOURNEY.forEach((cfg, i) => {
        const stars = p.journeyStars[cfg.id] ?? 0;
        const unlocked = i === 0 || (p.journeyStars[Content.JOURNEY[i - 1]!.id] ?? 0) > 0;
        const mastery = /[05]$/.test(cfg.id);
        const name = t(unlocked ? "jcell.aria" : "jcell.locked", { n: i + 1, name: cfgName(cfg), stars });
        const clicked = ui.style(__l10nStyle("level-cell"), __l10nStyle(mastery ? "level-mastery" : null), __l10nStyle({ width: cell, height: Math.min(cell, 96) })).id(`stage-${i + 1}`).button(name, {
          disabled: !unlocked,
          content: () => {
            ui.column(`stage-${i + 1}-face`, () => {
              ui.style(__l10nStyle("level-num")).label(String(i + 1));
              ui.style(__l10nStyle("level-stars")).label("★★★".slice(0, stars) + "☆☆☆".slice(0, 3 - stars));
            }, { align: "center", spacing: 2 });
          },
        });
        if (clicked) startGame(cfg, "journey");
      });
    }, { columns: cols, gap: 8, width: w, align: "center" });
  });
}

function practiceScreen(L: Layout): void {
  screen("practice", L, (w) => {
    heading(t("practice.title"));
    para(t("practice.desc"), w, "card-desc", "practice-desc");
    for (const [key, d] of Object.entries(Content.PRACTICE)) {
      card(`practice-${key}`, t("pd." + key, null, d.name),
        t("practice.line", { a: d.spawnSec[0], b: d.spawnSec[1], c: d.patienceSec[0], d: d.patienceSec[1], day: d.daySec }), "", w, () => startPractice(key));
    }
    backBtn("btn-practice-back", t("back.modes"), toModes);
  });
}

function challengeScreen(L: Layout): void {
  screen("challenge", L, (w) => {
    heading(t("challenge.title"));
    para(t("challenge.desc"), w, "card-desc", "challenge-desc");
    for (const cfg of Content.CHALLENGES) {
      const best = platform.progress.challengeBest[cfg.id];
      const cid = String(cfg.id).replace(/^challenge-/, "");
      card(`challenge-${cid}`, cfgName(cfg), t("chd." + cid, null, cfg.desc) + t("challenge.goal", { goal: cfg.goal, sec: cfg.daySec }),
        best != null ? t("challenge.best", { n: best }) : t("challenge.none"), w, () => startGame(cfg, "challenge"));
    }
    backBtn("btn-challenge-back", t("back.modes"), toModes);
  });
}

function facts(label: string, rows: [string, string][], w: number): void {
  ui.column(label, () => {
    rows.forEach(([k, v], i) => {
      ui.row(`${label}-${i}`, () => {
        ui.style(__l10nStyle("fact-key")).label(k + ":");
        para(v, w - textWidth(k + ":", "fact-key") - 8, "text");
      }, { style: "fact", width: w, spacing: 6, align: "start" });
    });
  }, { width: w });
}

let dailyCfg: Cfg | null = null;
function dailyScreen(L: Layout): void {
  const date = utcDate();
  if (!dailyCfg || dailyCfg.date !== date) dailyCfg = Content.dailyCfg(date);
  const cfg = dailyCfg;
  const done = platform.progress.dailiesDone[cfg.date!];
  screen("daily", L, (w) => {
    heading(t("daily.title"));
    para(t("daily.desc"), w, "card-desc", "daily-desc");
    const rivals = Content.rivalScores(cfg).sort((a, b) => b.score - a.score);
    const topRival = rivals[0];
    facts("daily-facts", [
      [t("daily.goal"), t("daily.goalV", { n: cfg.goal })], [t("daily.service"), t("daily.serviceV", { n: cfg.daySec })],
      [t("daily.tables"), t("daily.tablesV", { open: cfg.openTables, closed: cfg.closedTables })],
      [t("daily.guests"), t("daily.guestsV", { a: cfg.spawnSec[0], b: cfg.spawnSec[1] })],
      [t("daily.ranked"), topRival ? `${t("daily.rankedV")} · #1 ${topRival.name} (${topRival.score})` : t("daily.rankedV")],
    ], w);
    if (done != null) para(t("daily.done", { n: done }), w, "mini", "daily-done");
    button({ id: "btn-daily-start", text: t(done != null ? "daily.replay" : "daily.start"), style: ["btn", "btn-primary", "btn-big"], act: () => startGame(cfg, "daily") }, Math.min(w, buttonWidth(t(done != null ? "daily.replay" : "daily.start"), ["btn", "btn-primary", "btn-big"])));
    backBtn("btn-daily-back", t("back.modes"), toModes);
  });
}

function settingsScreen(L: Layout): void {
  screen("settings", L, (w) => {
    heading(t("settings.title"));
    const check = (key: string, label: string): void => {
      ui.row(`row-${key}`, () => {
        const cur = !!settings[key];
        const next = ui.id(`set-${key}`).checkbox(label, cur);
        if (next !== cur) platform.setSetting(key, next);
      }, { style: "setting-row", width: w, align: "center" });
    };
    const select = (key: string, label: string, options: [unknown, string][]): void => {
      ui.row(`row-${key}`, () => {
        para(label, w * 0.5, "setting-label");
        ui.spacer();
        const idx = Math.max(0, options.findIndex(([v]) => v === settings[key]));
        const next = ui.id(`set-${key}`).select(label, idx, options.map(([, l]) => l));
        if (next !== idx) platform.setSetting(key, options[next]![0]);
      }, { style: "setting-row", width: w, align: "center", spacing: 8 });
    };
    heading(t("set.audio"), "screen-h3");
    check("captions", t("set.captions"));
    heading(t("set.display"), "screen-h3");
    select("theme", t("set.theme"), Object.keys(Content.THEMES).map((k) => [k, t("theme." + k, null, Content.THEMES[k]!.name)]));
    select("colorPalette", t("set.palette"), [["standard", t("pal.standard")], ["high-visibility", t("pal.hv")]]);
    heading(t("set.controls"), "screen-h3");
    check("leftHanded", t("set.left"));
    check("boardMirror", t("set.mirror"));
    check("haptics", t("set.haptics"));
    select("speed", t("set.speed"), [[1, t("speed.1")], [2, t("speed.2")]]);
    // Sound, graphics, language, controls and accessibility are the runtime's Options.
    button({ id: "btn-options", text: t("set.options"), act: () => __l10nOptions() }, Math.min(w, buttonWidth(t("set.options"), PLAIN)));
    backBtn("btn-settings-back", t("back"), backToContext);
  });
}

function helpScreen(L: Layout): void {
  const cards: [string, string][] = [
    [t("help.loop"), t("help.loop.x")],
    [t("help.serving"), t("help.serving.x")],
    [t("help.spending"), t("help.spending.x")],
    [t("help.goal"), t("help.goal.x")],
    [t("help.keyboard"), keysText() + t("help.keysTail") + t("help.pad")],
    [t("help.fair"), t("help.fair.x")],
  ];
  screen("help", L, (w) => {
    heading(t("help.title"));
    cards.forEach(([title, text], i) => {
      ui.column(`help-${i}`, () => {
        ui.style(__l10nStyle("help-h")).label(title);
        ui.style(__l10nStyle("help-p")).paragraph(text, w - 34);
      }, { style: "help-card", width: w, spacing: 5 });
    });
    backBtn("btn-help-back", t("back"), backToContext);
  });
}

function profileScreen(L: Layout): void {
  const p = platform.progress;
  const s = p.stats;
  screen("profile", L, (w) => {
    heading(t("profile.title"));
    facts("profile-facts", [
      [t("pf.rounds"), String(s.rounds)], [t("pf.wins"), String(s.wins)], [t("pf.served"), String(s.served)], [t("pf.lost"), String(s.lost)],
      [t("pf.hires"), String(s.hires)], [t("pf.expansions"), String(s.expansions)], [t("pf.best"), String(s.bestScore)],
      [t("pf.time"), t("pf.min", { n: Math.round(s.playMs / 60000) })],
    ], w);
    heading(t("profile.ach"), "screen-h3");
    ui.column("achievements", () => {
      for (const a of Store.ACHIEVEMENTS) {
        const got = !!p.achievements[a.key];
        ui.column(`ach-${a.key}`, () => {
          para(t("ach." + a.key, null, a.name), w, "ach-name");
          para(t("ach." + a.key + ".d", null, a.desc), w, "card-desc");
        }, { style: got ? "ach" : "ach-locked", width: w, spacing: 2 });
      }
    }, { width: w });
    if (app.confirmReset) {
      para(t("profile.confirm"), w, "text", "profile-confirm");
      flow("profile-confirm-row", [
        { id: "btn-reset-yes", text: t("profile.yes"), style: ["btn", "btn-primary"], act: () => { platform.resetAll(); showScreen("title"); } },
        { id: "btn-reset-no", text: t("profile.no"), act: () => { app.confirmReset = false; } },
      ], w);
    } else {
      flow("profile-row", [
        { id: "btn-reset", text: t("profile.reset"), act: () => { app.confirmReset = true; ui.setFocus(t("profile.no")); } },
        { id: "btn-replay", text: t("profile.replay"), act: () => showScreen("learn") },
      ], w);
    }
    backBtn("btn-profile-back", t("back"), back);
  });
}

interface BoardRow { name: string; score: number; you: boolean; date: string }
function boardTable(label: string, entries: BoardEntry[], rivals: { name: string; score: number }[], title: string, w: number): void {
  if (title) heading(title, "screen-h3");
  const rows: BoardRow[] = entries.map((e) => ({
    name: e.you || !e.name || e.name === "You" ? (e.playerId && platform.signedIn() ? platform.nameFor(e.playerId) : t("lb.you")) : e.name,
    score: e.score, you: !!e.you, date: e.date ?? "",
  })).concat(rivals.map((r) => ({ name: t("lb.regular", { name: r.name }), score: r.score, you: false, date: "" })));
  rows.sort((a, b) => b.score - a.score);
  if (!rows.length) { para(t("lb.empty"), w, "mini", `${label}-empty`); return; }
  ui.grid(`${label}-grid`, () => {
    for (const h of ["#", t("lb.name"), t("lb.score"), t("lb.when")]) ui.style(__l10nStyle("lb-th")).label(h);
    rows.slice(0, 12).forEach((r, i) => {
      const cls = r.you ? "lb-you" : "lb-td";
      ui.style(__l10nStyle(cls)).label(String(i + 1));
      ui.style(__l10nStyle(cls)).label(r.name);
      ui.style(__l10nStyle(cls)).label(String(r.score));
      ui.style(__l10nStyle(cls)).label(r.date);
    });
  }, { columns: ["auto", { fr: 1 }, "auto", "auto"], gap: 0, width: w, rowStyle: "lb-row" });
  if (rivals.length) para(t("lb.regulars"), w, "mini", `${label}-regulars`);
}

function leaderboardScreen(L: Layout): void {
  const daily = Content.dailyCfg(utcDate());
  const local = Store.loadBoards().entries.filter((e) => e.cfgId === daily.id);
  screen("leaderboard", L, (w) => {
    heading(t("lb.title"));
    boardTable("lb-today", local, Content.rivalScores(daily), t("lb.today", { id: daily.id }), w);
    para(t("lb.device"), w, "mini", "lb-device");
    backBtn("btn-lb-back", t("back"), back);
  });
}

function pauseScreen(L: Layout): void {
  const g = game;
  if (!g) { showScreen("title"); return; }
  screen("pause", L, (w) => {
    heading(t("pause.title"));
    para(t("pause.desc", { name: cfgName(g.cfg) }), w, "mini", "pause-desc", true);
    flow("pause-row", [
      { id: "btn-resume", text: t("pause.resume"), style: ["btn", "btn-primary"], act: resumeGame },
      { id: "btn-restart", text: t("r.retry"), act: restartCurrent },
      { id: "btn-pause-settings", text: t("pause.settings"), act: () => showScreen("settings") },
      { id: "btn-pause-help", text: t("pause.help"), act: () => showScreen("help") },
      { id: "btn-leave", text: t("pause.leave"), act: () => { showScreen(null); endGame(); } },
    ], w, "center");
  }, cw(L, 580), 12, "center");
}

function resultsScreen(L: Layout): void {
  const r = app.results;
  if (!r) { showScreen("title"); return; }
  const { term, cfg, mode } = r;
  const win = term.win || mode === "learn";
  const s = term.score;
  const twoCol = L.wide && cfg.ranked;
  screen("results", L, (w) => {
    const drawSummary = (colW: number): void => {
      ui.style(__l10nStyle(win ? "outcome-win" : "outcome-lose")).heading(mode === "learn" ? t("r.lesson") : win ? (term.reason === "goal-reached" ? t("r.goal") : t("r.day")) : t("r.missed"));
      if (!win && cfg.goal > 0) {
        para(`${t("chip.earned")} · ${r.earned} / ${cfg.goal}`, colW, "text", "results-goal");
      }
      art(win ? winArt : loseArt, "result-art", Math.min(colW, L.lh < 560 ? 200 : twoCol ? 280 : 420), 640 / 400);
      para(t("r.meta", { name: cfgName(cfg), seed: (cfg.seed >>> 0).toString(36), c: r.envelope.contentVersion, b: r.envelope.build }), colW, "mini", "results-meta");
      const rows: [string, string, number][] = [
        [t("r.served"), cfg.kitchen ? String(s.served) : s.served + " × " + cfg.price + "c", s.servePoints],
        [t("r.tips"), "", s.tips],
        [t("r.time"), "", s.timeBonus],
        [t("r.lost"), s.lost + " × −10", -s.lost * 10],
      ];
      ui.grid("results-table", () => {
        for (const [k, detail, v] of rows) {
          ui.style(__l10nStyle("res-td")).label(k);
          ui.style(__l10nStyle("res-mini")).label(detail);
          ui.style(__l10nStyle("res-pts")).label((v >= 0 ? "+" : "") + v);
        }
        ui.style(__l10nStyle("res-total")).label(t("r.total"));
        ui.style(__l10nStyle("res-total")).label("");
        ui.style(__l10nStyle("res-total")).id("results-total").label(String(s.total));
      }, { columns: [{ fr: 1 }, "auto", { width: "auto", align: "end" }], gap: 0, width: colW, rowStyle: "res-row" });
      if (mode === "journey") {
        const stars = starsFor(cfg, term);
        para(t("r.par", { stars: "★★★".slice(0, stars) + "☆☆☆".slice(0, 3 - stars), n: cfg.par?.score ?? 0 }), colW, "text", "results-par");
      }
      if (r.unlocked.length) {
        para(tx("r.ach", { list: r.unlocked.map((k) => t("ach." + k, null, Store.ACHIEVEMENTS.find((a) => a.key === k)?.name ?? k)).join(", ") }), colW, "text", "results-ach");
      }
      if (mode !== "learn" && mode !== "campaign" && platform.signedIn()) {
        const lb = r.lb;
        para(r.posting || !lb ? t("starhermit.leaderboardPosting") : !lb.posted ? t("starhermit.leaderboardNotPosted") : lb.rank ? t("starhermit.leaderboardRank", { rank: lb.rank }) : t("starhermit.leaderboardPosted"), colW, "mini", "results-lb");
      }
      const next = nextStage();
      const nextLes = nextLesson();
      const hasNext = !!(next || nextLes);
      const row: Btn[] = [];
      if (next) row.push({ id: "btn-next", text: t("r.next"), style: ["btn", "btn-primary"], act: () => startGame(next, "journey") });
      if (nextLes) row.push({ id: "btn-next", text: t("r.next"), style: ["btn", "btn-primary"], act: () => startGame(nextLes.cfg, "learn", nextLes) });
      row.push({ id: "btn-again", text: mode === "campaign" ? t("service.plan", null, "Service plan") : t(win ? "r.again" : "r.retry"),
        style: hasNext ? ["btn"] : ["btn", "btn-primary"], act: mode === "campaign" ? openCampaign : playAgain });
      row.push({ id: "btn-home", text: t("r.home"), act: () => { app.results = null; showScreen("title"); } });
      flow("results-row", row, colW);
    };
    if (twoCol) {
      const gap = 24;
      const leftW = Math.floor((w - gap) * 0.54);
      const rightW = w - gap - leftW;
      ui.row("results-cols", () => {
        ui.column("results-left", () => drawSummary(leftW), { width: leftW, spacing: 10 });
        ui.column("results-right", () => {
          boardTable("results-board", r.local, Content.rivalScores(cfg), t("lb.compare"), rightW);
        }, { width: rightW, spacing: 10 });
      }, { width: w, spacing: gap, align: "start" });
    } else {
      drawSummary(w);
      if (cfg.ranked) boardTable("results-board", r.local, Content.rivalScores(cfg), t("lb.compare"), w);
    }
  }, cw(L, twoCol ? 960 : 720));
}

export function drawScreens(): void {
  if (app.screen !== "help") { drawScreensImmediate(); return; }
  const L = layoutNow();
  const actions = ["table1","table2","table3","table4","table5","table6","table7","table8","table9","pickup","hint","undo","speed","camera","pause","prev_action","next_action","commit"];
  const version = JSON.stringify([L.lw, L.lh, (app as any).settings ?? (app as any).options ?? {}, (platform as any).options ?? {}, actions.map((action) => bindings(action))]);
  ui.retain!("help-screen", version, drawScreensImmediate);
}
