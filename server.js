/**
 * Credit Union Department (State of Texas) - Node.js + MySQL Server
 *
 * Designed for Hostinger Node.js Web App + MySQL 8.0+ in production, and
 * zero-config local development.
 *
 * Usage:
 *   npm start                                      Start HTTP server (PORT or 5517)
 *   npm run init-db                                Create MySQL tables & seed data
 *   node server.js adduser <user> <pass> [Name]    Create/update staff account
 *   node server.js passwd <user> <newpass>         Update staff password
 *   node server.js deluser <user>                  Delete staff account
 */

"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { DatabaseRepository, readJson, writeJson } = require("./lib/db");

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const UPLOADS_DIR = path.join(ROOT, "uploads");
const CONTENT_FILE = path.join(DATA_DIR, "content.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const TRANSLATIONS_FILE = path.join(DATA_DIR, "translations.json");
const FIRST_PASSWORD_FILE = path.join(DATA_DIR, "initial-admin-password.txt");

const SESSION_HOURS = 8;
const IDLE_MINUTES = 15;
const HISTORY_KEEP = 100;
const MAX_CONTENT_BYTES = 2 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const UPLOAD_TYPES = new Set([".pdf", ".doc", ".docx", ".xls", ".xlsx", ".csv", ".txt", ".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const PUBLIC_FILES = new Set(["index.html", "CUD_Admin_Portal.html", "favicon.ico"]);
const PUBLIC_DIRS = new Set(["uploads", "assets"]);
const SECTIONS = new Set(["notice", "home", "complaint", "public_info", "meetings", "news", "events", "rules", "docs", "faq", "cus", "contact"]);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://translate.google.com https://translate.googleapis.com https://translate-pa.googleapis.com https://www.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://translate.googleapis.com https://www.gstatic.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://www.google.com https://www.gstatic.com https://translate.google.com https://translate.googleapis.com https://fonts.gstatic.com",
  "connect-src 'self' https://translate.googleapis.com https://translate-pa.googleapis.com https://fonts.gstatic.com",
  "frame-src 'self' https://translate.googleapis.com https://translate.google.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

// ---------- Password Hashing (PBKDF2-HMAC-SHA256, 310,000 iterations) ----------

function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const digest = crypto
    .pbkdf2Sync(String(password), Buffer.from(salt, "hex"), 310000, 32, "sha256")
    .toString("hex");
  return { salt, hash: digest };
}

function checkPassword(user, password) {
  const { hash } = hashPassword(password, user.salt);
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(user.hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const DUMMY_USER = hashPassword(crypto.randomBytes(16).toString("hex"));

// ---------- Input Cleaning ----------

function clean(value, depth = 0) {
  if (depth > 6) throw new Error("Content is nested too deeply");
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") {
    if (value.length > 20000) throw new Error("A text field is longer than 20,000 characters");
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => clean(v, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[String(k).slice(0, 64)] = clean(v, depth + 1);
    }
    return out;
  }
  throw new Error("Unsupported value");
}

function safeFilename(rawName) {
  const parsed = path.parse(path.basename(rawName || "file"));
  const base = parsed.name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 80) || "file";
  return { base, ext: parsed.ext.toLowerCase() };
}

// ---------- Spanish Translation Support ----------

const TRANSLATE = {
  notice: ["label", "text", "linkText"],
  home: ["eyebrow", "heading", "intro", "glanceEyebrow", "glanceHeading", "statsNote", "aboutHeading", "about", "about2", "stats.label", "facts.text"],
  complaint: [
    "pageTitle", "pageIntro", "helpHeading", "helpIntro", "helpPhases.text",
    "regulatorsHeading", "regulatorsIntro", "regulators.name",
    "actionHeading", "submitLabel", "prepEyebrow", "prepHeading", "prepIntro", "prepItems.text", "prepNote",
    "nextHeading", "nextSteps.text", "faqsHeading", "faqs.q", "faqs.a", "authorityHeading", "authorityText",
  ],
  public_info: ["heading", "intro", "notes"],
  meetings: ["title", "timeNote", "where"],
  news: ["t", "p", "c"],
  events: ["t", "where"],
  rules: ["title", "sum"],
  docs: ["t"],
  faq: ["q", "a"],
};

const TRANSLATION_SYSTEM = `You translate public website text for the Credit Union Department, a Texas state agency, from English into Spanish for Texas residents.
Write clear, plain, formal Spanish (use "usted") at about an 8th-grade reading level. Match existing terms:
- credit union: cooperativa de crédito
- state-chartered credit union: cooperativa de crédito con licencia estatal
- member: socio
- Credit Union Department: Departamento de Cooperativas de Crédito
- Credit Union Commission: Comisión de Cooperativas de Crédito
- complaint: queja
Keep legal citations, acronyms (NCUA, NASCUS, CUD), phone numbers, email addresses and URLs untouched. Return JSON {"translations":[{"id":"0","es":"..."}]}.`;

function* translatable(section, value) {
  const fields = TRANSLATE[section] || [];
  const items = Array.isArray(value) ? value : [value];
  for (const obj of items) {
    if (!obj || typeof obj !== "object") continue;
    for (const f of fields) {
      if (f.includes(".")) {
        const [lst, key] = f.split(".", 2);
        for (const sub of obj[lst] || []) {
          if (sub && typeof sub === "object") yield [sub, key];
        }
      } else {
        yield [obj, f];
      }
    }
  }
}

async function callClaudeTranslate(strings) {
  let apiKey = process.env.ANTHROPIC_API_KEY || "";
  const keyFile = path.join(DATA_DIR, "anthropic-api-key.txt");
  if (!apiKey && fs.existsSync(keyFile)) apiKey = fs.readFileSync(keyFile, "utf8").trim();
  if (!apiKey) {
    throw new Error("Spanish translation is not set up: set ANTHROPIC_API_KEY in environment variables.");
  }

  const out = {};
  for (let start = 0; start < strings.length; start += 40) {
    const batch = strings.slice(start, start + 40);
    const items = batch.map((t, i) => ({ id: String(i), en: t }));
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: process.env.CUD_TRANSLATION_MODEL || "claude-sonnet-4-5",
        max_tokens: 8192,
        system: TRANSLATION_SYSTEM,
        messages: [{ role: "user", content: 'Translate each item\'s "en" text into Spanish as JSON {"translations":[{"id","es"}]}:\n' + JSON.stringify(items) }],
      }),
    });
    if (!resp.ok) throw new Error(`Translation service returned HTTP ${resp.status}`);
    const data = await resp.json();
    const txt = (data.content || []).find((b) => b.type === "text")?.text || "{}";
    const jsonMatch = txt.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : txt);
    for (const t of parsed.translations || []) {
      const idx = Number(t.id);
      if (!Number.isNaN(idx) && idx < batch.length && t.es && t.es.trim()) {
        out[batch[idx]] = t.es.trim();
      }
    }
  }
  return out;
}

