// The browser build's pure game scripts, unchanged and shared with the Node
// tests: rng, rules, content and store (js/*.js, UMD),
// plus js/migrate.js (the engine save document and what the browser build
// left in the account), evaluated as classic scripts so their globals
// (BBRNG, BBRules, BBContent, BBStore, BBMigrate) are this module's
// exports.
//
// js/store.js keeps the device's local leaderboard in `localStorage`: the
// engine's, over the device's starhermit:storage, installed before the scripts
// run (its setItem throws past the limits; store.js catches). Progress is the
// game's save (platform.ts).
import { installLocalStorage } from "starhermit:storage";
import { loadClassic } from "starhermit:script";

installLocalStorage();
for (const f of ["js/rng.js", "js/equipment.js", "js/rules.js", "js/content.js", "js/store.js", "js/migrate.js"]) loadClassic(f);

// -- The shapes this client reads -------------------------------------------------
export type Item = "capacity" | "helper" | "stove" | "expand";
export type MainDish = "soup" | "grill" | "bake";
export type Dish = MainDish | "side";
export type Appliance = "prep" | "oven" | "conveyor";
export interface Recipe { name: string; pan: "cold" | "hot"; prep: "chop" | "mix"; cookTicks: number }
export interface Kitchen {
  stock: Record<Dish, number>;
  ingredients: Record<Recipe["pan"], number>;
  prepared: Record<Dish, number>;
  prepStations?: Record<Recipe["pan"], { x: number; y: number }>;
}
export interface Equipment {
  belt: { table: number; dish: Dish; guestId: number; elapsed: number; duration: number } | null;
  linked: Record<Appliance, boolean>;
  passDirt: number;
  stoves: { load: number; due: boolean; stalled: boolean }[];
  closing: boolean;
}
export interface ServicePlan { menu: MainDish[]; seats: number[]; style: string; pace: string; tradeoff: string }
export interface CampaignRoom { id: string; name: string; days: number; seatNames: string[]; unlock: MainDish | null }
export interface ServiceOption { id: string; name: string; desc?: string }
export interface Campaign {
  v: 1; id: string; seed: number; day: number; unlocked: MainDish[];
  results: { day: number; room: string; score: number; served: number }[];
  plan: ServicePlan; startedAt: number; updatedAt: number;
}
export interface RoomLayout {
  id: string; openSeats: number[]; entrance: [number, number]; tables: [number, number][]; stoves: [number, number][];
  prepStations: Record<Recipe["pan"], { x: number; y: number }>;
}
export interface Cfg {
  id: string; kind: string; name: string; seed: number; date?: string; desc?: string;
  grid: { w: number; h: number }; openTables: number; closedTables: number; expandSize: number;
  stoves: number; maxStoves: number; maxHelpers: number; startCapacity: number; coins: number;
  goal: number; daySec: number; spawnSec: [number, number]; patienceSec: [number, number];
  price: number; tipMax: number; ranked: boolean; endless?: boolean;
  par?: { score: number } | null; mechanics: Record<Item | "undo", boolean>;
  costs: Record<Item, number[]>;
  campaignDay?: number;
  roomLayout?: RoomLayout;
  houseStyle?: string;
  theme?: string;
  kitchen?: { menu: MainDish[]; extras?: boolean; prep?: boolean; cookPercent?: number; largerPartyPercent?: number };
  equipment?: { belt?: boolean; chain?: boolean; chores?: boolean };
}
export interface Table { id: number; x: number; y: number; open: boolean; guestId: number | null; reservedBy: number | null }
export interface Stove { id: number; x: number; y: number; progress: number; dish?: Dish }
export interface Guest { id: number; status: "queue" | "seated" | "eating"; tableId: number | null; patience: number; maxPatience: number; seatTicks?: number; eatTicks?: number; order?: Dish[]; delivered?: Dish[] }
export interface Waiter { id: number; kind: "player" | "helper"; x: number; y: number; carrying: number; capacity: number; tray?: Dish[]; task?: { kind: string; dish?: Dish } | null }
export interface Score { served: number; servePoints: number; tips: number; lost: number; expansions: number; helpers: number; timeBonus: number; total: number }
export interface Terminal { reason: string; win: boolean; tick: number; score: Score; elapsedMs: number }
export interface GameEvent { t: string; pay?: number; tip?: number; dish?: Dish; table?: number; remaining?: number; item?: Item; cost?: number; stock?: number }
export interface State {
  v: number; cfg: Cfg; tick: number; dayTicks: number; coins: number; earned: number; stock: number; stockCap?: number;
  tables: Table[]; stoves: Stove[]; guests: Guest[]; waiters: Waiter[];
  score: Score; terminal: Terminal | null; events: GameEvent[];
  kitchen?: Kitchen;
  equipment?: Equipment;
}
export interface Command { type: string; table?: number; item?: Item; x?: number; y?: number; dish?: Dish; appliance?: Appliance; stove?: number }
export interface Legal extends Command { type: "serve" | "pickup" | "buy" | "prep" | "send" | "link" | "clean" | "check"; urgent?: boolean; cost?: number }
export interface Hint { action: Legal | null; key: string; vars?: Record<string, string | number>; text: string }
export interface BuyInfo { ok: boolean; reason?: string; cost?: number; level?: number }
export interface Lesson { id: string; title: string; text: string; cfg: Cfg; steps: { text: string; event: string; item?: Item }[] }
export interface Theme { name: string; accent: string; floor: number; floorAlt: number; wall: number; table: number; wood: number; cloth: number; metal: number; glow: number }
export interface Progress {
  tutorialDone: Record<string, boolean>; journeyStars: Record<string, number>; journeyBest: Record<string, number>;
  challengeBest: Record<string, number>; dailiesDone: Record<string, number>; practiceBest: Record<string, number>;
  achievements: Record<string, number>;
  stats: { rounds: number; wins: number; served: number; lost: number; hires: number; expansions: number; bestScore: number; playMs: number; dailyStreak: number; lastDaily: string };
  cosmetics?: { theme: string };
  campaign?: Campaign | null;
}
export interface Settings {
  captions: boolean; theme: string; colorPalette: string; leftHanded: boolean; haptics: boolean; boardMirror: boolean; speed: number;
  [key: string]: unknown;
}
export interface Doc { v: number; settings: Settings; progress: Progress }
export interface BoardEntry { name?: string; you?: boolean; score: number; date?: string; sessionId: string; invalid?: number; durationMs?: number; cfgId: string; playerId?: string }
export interface RngStream { next(): number; state: number }

