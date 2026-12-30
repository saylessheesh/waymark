import {
  $, BRANCH, store, detectRepo, parseRepo, github, openCheck, decrypt,
  formatWhen, formatAccuracy, showMessage, setupPage,
} from "./common.js";

const PAGE = 20;
const REFRESH_MS = 3 * 60 * 1000; // GitHub allows 60 requests an hour without a token
const ENTRY = /^loc-(\d+)-[0-9a-f]+\.json$/;

let config = store.get("viewer"); // { repo, password }
let key = null;
let checkSha = null;
let files = [];
let limit = PAGE;
let loading = false;
let lastLoad = 0;
const entries = new Map(); // file name -> decrypted entry, or null if unreadable

/* ---------- Loading ---------- */

async function readFile(file) {
  // The raw address doesn't count against the hourly limit. Entry files never change.
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${config.repo}/${BRANCH}/${file.path}`);
    if (res.ok) return await res.json();
  } catch { /* use the API instead */ }
  return github(`${config.repo}/git/blobs/${file.sha}`, { raw: true });
}

async function loadEntries() {
  const wanted = files.slice(0, limit).filter((f) => !entries.has(f.path));
  let failure = null;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (wanted.length && !failure) {
      const file = wanted.shift();
      let box;
      try { box = await readFile(file); } catch (error) { failure = error; return; }
      try { entries.set(file.path, await decrypt(key, box)); } catch { entries.set(file.path, null); }
    }
  }));
  render();
  if (failure) throw failure;
}

async function load() {
  let tree;
  try {
    ({ tree } = await github(`${config.repo}/git/trees/${BRANCH}`));
  } catch (error) {
    if (error.status !== 404) throw error;
    const none = new Error("Nothing has been set up in this repository yet. Finish the setup in the sending app first.");
    none.notReady = true;
    throw none;
  }
  const check = tree.find((f) => f.path === "check.json");
  if (!check) throw new Error("The check file is missing from the repository. Open the sending app's settings and tap Save.");
  if (!key || check.sha !== checkSha) {
    key = await openCheck(config.password, await github(`${config.repo}/git/blobs/${check.sha}`, { raw: true }));
    checkSha = check.sha;
    entries.clear();
  }
  files = tree.filter((f) => ENTRY.test(f.path))
    .sort((a, b) => Number(b.path.match(ENTRY)[1]) - Number(a.path.match(ENTRY)[1]));
  await loadEntries();
}

async function refresh() {
  if (loading || !config) return;
  loading = true;
  $("refresh").disabled = true;
  $("refresh").textContent = "Loading…";
  try {
    await load();
    lastLoad = Date.now();
    showMessage($("message"), "");
    $("updated").textContent = `Updated ${formatWhen(lastLoad).toLowerCase()}`;
  } catch (error) {
    if (error.wrongPassword) {
      lock();
      showMessage($("unlock-message"), error.message, "error");
    } else {
      showMessage($("message"), error.message, "error");
    }
  } finally {
    loading = false;
    $("refresh").disabled = false;
    $("refresh").textContent = "Refresh";
  }
}

/* ---------- Showing entries ---------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function card(entry, newest) {
  const item = el("li", newest ? "entry sign" : "entry");
  item.append(el("h2", "", String(entry.title)));
  if (entry.place) item.append(el("p", "place", String(entry.place)));
  item.append(el("p", "when", formatWhen(entry.time)));
  const lat = Number(entry.lat).toFixed(6);
  const lng = Number(entry.lng).toFixed(6);
  item.append(el("p", "coords", `${lat}, ${lng} (${formatAccuracy(Number(entry.acc))})`));

  const actions = el("div", "actions");
  const map = el("a", "button", "Open in Maps");
  map.href = `https://www.google.com/maps/search/?api=1&query=${lat}%2C${lng}`;
  map.target = "_blank";
  map.rel = "noopener noreferrer";
  const copy = el("button", "plain", "Copy coordinates");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(`${lat}, ${lng}`); copy.textContent = "Copied"; }
    catch { copy.textContent = "Couldn't copy"; }
    setTimeout(() => { copy.textContent = "Copy coordinates"; }, 2000);
  });
  actions.append(map, copy);
  item.append(actions);
  return item;
}

function render() {
  const shown = files.slice(0, limit).map((f) => entries.get(f.path));
  const good = shown.filter(Boolean);
  const bad = shown.filter((e) => e === null).length;
  $("list").replaceChildren(...good.map((entry, i) => card(entry, i === 0)));
  $("empty").hidden = files.length > 0;
  $("older").hidden = files.length <= limit;
  $("unreadable").hidden = !bad;
  $("unreadable").textContent = bad === 1 ? "1 entry couldn't be decrypted." : `${bad} entries couldn't be decrypted.`;
}

$("older").addEventListener("click", async () => {
  limit += PAGE;
  $("older").disabled = true;
  try { await loadEntries(); } catch (error) { showMessage($("message"), error.message, "error"); }
  $("older").disabled = false;
});

/* ---------- Unlocking ---------- */

function lock() {
  store.remove("viewer");
  $("view-repo").value = config?.repo || detectRepo();
  $("view-password").value = "";
  config = key = checkSha = null;
  files = [];
  limit = PAGE;
  entries.clear();
  render();
  $("viewer").hidden = true;
  $("lock").hidden = true;
  $("unlock").hidden = false;
  showMessage($("unlock-message"), "");
}

function showViewer() {
  $("unlock").hidden = true;
  $("viewer").hidden = false;
  $("lock").hidden = false;
}

$("unlock-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("unlock-button");
  const message = $("unlock-message");
  if (loading) return;
  loading = true;
  button.disabled = true;
  button.textContent = "Unlocking…";
  showMessage(message, "");
  try {
    config = { repo: parseRepo($("view-repo").value), password: $("view-password").value.trim() };
    if (!config.password) throw new Error("Enter the password.");
    key = null;
    try {
      await load();
    } catch (error) {
      if (!key) throw error; // unlocked, but some entries failed to load
      showMessage($("message"), error.message, "error");
    }
    if ($("remember").checked) store.set("viewer", config);
    lastLoad = Date.now();
    $("updated").textContent = `Updated ${formatWhen(lastLoad).toLowerCase()}`;
    showViewer();
  } catch (error) {
    config = null;
    showMessage(message, error.message, "error");
  } finally {
    loading = false;
    button.disabled = false;
    button.textContent = "Unlock";
  }
});

$("refresh").addEventListener("click", refresh);
$("lock").addEventListener("click", lock);
const refreshIfDue = () => { if (!document.hidden && Date.now() - lastLoad > REFRESH_MS - 1000) refresh(); };
setInterval(refreshIfDue, REFRESH_MS);
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastLoad > 60000) refresh(); });

setupPage();
if (config) { showViewer(); $("empty").hidden = true; refresh(); } else lock();
