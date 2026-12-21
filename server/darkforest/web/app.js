// The player's side of the game: lobby, briefing, orders. It only ever knows what the server's briefings say.
import { ApiError, call, store } from "./api.js";
import { createMap, kindOf } from "./map.js";

const $ = id => document.getElementById(id);
/** Build an element. Children become text nodes, so names and messages from other players are never parsed as HTML. */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (k === "class") el.className = v; else if (k.startsWith("on")) el[k] = v; else if (k in el && k !== "list") el[k] = v; else if (v != null) el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false));
  return el;
}
const facts = rows => h("dl", null, rows.filter(Boolean).map(([k, v, c]) => h("div", { style: "display:contents" }, h("dt", null, k), h("dd", { class: c ?? "" }, v))));
const panel = (title, ...kids) => h("section", { class: "panel" }, h("h2", null, title), ...kids);
const num = (v, d = 1) => (+v).toFixed(d).replace(/\.0+$/, "");
const cap = s => s[0].toUpperCase() + s.slice(1);
let toastTimer;
const toast = text => { $("toast").textContent = text; clearTimeout(toastTimer); toastTimer = setTimeout(() => $("toast").textContent = "", 5000); };
const guard = f => async (...a) => { try { return await f(...a); } catch (e) { toast(e.message); if (!(e instanceof ApiError)) console.error(e); } };

const RISK = new Set(["struck", "scanned", "hunters_missed", "track", "decoy_found", "contact", "colony_lost", "star_destroyed", "broadcast"]);
const DOUBT = new Set(["message", "probe_found", "probe_report", "scan_result"]);
let rules, gid, seat, pub, view, stream, selected = null, draft = null, check = { cost: 0, errors: [] }, history = {}, compose = {};

const map = createMap($("map"), {
  onSelect: id => { selected = selected === id ? null : id; map.select(selected); renderStar(); renderLeft(); },
  onStats: f => { $("stats").textContent = f ? `${(f.particles / 1e6).toFixed(1)}M particles` + (f.timed ? `, ${(f.splatMs + f.showMs).toFixed(1)} ms GPU` : "") : "2D map (no WebGPU here)"; },
});
function setTheme(name) {
  document.documentElement.dataset.theme = name; localStorage.setItem("darkforest.theme", name); map.theme(name);
}

// ---------- lobby ----------
const bots = () => Object.entries(rules.bot_styles);
const pick = (name, options, value) => h("select", { name }, options.map(([v, t]) => h("option", { value: v, selected: v === value }, t)));