async function addSpanish(repo, sections) {
  const memory = await repo.getTranslationMemory();
  const seedPairs = {};
  for (const [name, value] of Object.entries(sections)) {
    for (const [obj, key] of translatable(name, value)) {
      const enVal = typeof obj[key] === "string" ? obj[key].trim() : "";
      const esVal = typeof obj[key + "_es"] === "string" ? obj[key + "_es"].trim() : "";
      if (enVal && esVal && !memory[enVal]) {
        memory[enVal] = esVal;
        seedPairs[enVal] = esVal;
      }
    }
  }
  if (Object.keys(seedPairs).length) await repo.saveTranslations(seedPairs);

  const pairs = [];
  for (const [name, value] of Object.entries(sections)) {
    for (const p of translatable(name, value)) pairs.push(p);
  }
  const missingSet = new Set();
  for (const [obj, key] of pairs) {
    const enVal = typeof obj[key] === "string" ? obj[key].trim() : "";
    if (enVal && !memory[enVal]) missingSet.add(enVal);
  }

  let done = 0;
  let warning = null;
  if (missingSet.size > 0) {
    try {
      const translated = await callClaudeTranslate([...missingSet]);
      Object.assign(memory, translated);
      done = Object.keys(translated).length;
      await repo.saveTranslations(translated);
    } catch (err) {
      warning = err.message;
    }
  }

  for (const [obj, key] of pairs) {
    const enVal = typeof obj[key] === "string" ? obj[key].trim() : "";
    const es = enVal ? memory[enVal] : null;
    if (es) obj[key + "_es"] = es;
    else if (!obj[key + "_es"]) delete obj[key + "_es"];
  }
  return { done, warning };
}