interface RulesApi {
  TICK_MS: number;
  RECIPES: Record<Dish, Recipe>;
  createGame(cfg: Cfg): State;
  legalActions(s: State): Legal[];
  applyCommand(s: State, cmd: Command): { ok: boolean; reason?: string };
  step(s: State): void;
  hint(s: State): Hint;
  hashState(s: State): string;
  serialize(s: State): string;
  deserialize(json: string): State;
  buyInfo(s: State, item: Item): BuyInfo;
}
interface ContentApi {
  CONTENT_VERSION: number;
  JOURNEY: Cfg[]; LESSONS: Lesson[]; CHALLENGES: Cfg[];
  PRACTICE: Record<string, { name: string; spawnSec: [number, number]; patienceSec: [number, number]; daySec: number }>;
  THEMES: Record<string, Theme>;
  DINING_ROOMS: CampaignRoom[];
  HOUSE_STYLES: ServiceOption[];
  SERVICE_PACES: ServiceOption[];
  SHIFT_TRADEOFFS: ServiceOption[];
  createCampaign(seed: number, now?: number): Campaign;
  campaignRoom(run: Campaign): CampaignRoom | null;
  campaignPlan(run: Campaign, proposed?: Partial<ServicePlan>): ServicePlan;
  planCampaignDay(run: Campaign, proposed: Partial<ServicePlan>, now?: number): Campaign;
  campaignCfg(run: Campaign, proposed?: Partial<ServicePlan>): Cfg | null;
  finishCampaignDay(run: Campaign, cfg: Cfg, terminal: Terminal, now?: number): Campaign;
  practiceCfg(difficulty: string, seed: number): Cfg;
  dailyCfg(date: string): Cfg;
  rivalScores(cfg: Cfg): { name: string; score: number }[];
}
interface StoreApi {
  DEFAULT_SETTINGS: Settings;
  ACHIEVEMENTS: { key: string; name: string; desc: string }[];
  fresh(): Doc;
  loadBoards(): { entries: BoardEntry[] };
  saveBoards(b: { entries: BoardEntry[] }): void;
  sortEntries(e: BoardEntry[]): BoardEntry[];
}
interface RngApi { derive(seed: number, stream: number): RngStream; hashString(s: string): number; STREAM_DECOR: number; STREAM_AV: number }
interface MigrateApi {
  GAME_SETTING_KEYS: string[];
  BROWSER_SETTING_KEYS: string[];
  progressFromSave(doc: unknown): Progress | null;
  docFromBrowserSave(text: string | null): Doc | null;
  saveDoc(progress: Progress): { v: 1; progress: Progress };
  mergeProgress(remote: Progress | null, local: Progress | null): Progress;
  migrateSetting(key: string, value: unknown): unknown;
}

const g = globalThis as unknown as { BBRules: RulesApi; BBContent: ContentApi; BBStore: StoreApi; BBRNG: RngApi; BBMigrate: MigrateApi };
export const Rules = g.BBRules;
export const Content = g.BBContent;
export const Store = g.BBStore;
export const RNG = g.BBRNG;
export const Migrate = g.BBMigrate;
