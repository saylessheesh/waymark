import {
  $, BRANCH, store, detectRepo, parseRepo, github, GitHubError, createCheck, openCheck,
  encrypt, toB64, randomBytes, formatWhen, formatAccuracy, showMessage, setupPage,
} from "./common.js";

let config = store.get("sender"); // { repo, token, password }
let key = null;
let sending = false;

/* ---------- Connecting to the repository ---------- */

const encodeFile = (value) => toB64(new TextEncoder().encode(JSON.stringify(value)));

// Returns the encryption key. The first time, it also creates the data branch.
async function connect({ repo, token, password }) {
  try {
    const check = await github(`${repo}/contents/check.json?ref=${BRANCH}`, { token, raw: true });
    return await openCheck(password, check);
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  const { key, check } = await createCheck(password);
  const tree = await github(`${repo}/git/trees`, { token, method: "POST", body: {
    tree: [{ path: "check.json", mode: "100644", type: "blob", content: JSON.stringify(check) }] } });
  const commit = await github(`${repo}/git/commits`, { token, method: "POST", body: {
    message: "Set up", tree: tree.sha, parents: [] } });
  try {
    await github(`${repo}/git/refs`, { token, method: "POST", body: { ref: `refs/heads/${BRANCH}`, sha: commit.sha } });
  } catch (error) {
    if (error.status !== 422) throw error;
    // The branch exists but has no check file yet.
    await github(`${repo}/contents/check.json`, { token, method: "PUT", body: {
      message: "Set up", branch: BRANCH, content: encodeFile(check) } });
  }
  return key;
}

$("setup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("save");
  const message = $("setup-message");
  button.disabled = true;
  button.textContent = "Checking…";
  showMessage(message, "");
  try {
    const next = {
      repo: parseRepo($("repo").value),
      token: $("token").value.trim(),
      password: $("password").value.trim(),
    };
    if (!next.token) throw new Error("Paste the access token.");
    if (next.password.length < 12) throw new Error("Use at least 12 characters for the password, or tap Create one.");
    const nextKey = await connect(next);
    // Writes one unused blob: proves the token can write without adding a file.
    await github(`${next.repo}/git/blobs`, { token: next.token, method: "POST", body: { content: "ok" } });
    store.set("sender", next);
    config = next;
    key = nextKey;
    showMain();
    flush();
  } catch (error) {
    showMessage(message, error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Save";
  }
});

$("generate").addEventListener("click", () => {
  const letters = "abcdefghjkmnpqrstvwxyz0123456789"; // 32 characters, 100 bits in total
  const text = [...randomBytes(20)].map((b) => letters[b % 32]).join("").replace(/(.{4})(?=.)/g, "$1-");
  $("password").type = "text";
  $("password").value = text;
  document.querySelector("[data-reveal=password]").textContent = "Hide";
  showMessage($("setup-message"), "Copy this password and keep it safe. The view page needs exactly the same one, and it can't be recovered.");
});

/* ---------- Finding the position ---------- */

// Watches for a few seconds and keeps the most accurate position.
function locate(onUpdate) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser can't share its location."));
    let best = null;
    let settle = null;
    const finish = (error) => {
      navigator.geolocation.clearWatch(watch);
      clearTimeout(limit);
      clearTimeout(settle);
      best ? resolve(best) : reject(error);
    };
    const limit = setTimeout(() => finish(new Error("No position found. Move near a window or outside and try again.")), 30000);
    const watch = navigator.geolocation.watchPosition(({ coords }) => {
      if (!best || coords.accuracy <= best.acc) {
        best = { lat: coords.latitude, lng: coords.longitude, acc: coords.accuracy };
        onUpdate(best);
      }
      settle ??= setTimeout(finish, 8000);
      if (best.acc <= 15) setTimeout(finish, 0);
    }, (error) => {
      if (error.code === 1) {
        best = null;
        finish(new Error("Location access is off. Allow it for this app in the phone's settings, then try again."));
      } else if (error.code === 2 && !best) {
        finish(new Error("The phone couldn't find its position. Check that location is switched on."));
      }
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 28000 });
  });
}

/* ---------- Sending ---------- */

const getQueue = () => store.get("queue") || [];