// ---------- HTTP Helpers ----------

function isHttpsRequest(req) {
  return process.env.CUD_HTTPS === "1" || req.headers["x-forwarded-proto"] === "https";
}

function setSecurityHeaders(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (isHttpsRequest(req)) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
}

function sendJson(req, res, status, data, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(data), "utf8");
  setSecurityHeaders(req, res);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": String(body.length),
    ...extraHeaders,
  });
  res.end(body);
}

function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(new Error("The request is too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBody(req, MAX_CONTENT_BYTES);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch (_) {
    throw new Error("Invalid JSON body");
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  for (const part of String(cookieHeader || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
  }
  return out;
}

function clientIp(req) {
  const xf = req.headers["x-forwarded-for"];
  if (xf) return String(xf).split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}

// ---------- Bootstrap & Server ----------

const repo = new DatabaseRepository();

async function bootstrap() {
  const seedContent = readJson(CONTENT_FILE, {});
  const seedUsers = readJson(USERS_FILE, {});
  const seedTranslations = readJson(TRANSLATIONS_FILE, {});
  await repo.init(seedContent, seedUsers, seedTranslations);

  // Allow setting initial admin credentials via Hostinger Environment Variables
  if (process.env.CUD_ADMIN_PASSWORD) {
    const adminUser = (process.env.CUD_ADMIN_USER || "admin").trim().toLowerCase();
    const adminName = (process.env.CUD_ADMIN_NAME || "Site administrator").trim();
    const existing = await repo.getUser(adminUser);
    if (!existing) {
      const { salt, hash } = hashPassword(process.env.CUD_ADMIN_PASSWORD);
      await repo.upsertUser(adminUser, adminName, salt, hash);
      console.log(`Initialized admin account '${adminUser}' from CUD_ADMIN_PASSWORD.`);
    }
  }

  if ((await repo.countUsers()) === 0) {
    const pw = crypto.randomBytes(10).toString("base64url");
    const { salt, hash } = hashPassword(pw);
    await repo.upsertUser("admin", "Site administrator", salt, hash);
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      FIRST_PASSWORD_FILE,
      `Staff Portal first sign-in\nUsername: admin\nPassword: ${pw}\n\nChange it with:  node server.js passwd admin <newPassword>\nthen delete this file.\n`,
      "utf8"
    );
    console.log("Created initial staff account 'admin'. Password saved to data/initial-admin-password.txt");
  }
}

async function getSessionUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies.cud_session || "";
  const username = await repo.validateAndTouchSession(token, IDLE_MINUTES * 60);
  return { username, token };
}

async function requireUser(req, res) {
  const { username } = await getSessionUser(req);
  if (!username) {
    sendJson(req, res, 401, { error: "Please sign in again" });
    return null;
  }
  if (req.method !== "GET" && req.headers["x-cud"] !== "1") {
    sendJson(req, res, 403, { error: "Request blocked" });
    return null;
  }
  return username;
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url, "http://localhost");
      const pathname = urlObj.pathname;

      // Dynamic content.js directly from MySQL (or local dev store)
      if (req.method === "GET" && pathname === "/content.js") {
        const content = await repo.getContent();
        delete content._version;
        const js = "window.CUD_CONTENT=" + JSON.stringify(content).replace(/<\//g, "<\\/") + ";";
        const body = Buffer.from(js, "utf8");
        setSecurityHeaders(req, res);
        res.writeHead(200, {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-cache",
          "Content-Length": String(body.length),
        });
        res.end(body);
        return;
      }

      // API Routes
      if (pathname.startsWith("/api/")) {
        return await handleApi(req, res, pathname, urlObj.searchParams);
      }

      if (req.method !== "GET") {
        setSecurityHeaders(req, res);
        res.writeHead(405).end("Method Not Allowed");
        return;
      }

      // Static public files whitelist
      const rel = decodeURIComponent(pathname).replace(/^\/+/, "") || "index.html";
      const parts = rel.split("/");
      const allowed =
        !parts.includes("..") &&
        !rel.includes("\\") &&
        !rel.includes(":") &&
        (PUBLIC_FILES.has(rel) || (parts.length === 2 && PUBLIC_DIRS.has(parts[0]) && Boolean(parts[1])));

      const filePath = path.join(ROOT, rel);
      if (!allowed || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        setSecurityHeaders(req, res);
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not Found");
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const content = fs.readFileSync(filePath);
      setSecurityHeaders(req, res);
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Content-Length": String(content.length),
      });
      res.end(content);
    } catch (err) {
      console.error("[CUD Server Error]", err);
      sendJson(req, res, 400, { error: err.message || "Request failed" });
    }
  });
}