async function lobby() {
  document.body.className = "lobby"; map.show(null, []);
  $("top").replaceChildren(h("h1", null, "Dark Forest"), h("span", { class: "quiet" }, "Nobody knows where anyone is. Everything you see is old."), h("div", { class: "row" }, themeButton()));
  const { games } = await call("/v1/games?limit=30");
  const mine = Object.entries(store.seats());
  const seatsFor = () => rules.presets[form.elements.preset.value].players;
  const botRow = h("div", { class: "pair" });
  const refill = () => botRow.replaceChildren(...Array.from({ length: seatsFor() - 1 }, (_, i) =>
    h("label", null, `Seat ${i + 2}`, pick("bot", [["", "Open to a player"], ...bots().map(([k]) => [k, `Bot: ${k}`])], bots()[i % bots().length][0]))));
  const form = h("form", { class: "panel", onsubmit: guard(create) },
    h("h2", null, "New game"),
    h("div", { class: "pair" },
      h("label", null, "Your name", h("input", { name: "name", required: true, maxLength: 40, value: localStorage.getItem("darkforest.name") ?? "" })),
      h("label", null, "Size", pick("preset", Object.entries(rules.presets).map(([k, p]) => [k, `${cap(k)}: ${p.players} players, ${p.max_turns} turns`]), "standard")),
      h("label", null, "Victory", pick("victory", [["last_standing", "Last one standing"], ["accord", "Accord allowed"]])),
      h("label", null, "Visibility", pick("visibility", [["public", "Public"], ["private", "Private, with a code"]])),
      h("label", null, "Time per turn", pick("turn_seconds", [["", "No limit"], ["120", "2 minutes"], ["600", "10 minutes"], ["86400", "1 day"]]))),
    botRow, h("button", { class: "main" }, "Create and join"));
  form.elements.preset.onchange = refill; refill();
  $("left").replaceChildren(form,
    mine.length ? panel("Your seats", h("ul", { class: "list" }, mine.reverse().map(([id, s]) => h("li", { class: "row apart" },
      h("button", { class: "plain", onclick: () => go(id) }, `${s.game}, as ${s.name}`), h("button", { class: "plain", onclick: () => { store.drop(id); guard(lobby)(); } }, "Forget"))))) : null ?? "",
    panel("Public games", games.length ? h("ul", { class: "list" }, games.map(g => h("li", { class: "row apart" },
      h("button", { class: "plain", onclick: () => go(g.id) }, g.name), h("span", { class: "quiet" }, `${g.status}, ${g.seats_taken}/${g.settings.players}`)))) : h("p", { class: "quiet" }, "None yet.")));
}
async function create(e) {
  e.preventDefault();
  const d = new FormData(e.target), name = d.get("name").trim();
  localStorage.setItem("darkforest.name", name);
  const g = await call("/v1/games", { body: { name: `${name}'s game`.slice(0, 60), preset: d.get("preset"), victory: d.get("victory"), visibility: d.get("visibility"),
    turn_seconds: +d.get("turn_seconds") || null, bots: d.getAll("bot").filter(Boolean) } });
  store.keep(g.game.id, { game: g.game.name, name, code: g.join_code, host: g.host_token });
  await join(g.game.id, name, g.join_code);
}
async function join(id, name, code) {
  const r = await call(`/v1/games/${id}/join`, { body: { name, ...(code && { code }) } });
  store.keep(id, { game: r.game.name, name, token: r.token });
  if (id === gid) await open(id); else go(id);
}
const go = id => { location.hash = id; };

function joinPanel() {
  const full = pub.status !== "lobby" || pub.seats.length >= pub.settings.players;
  const form = h("form", { class: "panel", onsubmit: guard(async e => { e.preventDefault(); const d = new FormData(form); localStorage.setItem("darkforest.name", d.get("name")); await join(gid, d.get("name"), d.get("code")); }) },
    h("h2", null, pub.name), roster(),
    full ? h("p", { class: "quiet" }, pub.status === "lobby" ? "Every seat is taken." : `This game is ${pub.status}. You do not hold a seat in it.`) : [
      h("label", null, "Your name", h("input", { name: "name", required: true, maxLength: 40, value: localStorage.getItem("darkforest.name") ?? "" })),
      pub.settings.visibility === "private" && h("label", null, "Join code", h("input", { name: "code", required: true, maxLength: 20 })),
      h("button", { class: "main" }, "Take a seat")]);
  return form;
}
const roster = () => h("ul", { class: "list" }, pub.seats.map(s => h("li", { class: "row apart" }, h("span", null, s.name),
  h("span", { class: "quiet" }, pub.status !== "active" ? "seated" : s.autopilot ? "on autopilot" : s.ready ? "ready" : "thinking"))));