async function upload(entry) {
  for (let attempt = 0; ; attempt++) {
    try {
      key ??= await connect(config);
      const { id, ...value } = entry;
      await github(`${config.repo}/contents/${id}.json`, { token: config.token, method: "PUT", body: {
        message: "Add entry", branch: BRANCH, content: encodeFile(await encrypt(key, value)) } });
      return;
    } catch (error) {
      if (!(error instanceof GitHubError)) throw error;
      // The file is already there: an earlier try arrived, only its answer got lost.
      if (error.status === 422 && /sha/i.test(error.apiMessage)) return;
      if (attempt >= 2 || ![404, 409, 500, 502, 503].includes(error.status)) throw error;
      if (error.status === 404) key = null; // the data branch may be gone, so set it up again
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
}

// Sends everything waiting. Entries stay in the queue until GitHub has them.
async function flush() {
  if (sending || !config) return null;
  sending = true;
  try {
    while (getQueue().length) {
      const entry = getQueue()[0];
      await upload(entry);
      store.set("queue", getQueue().filter((e) => e.id !== entry.id));
      store.set("last", { title: entry.title, time: entry.time });
    }
    return null;
  } catch (error) {
    return error;
  } finally {
    sending = false;
    showStatus();
  }
}

function showStatus() {
  const last = store.get("last");
  const waiting = getQueue().length;
  $("last").textContent = last ? `Last sent: ${last.title}, ${formatWhen(last.time)}` : "";
  $("waiting").hidden = !waiting;
  $("waiting-text").textContent = waiting === 1 ? "1 location is waiting to be sent." : `${waiting} locations are waiting to be sent.`;
}

function showPosition(p) {
  $("coords").textContent = `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;
  $("accuracy").textContent = `Accurate ${formatAccuracy(p.acc)}`;
  $("position").hidden = false;
}

$("share-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("share");
  const label = $("share-label");
  const message = $("message");
  const title = $("title").value.trim();
  if (!title) {
    showMessage(message, "Add a title first, for example Supermarket.", "error");
    $("title").focus();
    return;
  }
  document.activeElement?.blur();
  button.disabled = true;
  showMessage(message, "");
  $("position").hidden = true;
  try {
    label.textContent = "Finding position…";
    const time = Date.now();
    const position = await locate(showPosition);
    label.textContent = "Sending…";
    const id = `loc-${time}-${[...randomBytes(4)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    store.set("queue", [...getQueue(), { id, title, place: $("place").value.trim(), time, ...position }]);
    $("title").value = "";
    $("place").value = "";
    while (sending) await new Promise((r) => setTimeout(r, 200));
    const error = await flush();
    if (error) {
      showMessage(message, `Not sent yet. ${error.message} It's saved on this phone.`, "error");
    } else {
      navigator.vibrate?.(60);
      showMessage(message, position.acc > 200
        ? `Sent, but the position is only accurate ${formatAccuracy(position.acc)}. Check that precise location is on.`
        : `${title} sent.`, position.acc > 200 ? "" : "ok");
    }
  } catch (error) {
    showMessage(message, error.message, "error");
  } finally {
    button.disabled = false;
    label.textContent = "Share my location";
  }
});

$("retry").addEventListener("click", async () => {
  $("retry").disabled = true;
  const error = await flush();
  $("retry").disabled = false;
  showMessage($("message"), error ? `Not sent yet. ${error.message}` : "All locations sent.", error ? "error" : "ok");
});

/* ---------- Screens ---------- */

function showMain() {
  $("setup").hidden = true;
  $("main").hidden = false;
  $("open-setup").hidden = false;
  showStatus();
}

function showSetup() {
  $("repo").value = config?.repo || detectRepo();
  $("token").value = config?.token || "";
  $("password").value = config?.password || "";
  $("cancel").hidden = !config;
  $("main").hidden = true;
  $("open-setup").hidden = true;
  $("setup").hidden = false;
  showMessage($("setup-message"), "");
}

$("open-setup").addEventListener("click", showSetup);
$("cancel").addEventListener("click", showMain);
addEventListener("online", flush);
document.addEventListener("visibilitychange", () => { if (!document.hidden) flush(); });

if (location.pathname.endsWith("/")) location.replace("index.html"); // keeps the installed app's address stable
setupPage();
config ? showMain() : showSetup();
flush();