async function handleApi(req, res, pathname, query) {
  // Public GET routes
  if (req.method === "GET") {
    if (pathname === "/api/health") {
      return sendJson(req, res, 200, { ok: true, runtime: "nodejs", database: repo.backend });
    }
    if (pathname === "/api/complaints/status") {
      const tid = String(query.get("id") || "").trim().toUpperCase();
      if (!/^CUD-\d{4}-\d{3,6}$/.test(tid)) {
        return sendJson(req, res, 400, { error: "Enter a valid tracking number such as CUD-2026-0487" });
      }
      const rec = await repo.getComplaintPublic(tid);
      if (!rec) return sendJson(req, res, 404, { error: "Tracking number not found" });
      return sendJson(req, res, 200, rec);
    }
    if (pathname === "/api/me") {
      const { username } = await getSessionUser(req);
      if (!username) return sendJson(req, res, 401, { error: "Not signed in" });
      const info = (await repo.getUser(username)) || {};
      return sendJson(req, res, 200, { user: username, name: info.name || username, db: repo.backend === "mysql" ? "mysql" : "sqlite" });
    }

    const user = await requireUser(req, res);
    if (!user) return;
    if (pathname === "/api/content") return sendJson(req, res, 200, await repo.getContent());
    if (pathname === "/api/history") return sendJson(req, res, 200, await repo.listRevisions());
    if (pathname === "/api/audit") return sendJson(req, res, 200, await repo.listAudit());
    if (pathname === "/api/admin/complaints") return sendJson(req, res, 200, await repo.listComplaintsAdmin());
    return sendJson(req, res, 404, { error: "Not found" });
  }

  // POST routes
  if (req.method === "POST") {
    if (pathname === "/api/login") {
      const ip = clientIp(req);
      if (!(await repo.checkRateLimit(ip))) {
        return sendJson(req, res, 429, { error: "Too many attempts. Wait 15 minutes and try again." });
      }
      const data = await readJsonBody(req);
      const username = String(data.username || "").trim().toLowerCase();
      const password = String(data.password || "");
      const user = await repo.getUser(username);
      const ok = checkPassword(user || DUMMY_USER, password) && Boolean(user);
      if (!ok) {
        await repo.recordLoginFailure(ip);
        await repo.logAudit(username || "(blank)", "Failed sign-in", ip);
        return sendJson(req, res, 401, { error: "That username and password do not match our records" });
      }
      const token = crypto.randomBytes(24).toString("base64url");
      await repo.clearLoginFailures(ip);
      await repo.createSession(token, username, IDLE_MINUTES * 60, SESSION_HOURS * 3600, ip);
      await repo.logAudit(username, "Signed in", "Staff Portal");
      const secureFlag = isHttpsRequest(req) ? "; Secure" : "";
      const cookie = `cud_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}${secureFlag}`;
      return sendJson(
        req,
        res,
        200,
        { user: username, name: user.name || username, db: repo.backend === "mysql" ? "mysql" : "sqlite" },
        { "Set-Cookie": cookie }
      );
    }

    if (pathname === "/api/logout") {
      const { username, token } = await getSessionUser(req);
      await repo.destroySession(token);
      if (username) await repo.logAudit(username, "Signed out", "Staff Portal");
      const secureFlag = isHttpsRequest(req) ? "; Secure" : "";
      return sendJson(req, res, 200, { ok: true }, { "Set-Cookie": `cud_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureFlag}` });
    }

    if (pathname === "/api/complaints") {
      if (req.headers["x-cud"] !== "1") return sendJson(req, res, 403, { error: "Request blocked" });
      const data = await readJsonBody(req);
      const cu = String(data.cu || "").trim();
      const desc = String(data.desc || "").trim();
      const name = String(data.name || "").trim();
      const email = String(data.email || "").trim();
      if (!cu || desc.length < 20 || !name || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return sendJson(req, res, 400, { error: "Please complete all required complaint fields." });
      }
      const created = await repo.createComplaint(data, "online form", "Online submission");
      await repo.logAudit("public", "Submitted complaint", `${created.id} (${cu})`);
      return sendJson(req, res, 201, created);
    }

    if (pathname === "/api/rules/comment") {
      if (req.headers["x-cud"] !== "1") return sendJson(req, res, 403, { error: "Request blocked" });
      const data = await readJsonBody(req);
      const ruleId = String(data.ruleId || "").trim();
      const name = String(data.name || "").trim();
      const org = String(data.org || "").trim();
      const comment = String(data.comment || "").trim();
      if (!ruleId || !name || comment.length < 10) {
        return sendJson(req, res, 400, { error: "Enter your name and a comment of at least 10 characters." });
      }
      const updated = await repo.addRuleComment(ruleId, name, org, comment, clientIp(req));
      if (!updated) return sendJson(req, res, 404, { error: "Proposed rule not found" });
      await repo.logAudit("public", "Submitted rule comment", updated.citation);
      return sendJson(req, res, 201, updated);
    }

    if (pathname === "/api/subscriptions") {
      if (req.headers["x-cud"] !== "1") return sendJson(req, res, 403, { error: "Request blocked" });
      const data = await readJsonBody(req);
      const email = String(data.email || "").trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return sendJson(req, res, 400, { error: "Enter a valid email address." });
      }
      const topics = Array.isArray(data.topics) ? data.topics.map((t) => String(t).slice(0, 40)) : ["rules", "bulletins"];
      const resSub = await repo.upsertSubscription(email, topics, data.frequency || "As soon as posted");
      return sendJson(req, res, 201, { ok: true, email: resSub.email });
    }

    // Authenticated POST routes
    const user = await requireUser(req, res);
    if (!user) return;

    if (pathname === "/api/admin/complaints") {
      const info = (await repo.getUser(user)) || {};
      const data = await readJsonBody(req);
      const created = await repo.createComplaint(data, "phone/staff intake", info.name || user);
      await repo.logAudit(user, "Logged complaint", created.id);
      return sendJson(req, res, 201, created);
    }

    if (pathname === "/api/upload") {
      const rawName = decodeURIComponent(String(req.headers["x-filename"] || ""));
      const { base, ext } = safeFilename(rawName);
      if (!UPLOAD_TYPES.has(ext)) {
        return sendJson(req, res, 400, { error: "Upload a PDF, Word, Excel, CSV, text or image file" });
      }
      const buf = await readBody(req, MAX_UPLOAD_BYTES);
      if (!buf.length) return sendJson(req, res, 400, { error: "The file is empty" });
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      let name = base + ext;
      let n = 2;
      while (fs.existsSync(path.join(UPLOADS_DIR, name))) {
        name = `${base}-${n}${ext}`;
        n++;
      }
      fs.writeFileSync(path.join(UPLOADS_DIR, name), buf);
      await repo.logAudit(user, "Uploaded file", name);
      const sizeLabel = buf.length >= 1048576 ? `${(buf.length / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(buf.length / 1024))} KB`;
      return sendJson(req, res, 200, { url: "uploads/" + name, name, size: sizeLabel });
    }

    if (pathname === "/api/restore") {
      const data = await readJsonBody(req);
      const hid = String(data.id || "");
      if (!/^[0-9-]+$/.test(hid)) return sendJson(req, res, 400, { error: "Unknown version" });
      const restored = await repo.restoreRevision(hid, user, HISTORY_KEEP);
      if (!restored) return sendJson(req, res, 400, { error: "That version no longer exists" });
      await repo.logAudit(user, "Restored version", restored.saved || hid);
      return sendJson(req, res, 200, { version: restored.version });
    }

    if (pathname === "/api/translate") {
      const content = await repo.getContent();
      const sections = {};
      for (const [k, v] of Object.entries(content)) {
        if (TRANSLATE[k]) sections[k] = v;
      }
      const { done, warning } = await addSpanish(repo, sections);
      const newVer = await repo.saveBulkSections(sections, content._version || 0, user, "Before updating Spanish", HISTORY_KEEP);
      if (newVer === null) {
        return sendJson(req, res, 409, { error: "Someone published while the translation ran. Select Update Spanish again." });
      }
      await repo.logAudit(user, "Updated Spanish", `${done} new item${done === 1 ? "" : "s"}`);
      return sendJson(req, res, 200, { version: newVer, translated: done, warning });
    }

    return sendJson(req, res, 404, { error: "Not found" });
  }

  // PUT routes
  if (req.method === "PUT") {
    const user = await requireUser(req, res);
    if (!user) return;

    if (pathname === "/api/content") {
      const data = await readJsonBody(req);
      const section = String(data.section || "");
      if (!SECTIONS.has(section)) return sendJson(req, res, 400, { error: "Unknown section" });
      const value = clean(data.data);
      const { done, warning } = await addSpanish(repo, { [section]: value });
      const newVer = await repo.saveSection(section, value, data.version, user, HISTORY_KEEP);
      if (newVer === null) {
        return sendJson(req, res, 409, {
          error: "Someone else saved changes since you opened this page. Reload to see them, then make your edits again.",
        });
      }
      // Mirror backup snapshot to data/content.json when writable
      try {
        writeJson(CONTENT_FILE, await repo.getContent());
      } catch (_) {}
      await repo.logAudit(user, "Published changes", section);
      if (done) await repo.logAudit(user, "Translated to Spanish", `${done} new item${done === 1 ? "" : "s"}`);
      return sendJson(req, res, 200, { version: newVer, translated: done, warning });
    }

    if (pathname.startsWith("/api/admin/complaints/")) {
      const tid = decodeURIComponent(pathname.split("/").pop() || "").toUpperCase();
      const info = (await repo.getUser(user)) || {};
      const updates = clean(await readJsonBody(req));
      const ok = await repo.updateComplaintAdmin(tid, updates, info.name || user);
      if (!ok) return sendJson(req, res, 404, { error: "Complaint not found" });
      await repo.logAudit(user, "Updated complaint", tid);
      return sendJson(req, res, 200, { ok: true });
    }

    return sendJson(req, res, 404, { error: "Not found" });
  }

  sendJson(req, res, 404, { error: "Not found" });
}