// ---------- a game ----------
async function open(id) {
  stream?.close(); gid = id; seat = store.seat(id); view = draft = selected = null; history = {}; compose = {};
  if (!/^[0-9a-f]{12}$/.test(id)) { gid = null; return lobby(); }
  try { pub = await call(`/v1/games/${id}`); } catch (e) { toast(e.message); gid = null; return lobby(); }
  document.body.className = "lobby"; map.show(null, []);
  await sync();
  stream = new EventSource(`/v1/games/${id}/stream`);
  stream.addEventListener("game", guard(async e => { if (id !== gid) return; pub = JSON.parse(e.data); await sync(); if (["finished", "aborted"].includes(pub.status)) stream.close(); }));
}
async function sync() {
  if (!seat?.token || !pub.turn) {
    document.body.className = "lobby"; renderTop();
    $("left").replaceChildren(seat?.token ? panel(pub.name, h("p", null, pub.status === "aborted" ? "The host ended this game." : "Waiting for every seat to fill."), roster(),
      seat.code && h("p", null, "Join code: ", h("strong", null, seat.code)), h("p", { class: "quiet" }, "Invite others with this page's address.")) : joinPanel());
    return;
  }
  const id = gid, v = await call(`/v1/games/${id}/briefing`, { token: seat.token });
  if (id !== gid) return;
  const moved = v.turn !== view?.turn;
  view = v;
  if (moved || !draft) {
    const old = store.draft(id);
    draft = old?.turn === v.turn ? old : { turn: v.turn, posture: "normal", intent: "", orders: [] };
    check = { cost: 0, errors: [] }; compose = {};
    await recall(id, v);
    if (id !== gid) return;
    show(); if (draft.orders.length) guard(verify)();
  } else { renderTop(); renderLeft(); renderOrders(); }
  document.body.className = "";
}
/** Collect every past reading. Averaging them is how faint civilizations are found. */
async function recall(id, now) {
  const missing = Array.from({ length: now.turn - 1 }, (_, i) => i + 1).filter(t => !history[t]);
  history[now.turn] = now;
  while (missing.length) await Promise.all(missing.splice(0, 8).map(async t => { const v = await call(`/v1/games/${id}/briefing?turn=${t}`, { token: seat.token }); if (id === gid) history[t] = v; }));
}
function readings(id) {
  const out = Object.values(history).map(v => ({ turn: v.turn, ...v.stars.find(s => s.id === id) })).filter(s => s.signal != null).sort((a, b) => a.turn - b.turn);
  const w = out.reduce((t, s) => t + s.signal_sd ** -2, 0), mean = out.reduce((t, s) => t + s.signal * s.signal_sd ** -2, 0) / w;
  const natural = out.length ? rules.star_types[out[0].type].natural_offset_sd : 0;
  return { list: out, mean, sd: w ** -0.5, odds: out.length ? mean / Math.hypot(w ** -0.5, natural) : 0 };
}
function show() {
  map.show(view, view.stars.map(s => ({ ...s, odds: readings(s.id).odds })));
  map.queue(draft.orders); map.select(selected);
  renderTop(); renderLeft(); renderStar(); renderOrders();
}

// ---------- orders ----------
const COST = o => o.type === "research" ? o.energy : o.type === "colonize" ? view.next_colony_cost
  : rules.costs[o.type] + (o.type === "beam" ? (o.energy ?? 0) + (o.relay ? rules.costs.beam_via_relay_extra : 0) : 0);
const canOrder = () => view.your_move && !view.result;
function change(edit) {
  edit(draft.orders); store.keepDraft(gid, draft); map.queue(draft.orders);
  renderLeft(); renderStar(); renderOrders(); clearTimeout(change.timer); change.timer = setTimeout(guard(verify), 120);
}
const add = o => change(list => list.push(o));
const drop = o => change(list => list.splice(list.indexOf(o), 1));
const send = dry => call(`/v1/games/${gid}/orders${dry ? "?dry_run=true" : ""}`, { body: draft, token: seat.token });
/** The server is the judge of what is legal and what it costs. */
async function verify() {
  const asked = JSON.stringify(draft);
  let next;
  try { next = { cost: (await send(true)).cost, errors: [] }; } catch (e) {
    if (!(e instanceof ApiError) || !["invalid_orders", "malformed_request"].includes(e.code)) throw e;
    next = { cost: null, errors: e.code === "invalid_orders" ? e.details : e.details.map(d => ({ order: +d.at.split(".")[1] || null, message: `${d.at}: ${d.message}` })) };
  }
  if (asked === JSON.stringify(draft)) { check = next; renderOrders(); }
}
async function submit() {
  try { await send(false); toast("Orders sealed."); } catch (e) { if (e.code === "invalid_orders") { check = { cost: null, errors: e.details }; renderOrders(); } throw e; }
  view.submitted = true; renderOrders();
}

