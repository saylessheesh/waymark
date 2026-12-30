// Shared by the sending app (index.html) and the view page (view.html).

export const BRANCH = "data"; // encrypted entries live here, separate from the app's own files
const ITERATIONS = 600000;
const CHECK_TEXT = "waymark-check";

export const $ = (id) => document.getElementById(id);

/* ---------- Repository ---------- */

// On username.github.io/repo/ the repository can be read from the address.
export function detectRepo() {
  const host = location.hostname.toLowerCase();
  if (!host.endsWith(".github.io")) return "";
  const first = location.pathname.split("/").filter(Boolean)[0];
  const repo = first && !first.endsWith(".html") ? decodeURIComponent(first) : host;
  return `${host.split(".")[0]}/${repo}`;
}

export function parseRepo(text) {
  const m = text.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/(\.git)?\/*$/, "")
    .match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  if (!m) throw new Error("Write the repository as username/repository.");
  return `${m[1]}/${m[2]}`;
}

/* ---------- Storage on this phone ---------- */

const PREFIX = `waymark:${location.pathname.replace(/[^/]*$/, "")}:`;
export const store = {
  get(key) {
    try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; }
  },
  set(key, value) { localStorage.setItem(PREFIX + key, JSON.stringify(value)); },
  remove(key) { localStorage.removeItem(PREFIX + key); },
};

/* ---------- Encryption: PBKDF2-SHA-256 and AES-256-GCM ---------- */

export function toB64(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}
const fromB64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
export const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password.trim().normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function encrypt(key, value) {
  let bytes = new TextEncoder().encode(JSON.stringify(value));
  // Pad with spaces to a multiple of 512 bytes, so file size doesn't hint at the title.
  const padded = new Uint8Array(Math.ceil(bytes.length / 512) * 512).fill(32);
  padded.set(bytes);
  const iv = randomBytes(12);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, padded);
  return { v: 1, iv: toB64(iv), data: toB64(data) };
}

export async function decrypt(key, box) {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64(box.iv) }, key, fromB64(box.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

// check.json holds the salt, plus a known text that proves the password is right.
export async function createCheck(password) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, ITERATIONS);
  return { key, check: { v: 1, salt: toB64(salt), iterations: ITERATIONS, test: await encrypt(key, CHECK_TEXT) } };
}

export async function openCheck(password, check) {
  const iterations = Number(check.iterations);
  if (!(iterations >= ITERATIONS && iterations <= 5000000)) throw new Error("The check file in the repository is damaged.");
  const key = await deriveKey(password, fromB64(check.salt), iterations);
  try {
    if (await decrypt(key, check.test) === CHECK_TEXT) return key;
  } catch { /* wrong password */ }
  const error = new Error("That password doesn't match the one used for this repository.");
  error.wrongPassword = true;
  throw error;
}

/* ---------- GitHub ---------- */

export class GitHubError extends Error {
  constructor(status, message, apiMessage = "") {
    super(message);
    this.status = status;
    this.apiMessage = apiMessage;
  }
}

export async function github(path, { token, method = "GET", body, raw = false } = {}) {
  const headers = {
    Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${path}`,
      { method, headers, body: body && JSON.stringify(body), cache: "no-store" });
  } catch {
    throw new GitHubError(0, "GitHub can't be reached. Check the internet connection.");
  }
  if (res.ok) return res.json();

  const apiMessage = (await res.json().catch(() => ({}))).message || "";
  let message = `GitHub answered with an error (${res.status}).`;
  if (res.status === 401) message = "GitHub rejected the access token. It may have expired or been copied incompletely.";
  else if (res.status === 429 || (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(apiMessage))))
    message = "GitHub's hourly request limit is used up. Try again later.";
  else if (res.status === 403) message = "The access token isn't allowed to write here. It needs Contents: Read and write for this repository.";
  else if (res.status === 404) message = "Not found on GitHub. Check the repository name and the token's repository access.";
  throw new GitHubError(res.status, message, apiMessage);
}

/* ---------- Small helpers ---------- */

export function formatWhen(ms) {
  const date = new Date(ms);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return `Today, ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return `${date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" })}, ${time}`;
}

export const formatAccuracy = (m) => m >= 1000 ? `within ${(m / 1000).toFixed(1)} km` : `within ${Math.max(1, Math.round(m))} m`;

export function showMessage(el, text, kind = "") {
  el.textContent = text;
  el.className = `message ${kind}`;
  el.hidden = !text;
}

export function setupPage() {
  for (const button of document.querySelectorAll("[data-reveal]")) {
    button.addEventListener("click", () => {
      const input = $(button.dataset.reveal);
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      button.textContent = show ? "Hide" : "Show";
    });
  }
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  if (ios && !installed && $("ios-hint")) $("ios-hint").hidden = false;
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}