// ---------- CLI Entrypoint ----------

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (cmd === "init-db") {
    await bootstrap();
    console.log(`Database initialized (${repo.backend.toUpperCase()} backend).`);
    process.exit(0);
  }

  if (cmd === "adduser" || cmd === "passwd" || cmd === "deluser") {
    await bootstrap();
    const username = String(args[1] || "").trim().toLowerCase();
    if (!/^[a-z0-9._-]{2,40}$/.test(username)) {
      console.error("Give a username of 2 to 40 letters, numbers, dots, dashes or underscores.");
      process.exit(1);
    }
    if (cmd === "deluser") {
      const ok = await repo.deleteUser(username);
      if (!ok) { console.error("No such user."); process.exit(1); }
      console.log("Removed", username);
      process.exit(0);
    }
    const password = String(args[2] || "");
    if (password.length < 12) {
      console.error(`Usage: node server.js ${cmd} <username> <password-at-least-12-chars> [Full Name]`);
      process.exit(1);
    }
    if (cmd === "passwd" && !(await repo.getUser(username))) {
      console.error("No such user. Use adduser first.");
      process.exit(1);
    }
    const fullName = cmd === "adduser" ? args.slice(3).join(" ").trim() || username : null;
    const { salt, hash } = hashPassword(password);
    await repo.upsertUser(username, fullName, salt, hash);
    console.log("Saved", username);
    process.exit(0);
  }

  await bootstrap();
  const port = Number((cmd && /^\d+$/.test(cmd) ? cmd : null) || process.env.PORT || process.env.CUD_PORT || 5517);
  const host = process.env.HOST || process.env.CUD_BIND || "0.0.0.0";
  const srv = createServer();
  srv.listen(port, host, () => {
    console.log(`CUD Node.js server listening on http://${host === "0.0.0.0" ? "localhost" : host}:${port} [${repo.backend.toUpperCase()} database]`);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Startup failed:", err);
    process.exit(1);
  });
}

module.exports = { createServer, bootstrap, repo };