function starActions(s) {
  const mine = s.status === "yours", from = compose.origin && !mine ? { origin: compose.origin } : {};
  const queued = type => draft.orders.find(o => o.type === type && o.star === s.id);
  const act = (type, label, { once = true, risky, extra = from } = {}) => {
    const has = once && queued(type);
    return h("button", { class: (has ? "on " : "") + (risky ? "risky" : ""), disabled: !canOrder(), "aria-pressed": !!has, onclick: () => has ? drop(has) : add({ type, star: s.id, ...extra }) }, `${label} ${COST({ type })}`);
  };
  const dead = draft.orders.find(o => o.type === "deadman"), armed = dead?.targets.includes(s.id);
  const deadman = h("button", { class: armed ? "on" : "", disabled: !canOrder() || (!armed && dead?.targets.length >= 3), onclick: () => change(list => {
    if (!dead) list.push({ type: "deadman", targets: [s.id] }); else if (!armed) dead.targets.push(s.id);
    else if (dead.targets.length > 1) dead.targets.splice(dead.targets.indexOf(s.id), 1); else list.splice(list.indexOf(dead), 1);
  }) }, `Dead man's switch ${dead ? "+0" : COST({ type: "deadman" })}`);
  if (s.status === "destroyed") return null;
  if (mine) return [h("div", { class: "row" }, act("fortify", "Fortify", { once: false, extra: {} }), s.decoy_until && act("scrub", "Scrub decoy", { extra: {} }), !view.capital && act("relocate", "Make capital", { extra: {} }), act("decoy", "Decoy"))];
  return [
    h("label", null, "Send from", h("select", { onchange: e => { compose.origin = e.target.value; } }, h("option", { value: "" }, `Nearest (${s.nearest_own ?? "none"})`),
      view.stars.filter(x => x.status === "yours").map(x => h("option", { value: x.id, selected: compose.origin === x.id }, x.id)))),
    h("h3", null, "Look"), h("div", { class: "row" }, act("listen", "Listen", { extra: {} }), act("scan", "Scan"), act("probe", "Probe")),
    h("h3", null, "Settle or mislead"), h("div", { class: "row" }, act("colonize", "Colonize"), act("decoy", "Decoy")),
    h("h3", null, "Attack"), h("div", { class: "row" }, act("strike", "Strike", { once: false, risky: true }), act("missile", "Missile", { once: false, risky: true }), act("broadcast", "Broadcast", { risky: true }), deadman),
    h("h3", null, "Talk"), h("button", { disabled: !canOrder(), onclick: () => beam(s) }, "Write a tight beam"),
  ];
}
function dialog(title, fields, ok, done) {
  const form = h("form", { class: "stack", onsubmit: e => { e.preventDefault(); $("ask").close(); done(new FormData(form)); } }, h("h2", null, title), ...fields,
    h("div", { class: "row" }, h("button", { class: "main" }, ok), h("button", { type: "button", onclick: () => $("ask").close() }, "Cancel")));
  $("ask").replaceChildren(form); $("ask").showModal();
}
const letter = () => [h("label", null, "Message", h("textarea", { name: "text", required: true, maxLength: 600 })),
  h("label", null, "Signed (anyone can forge this)", h("input", { name: "signed", maxLength: 40, value: "unsigned" }))];
const signed = d => ({ text: d.get("text"), signed: d.get("signed") || "unsigned" });
function beam(s) {
  const known = view.stars.filter(x => x.dossier);
  dialog(`Tight beam to ${s.id}`, [...letter(),
    h("div", { class: "pair" }, h("label", null, "Energy to send", h("input", { name: "energy", type: "number", min: 0, value: 0 })),
      h("label", null, `Relay (+${rules.costs.beam_via_relay_extra}, hides you)`, pick("relay", [["", "None"], ...view.stars.filter(x => x.status !== "destroyed" && x.id !== s.id).map(x => [x.id, x.id])]))),
    known.length ? h("div", { class: "stack" }, h("span", { class: "quiet" }, "Certified intelligence to attach, at most 5"), h("div", { class: "row" }, known.map(x => h("label", { class: "tick" }, h("input", { type: "checkbox", name: "intel", value: x.id }), x.id)))) : "",
  ], "Add beam", d => add({ type: "beam", star: s.id, ...signed(d), energy: +d.get("energy") || 0, ...(d.get("relay") && { relay: d.get("relay") }), intel: d.getAll("intel"), ...(compose.origin && { origin: compose.origin }) }));
}
const describe = o => ({
  research: () => `Research ${o.field}`, redirect: () => `Redirect ${o.flight} to ${o.star}`, deadman: () => `Dead man's switch on ${o.targets.join(", ")}`, hail: () => `Hail: "${o.text}"`,
  accord: () => `${o.active ? "Offer accord to" : "Withdraw accord with"} ${o.partner}`, beam: () => `Beam to ${o.star}: "${o.text}"`,
}[o.type] ?? (() => `${cap(o.type)} ${o.star}${o.origin ? ` from ${o.origin}` : ""}`))();

// ---------- panels ----------
const themeButton = () => h("button", { onclick: () => { setTheme(document.documentElement.dataset.theme === "plate" ? "sky" : "plate"); if (gid) renderTop(); else guard(lobby)(); } },
  document.documentElement.dataset.theme === "plate" ? "Night sky" : "Glass plate");
function renderTop() {
  const waiting = pub.seats.filter(s => s.ready === false).map(s => s.name);
  $("top").replaceChildren(h("h1", null, pub.name), view ? h("dl", null, [["Turn", `${Math.min(view.turn, view.max_turns)} of ${view.max_turns}`], ["You are", view.you], ["Energy", `${num(view.energy)} (+${view.income})`], ["Score", num(view.score)],
    ["Sweeps", view.turn >= view.sweep_start ? "possible now" : `from turn ${view.sweep_start}`], pub.deadline && ["Deadline", new Date(pub.deadline).toLocaleTimeString()]].filter(Boolean).map(([k, v]) => h("div", null, h("dt", null, k), h("dd", null, v)))) : "",
    h("div", { class: "row" }, waiting.length && view ? h("span", { class: "quiet" }, waiting.includes(seat.name) ? "Your move" : `Waiting for ${waiting.join(", ")}`) : null ?? "", themeButton(),
      view && canOrder() ? h("button", { onclick: () => dialog("Resign from this game?", [h("p", null, "Your worlds are abandoned for good. This cannot be undone.")], "Resign", guard(() => call(`/v1/games/${gid}/resign`, { method: "POST", token: seat.token }))) }, "Resign") : "",
      h("button", { onclick: () => go("") }, "Lobby")));
}
function eventRow(e) {
  const at = e.heard_at ?? e.star, tone = RISK.has(e.kind) ? "risk" : DOUBT.has(e.kind) ? "doubt" : "";
  return h("li", { class: `event ${tone}` }, h("span", null, e.text), at && h("button", { class: "plain", onclick: () => { selected = at; map.select(at); renderStar(); } }, `Show ${at}`),
    e.message != null && h("blockquote", null, e.message, h("div", { class: "quiet" }, `Signed: ${e.signed}`)),
    e.certified_intel?.length ? h("div", { class: "quiet" }, `Certified intelligence on ${e.certified_intel.map(x => x.star).join(", ")}`) : null);
}
function renderLeft() {
  if (!view) return;
  const over = view.result, names = Object.fromEntries(pub.seats.filter(s => s.civ).map(s => [s.civ, s.name]));
  const suspects = view.stars.filter(s => kindOf(s) === "unknown" && !(s.dossier && view.turn - s.dossier.as_of_turn < 8)).map(s => ({ id: s.id, ...readings(s.id) })).filter(s => s.odds > 1).sort((a, b) => b.odds - a.odds).slice(0, 6);
  const ships = view.in_flight.filter(f => f.kind === "colonize");
  $("left").replaceChildren(...[
    over && panel(over.winners.includes(view.you) ? "You won" : "Game over", h("p", { class: "quiet" }, `${cap(over.reason.replaceAll("_", " "))}, after turn ${over.last_turn}.`),
      h("ol", { class: "list" }, over.ranking.map(n => h("li", { class: "row apart" }, h("span", { class: n === view.you ? "yours" : "" }, `${n}${names[n] ? `, ${names[n]}` : ""}`), num(over.scores[n]))))),
    !view.alive && !over && panel("Your civilization is gone", h("p", { class: "quiet" }, "You can keep watching until the game ends.")),
    panel(`Turn ${view.turn} reports`, view.events.length ? h("ul", { class: "list" }, view.events.map(eventRow)) : h("p", { class: "quiet" }, "Silence.")),
    panel("Unusual stars", suspects.length ? h("ul", { class: "list" }, suspects.map(s => h("li", { class: "row apart" }, h("button", { class: "plain", onclick: () => { selected = s.id; map.select(s.id); renderStar(); } }, s.id),
      h("span", { class: "doubt" }, `${num(s.odds)}σ over ${s.list.length} reading${s.list.length > 1 ? "s" : ""}`)))) : h("p", { class: "quiet" }, "Nothing stands out from the noise yet.")),
    panel("Research", h("div", { class: "tech" }, Object.entries(view.tech).flatMap(([f, level]) => {
      const next = view.next_level_cost[f], order = draft.orders.find(o => o.type === "research" && o.field === f), left = next && next - view.research_progress[f];
      return [h("span", null, cap(f)), h("span", { class: "pips", title: `Level ${level}` }, Array.from({ length: rules.tech[f].max_level }, (_, i) => h("i", { class: i < level ? "full" : "" }))),
        h("span", { class: "quiet" }, next ? `${left} to go` : "complete"),
        h("input", { type: "number", min: 0, max: Math.floor(view.energy), value: order?.energy ?? "", placeholder: "0", disabled: !next || !canOrder(), "aria-label": `Energy for ${f}`,
          onchange: e => { const energy = Math.floor(+e.target.value); change(list => { if (order) list.splice(list.indexOf(order), 1); if (energy > 0) list.push({ type: "research", field: f, energy }); }); } })];
    }))),
    ships.length && panel("Colony ships", h("ul", { class: "list" }, ships.map(f => h("li", { class: "row apart" }, `${f.id} to ${f.star}, turn ${f.arrives}`,
      h("button", { disabled: !canOrder() || !selected || selected === f.star || draft.orders.some(o => o.flight === f.id), onclick: () => add({ type: "redirect", flight: f.id, star: selected }) }, `Redirect to ${selected ?? "selected star"} ${rules.costs.redirect}`))))),
    panel("Civilizations", h("ul", { class: "list" }, view.rivals.map(r => {
      const pending = draft.orders.find(o => o.type === "accord" && o.partner === r.name);
      return h("li", { class: "row apart" }, h("span", { class: r.extinct ? "quiet" : "rival" }, `${r.name}${r.extinct ? ", extinct" : r.offers_accord ? ", offers accord" : ""}`),
        view.victory === "accord" && !r.extinct && h("button", { class: pending ? "on" : "", disabled: !canOrder(), onclick: () => pending ? drop(pending) : add({ type: "accord", partner: r.name, active: !r.you_offer_accord }) }, r.you_offer_accord ? "Withdraw accord" : "Offer accord"));
    })), h("button", { disabled: !canOrder(), onclick: () => dialog("Hail everyone", [h("p", { class: "quiet" }, "Every rival hears it, with a rough bearing back to you."), ...letter()], "Add hail", d => add({ type: "hail", ...signed(d) })) }, `Hail everyone ${rules.costs.hail}`)),
  ].filter(Boolean));
}
function spark(r) {
  const W = 290, H = 62, NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), hi = Math.max(6, ...r.list.map(s => s.signal + s.signal_sd)), lo = Math.min(-2, ...r.list.map(s => s.signal - s.signal_sd));
  const x = i => 8 + (r.list.length > 1 ? i / (r.list.length - 1) : 0.5) * (W - 16), y = v => 4 + (hi - v) / (hi - lo) * (H - 8);
  const put = (tag, a) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); svg.append(e); };
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("class", "spark"); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", `${r.list.length} signal readings averaging ${num(r.mean)}`);
  put("line", { x1: 0, x2: W, y1: y(0), y2: y(0), stroke: "var(--rule)" });
  r.list.forEach((s, i) => { put("line", { x1: x(i), x2: x(i), y1: y(s.signal - s.signal_sd), y2: y(s.signal + s.signal_sd), stroke: "var(--quiet)" }); put("circle", { cx: x(i), cy: y(s.signal), r: 2.2, fill: "var(--text)" }); });
  put("line", { x1: 0, x2: W, y1: y(r.mean), y2: y(r.mean), stroke: "var(--doubt)", "stroke-width": 1.5 });
  return svg;
}
function renderStar() {
  const s = view.stars.find(x => x.id === selected), box = h("div", { id: "star" });
  if (!s) box.append(panel("No star selected", h("p", { class: "quiet" }, "Choose a star on the map to read its light and send orders to it.")));
  else {
    const r = readings(s.id), d = s.dossier, kind = kindOf(s);
    box.append(panel(`${s.id}, ${s.type}`, facts([["Status", { yours: s.capital ? "Your capital" : "Your colony", rival: `Held by ${d?.owner}`, unknown: "Unknown", destroyed: "Destroyed" }[kind], kind], ["Richness", s.richness],
      kind === "yours" && ["Defense", `${s.defense} (${s.fort} forts)`], kind === "yours" && ["Income", s.income], s.crippled_until && ["Crippled until turn", s.crippled_until, "risk"], s.decoy_until && ["Decoy until turn", s.decoy_until, "risk"],
      s.distance != null && ["Distance", `${s.distance} from ${s.nearest_own}`], s.signal_from_turn != null && ["You are seeing", s.signal_from_turn > 0 ? `turn ${s.signal_from_turn}` : "before the game began"], s.signal != null && ["Signal", `${s.signal} ± ${s.signal_sd}`]]),
      r.list.length ? [spark(r), h("p", { class: "quiet" }, `Average ${num(r.mean)} ± ${num(r.sd)}: ${num(r.odds)}σ above an empty star of this type, if its output has been steady.`)] : "",
      d ? h("p", null, `Known as of turn ${d.as_of_turn}: ${d.destroyed ? "destroyed" : d.owner ? `${d.owner}'s ${d.capital ? "capital" : "colony"}, defense ${d.defense}` : "uninhabited"}.`) : ""),
      h("section", { class: "panel" }, starActions(s) ?? h("p", { class: "quiet" }, "Only debris.")));
  }
  const old = $("star"); if (old) old.replaceWith(box); else $("right").prepend(box);
}
function renderOrders() {
  const total = check.cost ?? draft.orders.reduce((t, o) => t + COST(o), 0), general = check.errors.filter(e => e.order == null), live = canOrder();
  const box = h("section", { class: "panel send", id: "orders" }, h("div", { class: "row apart" }, h("h2", null, "Orders"), h("span", { class: total > view.energy ? "risk" : "quiet" }, `${num(total)} of ${num(view.energy)} energy`)),
    draft.orders.length ? h("ul", { class: "list" }, draft.orders.map((o, i) => h("li", { class: "order" }, h("span", null, describe(o), h("span", { class: "quiet" }, `, ${COST(o)}`)),
      h("button", { class: "plain", disabled: !live, "aria-label": `Remove: ${describe(o)}`, onclick: () => drop(o) }, "Remove"), check.errors.filter(e => e.order === i).map(e => h("span", { class: "risk" }, e.message))))) : h("p", { class: "quiet" }, "None. Ending the turn like this saves your energy."),
    general.map(e => h("p", { class: "risk" }, e.message)),
    h("label", { class: "tick" }, h("input", { type: "checkbox", checked: draft.posture === "dark", disabled: !live, onchange: e => { draft.posture = e.target.checked ? "dark" : "normal"; change(() => {}); } }), "Go dark: less light, 60% income"),
    h("button", { class: "main", disabled: !live || check.errors.length > 0, onclick: guard(submit) }, view.submitted ? "Replace sealed orders" : "Seal orders and end turn"));
  const old = $("orders"); if (old) old.replaceWith(box); else $("right").append(box);
}

// ---------- start ----------
$("tools").append(...[["+", "Zoom in", () => map.zoom(0.8)], ["−", "Zoom out", () => map.zoom(1.25)], ["⟲", "Turn left", () => map.turn(60, 0)], ["⟳", "Turn right", () => map.turn(-60, 0)], ["Reset view", "Reset view", () => map.reset()]]
  .map(([t, label, onclick]) => h("button", { type: "button", "aria-label": label, title: label, onclick }, t)));
const route = guard(() => { const id = location.hash.slice(1); if (id) return open(id); stream?.close(); gid = view = null; return lobby(); });
addEventListener("hashchange", route);
rules = await call("/v1/rules");
setTheme(localStorage.getItem("darkforest.theme") ?? "sky");
route();
