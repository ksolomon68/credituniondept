/**
 * MySQL 8.0+ persistence layer (with automatic local JSON/file fallback in dev).
 *
 * On Hostinger (or any live Node.js host), configure MySQL environment variables:
 *   CUD_DB_HOST (or DB_HOST / MYSQL_HOST)
 *   CUD_DB_PORT (or DB_PORT / MYSQL_PORT, default 3306)
 *   CUD_DB_NAME (or DB_NAME / MYSQL_DATABASE)
 *   CUD_DB_USER (or DB_USER / MYSQL_USER)
 *   CUD_DB_PASSWORD (or DB_PASSWORD / MYSQL_PASSWORD)
 *   (or DATABASE_URL=mysql://user:pass@host:3306/dbname)
 *
 * When MySQL host/credentials are not set in local development, data persists
 * seamlessly in `data/` (`content.json`, `users.json`, `complaints.json`, etc.)
 * using the exact same repository methods.
 */

"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const HISTORY_DIR = path.join(DATA_DIR, "history");
const SCHEMA_SQL_FILE = path.join(ROOT, "sql", "schema.sql");

const CONTENT_FILE = path.join(DATA_DIR, "content.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const TRANSLATIONS_FILE = path.join(DATA_DIR, "translations.json");
const AUDIT_FILE = path.join(DATA_DIR, "audit.log");
const COMPLAINTS_FILE = path.join(DATA_DIR, "complaints.json");
const SUBSCRIPTIONS_FILE = path.join(DATA_DIR, "subscriptions.json");
const RULE_COMMENTS_FILE = path.join(DATA_DIR, "rule-comments.json");

function loadDotenv() {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const idx = line.indexOf("=");
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, "");
    if (k && process.env[k] === undefined) process.env[k] = v;
  }
}
loadDotenv();

function sha256(str) {
  return crypto.createHash("sha256").update(String(str), "utf8").digest("hex");
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (_) {
    return fallback;
  }
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

function dstr(val) {
  if (!val) return "";
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function dtstr(val) {
  if (!val) return "";
  if (val instanceof Date) return val.toISOString().slice(0, 19);
  return String(val).replace(" ", "T").slice(0, 19);
}

function addDays(isoDate, days) {
  const d = new Date(isoDate.slice(0, 10) + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function stripNulls(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = v;
  }
  return out;
}

const STATUS_TO_STAGE = {
  "New": 0,
  "Under review": 1,
  "Awaiting CU response": 2,
  "CU responded": 3,
  "Closed": 4,
};

const DEFAULT_CASES = [
  ["CUD-2026-0512", "Lone Star Community Credit Union", "Fees or charges", "Maria G.", "2026-12-15", "New", "High", "Unassigned", "Charged three overdraft fees for one transaction after opting out of overdraft coverage."],
  ["CUD-2026-0509", "Alamo City Public Employees Credit Union", "Account access or closure", "Terrence B.", "2026-12-11", "New", "Medium", "J. Williams", "Account frozen for 12 days with no written notice. Direct deposit returned."],
  ["CUD-2026-0503", "Gulf Coast Teachers Credit Union", "Loans and credit", "Ana R.", "2026-12-01", "Under review", "High", "J. Williams", "Vehicle repossessed while member says she was current on payments after a deferral."],
  ["CUD-2026-0498", "North Texas Municipal Credit Union", "Privacy and records", "Kevin L.", "2026-11-18", "Awaiting CU response", "Medium", "M. Ortiz", "Requested account records twice in writing. No response after 30 days."],
  ["CUD-2026-0494", "Permian Basin Energy Credit Union", "Deposits and transfers", "Sandra P.", "2026-11-12", "Awaiting CU response", "Low", "R. Chen", "Mobile check deposit held for 9 business days."],
  ["CUD-2026-0487", "Lone Star Community Credit Union", "Account access or closure", "James W.", "2026-11-24", "Under review", "Medium", "M. Ortiz", "Account closed after a dispute with a branch employee. Member wants funds released."],
  ["CUD-2026-0482", "Rio Grande Valley Credit Union", "Fraud or scams", "Lucia M.", "2026-11-04", "CU responded", "High", "J. Williams", "Member lost $2,400 after a text impersonating the credit union. Claim denied."],
  ["CUD-2026-0451", "Gulf Coast Teachers Credit Union", "Fees or charges", "Carlos V.", "2026-10-02", "Closed", "Medium", "R. Chen", "Annual fee charged on a closed credit card."],
];

function buildDefaultCaseObjects() {
  return DEFAULT_CASES.map(([id, cu, topic, member, filed, status, prio, asg, desc]) => {
    const stage = STATUS_TO_STAGE[status] || 0;
    const due = addDays(filed, status === "New" ? 5 : 50);
    const log = [{ t: "note", w: "System", d: filed, m: "Complaint received through online form." }];
    if (status !== "New") log.push({ t: "ev", w: asg, d: addDays(filed, 1), m: "Acknowledged within 5 business days and assigned." });
    if (["Awaiting CU response", "CU responded", "Closed"].includes(status)) {
      log.push({ t: "ev", w: asg, d: addDays(filed, 3), m: "Sent written inquiry to credit union requesting records and response." });
    }
    if (["CU responded", "Closed"].includes(status)) {
      log.push({ t: "ev", w: "Credit union", d: addDays(filed, 18), m: "Response and supporting documentation received." });
    }
    if (status === "Closed") {
      log.push({ t: "ev", w: asg, d: addDays(filed, 28), m: "Final written outcome emailed to complainant." });
    }
    return {
      id, cu, topic, member, email: "member@example.com", phone: "", address: "",
      filed, status, stage, prio, asg, desc, want: "", amount: "", due, log,
    };
  });
}

function getDbConfig() {
  const rawBackend = (process.env.CUD_DB_BACKEND || "auto").trim().toLowerCase();
  const dbUrl = (process.env.DATABASE_URL || "").trim();
  let host = process.env.CUD_DB_HOST || process.env.MYSQL_HOST || process.env.DB_HOST || "";
  let port = Number(process.env.CUD_DB_PORT || process.env.MYSQL_PORT || process.env.DB_PORT || 3306);
  let user = process.env.CUD_DB_USER || process.env.MYSQL_USER || process.env.DB_USER || "";
  let password = process.env.CUD_DB_PASSWORD || process.env.MYSQL_PASSWORD || process.env.DB_PASSWORD || "";
  let database = process.env.CUD_DB_NAME || process.env.MYSQL_DATABASE || process.env.DB_NAME || "cud_website";
  const sslCa = (process.env.CUD_DB_SSL_CA || "").trim();

  if (dbUrl.startsWith("mysql://")) {
    const u = new URL(dbUrl);
    host = u.hostname || host || "127.0.0.1";
    port = Number(u.port || port || 3306);
    user = decodeURIComponent(u.username || "") || user;
    password = decodeURIComponent(u.password || "") || password;
    if (u.pathname && u.pathname !== "/") database = u.pathname.replace(/^\//, "");
  }

  const backend = rawBackend === "auto" ? (host && user ? "mysql" : "local") : rawBackend;
  return { backend, host: host || "127.0.0.1", port, user, password, database, sslCa };
}

const SINGLETON_SECTIONS = ["notice", "home", "complaint", "public_info", "contact"];
const ALL_SECTIONS = ["notice", "home", "complaint", "public_info", "contact", "news", "meetings", "events", "rules", "docs", "faq", "cus"];

class DatabaseRepository {
  constructor() {
    this.cfg = getDbConfig();
    this.backend = this.cfg.backend; // 'mysql' or 'local'
    this.pool = null;
    this.localSessions = new Map();
    this.localLoginFails = new Map();
  }

  async init(seedContent, seedUsers, seedTranslations) {
    if (this.backend === "mysql") {
      const mysql = require("mysql2/promise");
      const poolOpts = {
        host: this.cfg.host,
        port: this.cfg.port,
        user: this.cfg.user,
        password: this.cfg.password,
        database: this.cfg.database,
        charset: "utf8mb4",
        waitForConnections: true,
        connectionLimit: 10,
        dateStrings: true,
      };
      if (this.cfg.sslCa && fs.existsSync(this.cfg.sslCa)) {
        poolOpts.ssl = { ca: fs.readFileSync(this.cfg.sslCa, "utf8") };
      }
      this.pool = mysql.createPool(poolOpts);
      await this._initMysqlSchemaAndSeed(seedContent, seedUsers, seedTranslations);
    } else {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      if (!fs.existsSync(CONTENT_FILE) && seedContent) writeJson(CONTENT_FILE, seedContent);
      if (!fs.existsSync(USERS_FILE) && seedUsers && Object.keys(seedUsers).length) writeJson(USERS_FILE, seedUsers);
      if (!fs.existsSync(TRANSLATIONS_FILE) && seedTranslations) writeJson(TRANSLATIONS_FILE, seedTranslations);
      if (!fs.existsSync(COMPLAINTS_FILE)) writeJson(COMPLAINTS_FILE, buildDefaultCaseObjects());
    }
  }

  async _initMysqlSchemaAndSeed(seedContent, seedUsers, seedTranslations) {
    const schemaSql = fs.readFileSync(SCHEMA_SQL_FILE, "utf8");
    const statements = schemaSql
      .split(/;\s*(?:\r?\n|$)/)
      .map((s) => s.trim())
      .filter((s) => s && !s.split(/\r?\n/).every((l) => l.trim().startsWith("--")));

    const conn = await this.pool.getConnection();
    try {
      for (const stmt of statements) {
        await conn.query(stmt);
      }

      const [[userCnt]] = await conn.query("SELECT COUNT(*) AS n FROM staff_users");
      if (Number(userCnt.n) === 0 && seedUsers) {
        for (const [uname, u] of Object.entries(seedUsers)) {
          await conn.execute(
            "INSERT INTO staff_users (username, full_name, password_salt, password_hash) VALUES (?, ?, ?, ?)",
            [uname, u.name || uname, u.salt, u.hash]
          );
        }
      }

      const [[trCnt]] = await conn.query("SELECT COUNT(*) AS n FROM translation_memory");
      if (Number(trCnt.n) === 0 && seedTranslations) {
        for (const [enTxt, esTxt] of Object.entries(seedTranslations)) {
          if (enTxt && esTxt) {
            await conn.execute(
              "INSERT INTO translation_memory (source_hash, en_text, es_text) VALUES (?, ?, ?)",
              [sha256(enTxt), enTxt, esTxt]
            );
          }
        }
      }

      const [metaRows] = await conn.execute("SELECT section_key FROM site_sections WHERE section_key = '_meta'");
      if (metaRows.length === 0 && seedContent) {
        await conn.beginTransaction();
        try {
          await this._writeAllMysqlTx(conn, seedContent, "system");
          await conn.commit();
        } catch (err) {
          await conn.rollback();
          throw err;
        }
      }

      const [[compCnt]] = await conn.query("SELECT COUNT(*) AS n FROM complaints");
      if (Number(compCnt.n) === 0) {
        const defaults = buildDefaultCaseObjects();
        for (const c of defaults) {
          await conn.execute(
            `INSERT INTO complaints (
              tracking_number, credit_union_name, contacted_cu, topic, description,
              complainant_name, complainant_email, preferred_language,
              status, stage, priority, assigned_to, filed_date, due_date
            ) VALUES (?, ?, 'Yes', ?, ?, ?, ?, 'English', ?, ?, ?, ?, ?, ?)`,
            [c.id, c.cu, c.topic, c.desc, c.member, c.email, c.status, c.stage, c.prio, c.asg, c.filed, c.due]
          );
          for (const ev of c.log) {
            await conn.execute(
              "INSERT INTO complaint_events (tracking_number, event_type, actor, event_date, message) VALUES (?, ?, ?, ?, ?)",
              [c.id, ev.t, ev.w, ev.d, ev.m]
            );
          }
        }
      }
    } finally {
      conn.release();
    }
  }

  // ---------- MySQL relational section writers & readers ----------

  async _upsertSingletonTx(conn, key, data, versionNum = 1, user = "system") {
    const payload = JSON.stringify(data);
    await conn.execute(
      `INSERT INTO site_sections (section_key, data_json, version_num, updated_by)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE data_json = VALUES(data_json), version_num = VALUES(version_num), updated_by = VALUES(updated_by)`,
      [key, payload, versionNum, user]
    );
  }

  async _writeSectionMysqlTx(conn, section, value, user = "system") {
    if (SINGLETON_SECTIONS.includes(section)) {
      await this._upsertSingletonTx(conn, section, value, 1, user);
      if (section === "complaint" && value && Array.isArray(value.faqs)) {
        await conn.execute("DELETE FROM faqs WHERE scope = 'complaint'");
        for (let i = 0; i < value.faqs.length; i++) {
          const f = value.faqs[i];
          await conn.execute(
            "INSERT INTO faqs (id, scope, question, question_es, answer, answer_es, sort_order) VALUES (?, 'complaint', ?, ?, ?, ?, ?)",
            [f.id || `cf${i}`, f.q || "", f.q_es || null, f.a || "", f.a_es || null, i]
          );
        }
      }
    } else if (section === "news") {
      await conn.execute("DELETE FROM news_posts");
      for (let i = 0; i < (value || []).length; i++) {
        const n = value[i];
        await conn.execute(
          `INSERT INTO news_posts (id, category, category_es, headline, headline_es, summary, summary_es, published_date, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [n.id || `n${i}`, n.c || "Press release", n.c_es || null, n.t || "", n.t_es || null, n.p || "", n.p_es || null, n.d || "2026-12-01", i]
        );
      }
    } else if (section === "meetings") {
      await conn.execute("DELETE FROM commission_meetings");
      for (let i = 0; i < (value || []).length; i++) {
        const m = value[i];
        await conn.execute(
          `INSERT INTO commission_meetings (
            id, title, title_es, meeting_date, start_time, time_note, time_note_es,
            committee, meeting_type, location, location_es,
            packet_url, minutes_url, youtube_url, archive_status, sort_order
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            m.id || `m${i}`, m.title || "", m.title_es || null, m.d || "2026-12-04",
            m.time || "09:00", m.timeNote || "", m.timeNote_es || null,
            m.committee || "Commission", m.type || "Open",
            m.where || "914 E. Anderson Lane, Austin, TX 78752", m.where_es || null,
            m.packetUrl || "", m.minutesUrl || "", m.youtubeUrl || "",
            m.status || "Auto", i,
          ]
        );
      }
    } else if (section === "events") {
      await conn.execute("DELETE FROM calendar_events");
      for (let i = 0; i < (value || []).length; i++) {
        const e = value[i];
        await conn.execute(
          `INSERT INTO calendar_events (id, title, title_es, event_date, start_time, category, location, location_es, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [e.id || `e${i}`, e.t || "", e.t_es || null, e.d || "2026-12-01", e.time || "", e.k || "Outreach", e.where || "", e.where_es || null, i]
        );
      }
    } else if (section === "rules") {
      await conn.execute("DELETE FROM proposed_rules");
      for (let i = 0; i < (value || []).length; i++) {
        const r = value[i];
        await conn.execute(
          `INSERT INTO proposed_rules (id, citation, title, title_es, summary, summary_es, open_date, close_date, comments_count, proposal_url, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [r.id || `r${i}`, r.cite || "", r.title || "", r.title_es || null, r.sum || "", r.sum_es || null, r.open || "2026-12-01", r.close || "2027-01-31", Number(r.comments || 0), r.url || "", i]
        );
      }
    } else if (section === "docs") {
      await conn.execute("DELETE FROM documents");
      for (let i = 0; i < (value || []).length; i++) {
        const d = value[i];
        await conn.execute(
          `INSERT INTO documents (id, title, title_es, category, audience, file_format, size_label, updated_date, file_url, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [d.id || `d${i}`, d.t || "", d.t_es || null, d.c || "Reports", d.a || "Public", d.ty || "PDF", d.sz || "", d.d || "2026-10-01", d.url || "", i]
        );
      }
    } else if (section === "faq") {
      await conn.execute("DELETE FROM faqs WHERE scope = 'general'");
      for (let i = 0; i < (value || []).length; i++) {
        const q = value[i];
        await conn.execute(
          "INSERT INTO faqs (id, scope, question, question_es, answer, answer_es, sort_order) VALUES (?, 'general', ?, ?, ?, ?, ?)",
          [q.id || `q${i}`, q.q || "", q.q_es || null, q.a || "", q.a_es || null, i]
        );
      }
    } else if (section === "cus") {
      await conn.execute("DELETE FROM credit_unions");
      for (let i = 0; i < (value || []).length; i++) {
        const cu = value[i];
        await conn.execute(
          "INSERT INTO credit_unions (id, name, city, charter_type, assets_millions, members_count, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [cu.id || `c${i}`, cu.name || "", cu.city || "", cu.type || "State", Number(cu.assets || 0), Number(cu.members || 0), i]
        );
      }
    }
  }

  async _writeAllMysqlTx(conn, content, user = "system") {
    const ver = Number(content._version || 1);
    await this._upsertSingletonTx(conn, "_meta", { version: ver }, ver, user);
    for (const sec of ALL_SECTIONS) {
      if (content[sec] !== undefined) {
        await this._writeSectionMysqlTx(conn, sec, content[sec], user);
      }
    }
  }

  async _readAllMysql(conn) {
    const out = { _version: 1 };
    const [secRows] = await conn.query("SELECT section_key, data_json, version_num FROM site_sections");
    for (const r of secRows) {
      const parsed = JSON.parse(r.data_json);
      if (r.section_key === "_meta") out._version = Number(parsed.version || r.version_num || 1);
      else out[r.section_key] = parsed;
    }

    const [news] = await conn.query("SELECT * FROM news_posts ORDER BY sort_order ASC");
    out.news = news.map((r) => stripNulls({
      id: r.id, c: r.category, c_es: r.category_es, t: r.headline, t_es: r.headline_es,
      p: r.summary, p_es: r.summary_es, d: dstr(r.published_date),
    }));

    const [meetings] = await conn.query("SELECT * FROM commission_meetings ORDER BY meeting_date DESC, sort_order ASC");
    out.meetings = meetings.map((r) => stripNulls({
      id: r.id, title: r.title, title_es: r.title_es, d: dstr(r.meeting_date),
      time: r.start_time, timeNote: r.time_note, timeNote_es: r.time_note_es,
      committee: r.committee, type: r.meeting_type, where: r.location, where_es: r.location_es,
      packetUrl: r.packet_url, minutesUrl: r.minutes_url, youtubeUrl: r.youtube_url, status: r.archive_status,
    }));

    const [events] = await conn.query("SELECT * FROM calendar_events ORDER BY sort_order ASC");
    out.events = events.map((r) => stripNulls({
      id: r.id, t: r.title, t_es: r.title_es, d: dstr(r.event_date),
      time: r.start_time, k: r.category, where: r.location, where_es: r.location_es,
    }));

    const [rules] = await conn.query("SELECT * FROM proposed_rules ORDER BY sort_order ASC");
    out.rules = rules.map((r) => stripNulls({
      id: r.id, cite: r.citation, title: r.title, title_es: r.title_es,
      sum: r.summary, sum_es: r.summary_es, open: dstr(r.open_date), close: dstr(r.close_date),
      comments: Number(r.comments_count || 0), url: r.proposal_url,
    }));

    const [docs] = await conn.query("SELECT * FROM documents ORDER BY sort_order ASC");
    out.docs = docs.map((r) => stripNulls({
      id: r.id, t: r.title, t_es: r.title_es, c: r.category, a: r.audience,
      ty: r.file_format, sz: r.size_label, d: dstr(r.updated_date), url: r.file_url,
    }));

    const [gFaqs] = await conn.query("SELECT * FROM faqs WHERE scope = 'general' ORDER BY sort_order ASC");
    out.faq = gFaqs.map((r) => stripNulls({
      id: r.id, q: r.question, q_es: r.question_es, a: r.answer, a_es: r.answer_es,
    }));

    const [cFaqs] = await conn.query("SELECT * FROM faqs WHERE scope = 'complaint' ORDER BY sort_order ASC");
    if (out.complaint && typeof out.complaint === "object" && cFaqs.length) {
      out.complaint.faqs = cFaqs.map((r) => stripNulls({
        id: r.id, q: r.question, q_es: r.question_es, a: r.answer, a_es: r.answer_es,
      }));
    }

    const [cus] = await conn.query("SELECT * FROM credit_unions ORDER BY sort_order ASC");
    out.cus = cus.map((r) => ({
      id: r.id, name: r.name, city: r.city, type: r.charter_type,
      assets: Number(r.assets_millions), members: Number(r.members_count),
    }));

    return out;
  }

  async _snapshotMysqlTx(conn, content, user, note, keep = 100) {
    const now = new Date();
    const id = now.toISOString().replace(/[-:TZ.]/g, "").slice(0, 17) + "-" + Math.floor(Math.random() * 900 + 100);
    const savedAt = now.toISOString().slice(0, 19).replace("T", " ");
    await conn.execute(
      "INSERT INTO content_revisions (id, saved_at, username, note, content_json) VALUES (?, ?, ?, ?, ?)",
      [id, savedAt, user, note, JSON.stringify(content)]
    );
    const [rows] = await conn.query("SELECT id FROM content_revisions ORDER BY id DESC");
    for (const old of rows.slice(keep)) {
      await conn.execute("DELETE FROM content_revisions WHERE id = ?", [old.id]);
    }
  }

  // ---------- Unified Content API ----------

  async getContent() {
    if (this.backend === "mysql") {
      const conn = await this.pool.getConnection();
      try {
        return await this._readAllMysql(conn);
      } finally {
        conn.release();
      }
    }
    return readJson(CONTENT_FILE, { _version: 1 });
  }

  async saveSection(section, value, expectedVersion, user, keepHistory = 100) {
    if (this.backend === "mysql") {
      const conn = await this.pool.getConnection();
      try {
        await conn.beginTransaction();
        const current = await this._readAllMysql(conn);
        const curVer = Number(current._version || 0);
        if (Number(expectedVersion) !== curVer) {
          await conn.rollback();
          return null;
        }
        await this._snapshotMysqlTx(conn, current, user, "Before saving " + section, keepHistory);
        await this._writeSectionMysqlTx(conn, section, value, user);
        const newVer = curVer + 1;
        await this._upsertSingletonTx(conn, "_meta", { version: newVer }, newVer, user);
        await conn.commit();
        return newVer;
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    }

    const content = readJson(CONTENT_FILE, {});
    const curVer = Number(content._version || 0);
    if (Number(expectedVersion) !== curVer) return null;
    this._snapshotLocal(content, user, "Before saving " + section, keepHistory);
    content[section] = value;
    content._version = curVer + 1;
    writeJson(CONTENT_FILE, content);
    return content._version;
  }

  async saveBulkSections(sectionsDict, expectedVersion, user, note, keepHistory = 100) {
    if (this.backend === "mysql") {
      const conn = await this.pool.getConnection();
      try {
        await conn.beginTransaction();
        const current = await this._readAllMysql(conn);
        const curVer = Number(current._version || 0);
        if (Number(expectedVersion) !== curVer) {
          await conn.rollback();
          return null;
        }
        await this._snapshotMysqlTx(conn, current, user, note, keepHistory);
        for (const [sec, val] of Object.entries(sectionsDict)) {
          await this._writeSectionMysqlTx(conn, sec, val, user);
        }
        const newVer = curVer + 1;
        await this._upsertSingletonTx(conn, "_meta", { version: newVer }, newVer, user);
        await conn.commit();
        return newVer;
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    }

    const content = readJson(CONTENT_FILE, {});
    const curVer = Number(content._version || 0);
    if (Number(expectedVersion) !== curVer) return null;
    this._snapshotLocal(content, user, note, keepHistory);
    Object.assign(content, sectionsDict);
    content._version = curVer + 1;
    writeJson(CONTENT_FILE, content);
    return content._version;
  }

  _snapshotLocal(content, user, note, keep = 100) {
    fs.mkdirSync(HISTORY_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 17);
    writeJson(path.join(HISTORY_DIR, stamp + ".json"), {
      saved: new Date().toISOString().slice(0, 19),
      user,
      note,
      content,
    });
    const files = fs.readdirSync(HISTORY_DIR).filter((f) => f.endsWith(".json")).sort();
    for (const old of files.slice(0, Math.max(0, files.length - keep))) {
      try { fs.unlinkSync(path.join(HISTORY_DIR, old)); } catch (_) {}
    }
  }

  async listRevisions() {
    if (this.backend === "mysql") {
      const [rows] = await this.pool.query("SELECT id, saved_at, username, note FROM content_revisions ORDER BY id DESC");
      return rows.map((r) => ({ id: r.id, saved: dtstr(r.saved_at), user: r.username, note: r.note }));
    }
    if (!fs.existsSync(HISTORY_DIR)) return [];
    return fs.readdirSync(HISTORY_DIR)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .reverse()
      .map((name) => {
        const h = readJson(path.join(HISTORY_DIR, name), {});
        return { id: name.slice(0, -5), saved: h.saved, user: h.user, note: h.note };
      });
  }

  async restoreRevision(revId, user, keepHistory = 100) {
    if (this.backend === "mysql") {
      const conn = await this.pool.getConnection();
      try {
        await conn.beginTransaction();
        const [rows] = await conn.execute("SELECT saved_at, content_json FROM content_revisions WHERE id = ?", [revId]);
        if (!rows.length) {
          await conn.rollback();
          return null;
        }
        const old = rows[0];
        const current = await this._readAllMysql(conn);
        await this._snapshotMysqlTx(conn, current, user, "Before restoring " + (dtstr(old.saved_at) || revId), keepHistory);
        const restored = JSON.parse(old.content_json);
        restored._version = Number(current._version || 0) + 1;
        await this._writeAllMysqlTx(conn, restored, user);
        await conn.commit();
        return { version: restored._version, saved: dtstr(old.saved_at) };
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    }

    const old = readJson(path.join(HISTORY_DIR, revId + ".json"), null);
    if (!old) return null;
    const current = readJson(CONTENT_FILE, {});
    this._snapshotLocal(current, user, "Before restoring " + (old.saved || revId), keepHistory);
    const restored = old.content;
    restored._version = Number(current._version || 0) + 1;
    writeJson(CONTENT_FILE, restored);
    return { version: restored._version, saved: old.saved };
  }

  // ---------- Staff Users, Sessions & Rate Limiting ----------

  async getUser(username) {
    if (this.backend === "mysql") {
      const [rows] = await this.pool.execute(
        "SELECT username, full_name, password_salt, password_hash, role, is_active FROM staff_users WHERE username = ?",
        [username]
      );
      if (!rows.length || !rows[0].is_active) return null;
      const r = rows[0];
      return { username: r.username, name: r.full_name, salt: r.password_salt, hash: r.password_hash, role: r.role };
    }
    const users = readJson(USERS_FILE, {});
    return users[username] ? { username, ...users[username] } : null;
  }

  async countUsers() {
    if (this.backend === "mysql") {
      const [[r]] = await this.pool.query("SELECT COUNT(*) AS n FROM staff_users");
      return Number(r.n || 0);
    }
    return Object.keys(readJson(USERS_FILE, {})).length;
  }

  async upsertUser(username, fullName, salt, hash, role = "admin") {
    if (this.backend === "mysql") {
      const existing = await this.getUser(username);
      await this.pool.execute(
        `INSERT INTO staff_users (username, full_name, password_salt, password_hash, role, is_active)
         VALUES (?, ?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE full_name = VALUES(full_name), password_salt = VALUES(password_salt), password_hash = VALUES(password_hash), is_active = 1`,
        [username, fullName || (existing && existing.name) || username, salt, hash, role]
      );
      return;
    }
    const users = readJson(USERS_FILE, {});
    users[username] = { name: fullName || (users[username] && users[username].name) || username, salt, hash };
    writeJson(USERS_FILE, users);
  }

  async deleteUser(username) {
    if (this.backend === "mysql") {
      const [res] = await this.pool.execute("DELETE FROM staff_users WHERE username = ?", [username]);
      return res.affectedRows > 0;
    }
    const users = readJson(USERS_FILE, {});
    if (!users[username]) return false;
    delete users[username];
    writeJson(USERS_FILE, users);
    return true;
  }

  async checkRateLimit(ip) {
    const now = Math.floor(Date.now() / 1000);
    if (this.backend === "mysql") {
      const [rows] = await this.pool.execute("SELECT fail_count, first_failed_at FROM login_attempts WHERE ip_address = ?", [ip]);
      if (!rows.length) return true;
      if (now - Number(rows[0].first_failed_at) > 900) {
        await this.pool.execute("DELETE FROM login_attempts WHERE ip_address = ?", [ip]);
        return true;
      }
      return Number(rows[0].fail_count) < 8;
    }
    const rec = this.localLoginFails.get(ip);
    if (!rec) return true;
    if (now - rec.first > 900) {
      this.localLoginFails.delete(ip);
      return true;
    }
    return rec.count < 8;
  }

  async recordLoginFailure(ip) {
    const now = Math.floor(Date.now() / 1000);
    if (this.backend === "mysql") {
      const [rows] = await this.pool.execute("SELECT fail_count, first_failed_at FROM login_attempts WHERE ip_address = ?", [ip]);
      if (!rows.length || now - Number(rows[0].first_failed_at) > 900) {
        await this.pool.execute(
          "REPLACE INTO login_attempts (ip_address, fail_count, first_failed_at) VALUES (?, 1, ?)",
          [ip, now]
        );
      } else {
        await this.pool.execute("UPDATE login_attempts SET fail_count = fail_count + 1 WHERE ip_address = ?", [ip]);
      }
      return;
    }
    const rec = this.localLoginFails.get(ip);
    if (!rec || now - rec.first > 900) this.localLoginFails.set(ip, { count: 1, first: now });
    else rec.count += 1;
  }

  async clearLoginFailures(ip) {
    if (this.backend === "mysql") {
      await this.pool.execute("DELETE FROM login_attempts WHERE ip_address = ?", [ip]);
      return;
    }
    this.localLoginFails.delete(ip);
  }

  async createSession(token, username, idleSec, absSec, ip = "") {
    const now = Math.floor(Date.now() / 1000);
    const th = sha256(token);
    if (this.backend === "mysql") {
      await this.pool.execute("DELETE FROM staff_sessions WHERE abs_expires_at < ? OR idle_expires_at < ?", [now, now]);
      await this.pool.execute(
        "INSERT INTO staff_sessions (token_hash, username, idle_expires_at, abs_expires_at, ip_address) VALUES (?, ?, ?, ?, ?)",
        [th, username, now + idleSec, now + absSec, String(ip).slice(0, 64)]
      );
      return;
    }
    this.localSessions.set(th, { user: username, exp: now + idleSec, end: now + absSec });
  }

  async validateAndTouchSession(token, idleSec) {
    if (!token) return null;
    const now = Math.floor(Date.now() / 1000);
    const th = sha256(token);
    if (this.backend === "mysql") {
      const [rows] = await this.pool.execute("SELECT username, idle_expires_at, abs_expires_at FROM staff_sessions WHERE token_hash = ?", [th]);
      if (!rows.length || Number(rows[0].idle_expires_at) < now || Number(rows[0].abs_expires_at) < now) {
        await this.pool.execute("DELETE FROM staff_sessions WHERE token_hash = ?", [th]);
        return null;
      }
      const nextIdle = Math.min(now + idleSec, Number(rows[0].abs_expires_at));
      await this.pool.execute("UPDATE staff_sessions SET idle_expires_at = ? WHERE token_hash = ?", [nextIdle, th]);
      return rows[0].username;
    }
    const s = this.localSessions.get(th);
    if (!s || s.exp < now || s.end < now) {
      this.localSessions.delete(th);
      return null;
    }
    s.exp = Math.min(now + idleSec, s.end);
    return s.user;
  }

  async destroySession(token) {
    if (!token) return;
    const th = sha256(token);
    if (this.backend === "mysql") {
      await this.pool.execute("DELETE FROM staff_sessions WHERE token_hash = ?", [th]);
      return;
    }
    this.localSessions.delete(th);
  }

  // ---------- Audit Log & Translation Memory ----------

  async logAudit(username, action, item) {
    const nowIso = new Date().toISOString().slice(0, 19);
    if (this.backend === "mysql") {
      await this.pool.execute(
        "INSERT INTO audit_log (occurred_at, username, action, item) VALUES (?, ?, ?, ?)",
        [nowIso.replace("T", " "), String(username).slice(0, 64), String(action).slice(0, 160), String(item).slice(0, 255)]
      );
      return;
    }
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(AUDIT_FILE, JSON.stringify({ at: nowIso, user: username, action, item }) + "\n", "utf8");
  }

  async listAudit(limit = 200) {
    if (this.backend === "mysql") {
      const [rows] = await this.pool.query(
        `SELECT occurred_at, username, action, item FROM audit_log ORDER BY id DESC LIMIT ${Number(limit) || 200}`
      );
      return rows.map((r) => ({ at: dtstr(r.occurred_at), user: r.username, action: r.action, item: r.item }));
    }
    if (!fs.existsSync(AUDIT_FILE)) return [];
    const lines = fs.readFileSync(AUDIT_FILE, "utf8").trim().split(/\r?\n/).filter(Boolean).slice(-limit).reverse();
    return lines.map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
  }

  async getTranslationMemory() {
    if (this.backend === "mysql") {
      const [rows] = await this.pool.query("SELECT en_text, es_text FROM translation_memory");
      const out = {};
      for (const r of rows) out[r.en_text] = r.es_text;
      return out;
    }
    return readJson(TRANSLATIONS_FILE, {});
  }

  async saveTranslations(mapping) {
    if (!mapping || !Object.keys(mapping).length) return;
    if (this.backend === "mysql") {
      for (const [enTxt, esTxt] of Object.entries(mapping)) {
        await this.pool.execute(
          `INSERT INTO translation_memory (source_hash, en_text, es_text) VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE es_text = VALUES(es_text)`,
          [sha256(enTxt), enTxt, esTxt]
        );
      }
      return;
    }
    const cur = readJson(TRANSLATIONS_FILE, {});
    Object.assign(cur, mapping);
    writeJson(TRANSLATIONS_FILE, cur);
  }

  // ---------- Consumer Complaints, Rule Comments & Subscriptions ----------

  async createComplaint(payload, source = "online form", actor = "System") {
    const now = new Date();
    const year = now.getFullYear();
    const filed = now.toISOString().slice(0, 10);
    const due = addDays(filed, 5);
    const status = payload.status || "New";
    const stage = STATUS_TO_STAGE[status] || 0;
    const prio = payload.prio || "Medium";
    const asg = payload.asg || "Unassigned";
    const incDate = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date || "").trim()) ? String(payload.date).trim() : null;

    if (this.backend === "mysql") {
      const prefix = `CUD-${year}-`;
      const [rows] = await this.pool.execute("SELECT tracking_number FROM complaints WHERE tracking_number LIKE ?", [prefix + "%"]);
      let maxNum = 512;
      for (const r of rows) {
        const tail = Number(String(r.tracking_number).split("-").pop());
        if (!Number.isNaN(tail)) maxNum = Math.max(maxNum, tail);
      }
      const tracking = `${prefix}${String(maxNum + 1).padStart(4, "0")}`;
      await this.pool.execute(
        `INSERT INTO complaints (
          tracking_number, credit_union_name, contacted_cu, topic, description,
          incident_date, amount_involved, desired_outcome,
          complainant_name, complainant_email, complainant_phone, complainant_address,
          preferred_language, status, stage, priority, assigned_to, filed_date, due_date
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tracking,
          String(payload.cu || "").trim().slice(0, 200),
          String(payload.contacted || "Yes").trim().slice(0, 16) || "Yes",
          String(payload.topic || "General").trim().slice(0, 120),
          String(payload.desc || "").trim().slice(0, 5000),
          incDate,
          String(payload.amount || "").trim().slice(0, 64),
          String(payload.want || "").trim().slice(0, 500),
          String(payload.name || "").trim().slice(0, 160),
          String(payload.email || "").trim().slice(0, 200),
          String(payload.phone || "").trim().slice(0, 48),
          String(payload.address || "").trim().slice(0, 300),
          String(payload.lang || "English").trim().slice(0, 80) || "English",
          status, stage, prio, asg, filed, due,
        ]
      );
      await this.pool.execute(
        "INSERT INTO complaint_events (tracking_number, event_type, actor, event_date, message) VALUES (?, 'note', ?, ?, ?)",
        [tracking, actor, filed, `Complaint received through ${source}.`]
      );
      return { id: tracking, filed, stage, status };
    }

    const list = readJson(COMPLAINTS_FILE, buildDefaultCaseObjects());
    const prefix = `CUD-${year}-`;
    let maxNum = 512;
    for (const c of list) {
      if (String(c.id).startsWith(prefix)) {
        const tail = Number(String(c.id).split("-").pop());
        if (!Number.isNaN(tail)) maxNum = Math.max(maxNum, tail);
      }
    }
    const tracking = `${prefix}${String(maxNum + 1).padStart(4, "0")}`;
    list.unshift({
      id: tracking,
      cu: String(payload.cu || "").trim(),
      topic: String(payload.topic || "General").trim(),
      member: String(payload.name || "").trim(),
      email: String(payload.email || "").trim(),
      phone: String(payload.phone || "").trim(),
      address: String(payload.address || "").trim(),
      filed, status, stage, prio, asg,
      desc: String(payload.desc || "").trim(),
      want: String(payload.want || "").trim(),
      amount: String(payload.amount || "").trim(),
      due,
      log: [{ t: "note", w: actor, d: filed, m: `Complaint received through ${source}.` }],
    });
    writeJson(COMPLAINTS_FILE, list);
    return { id: tracking, filed, stage, status };
  }

  async getComplaintPublic(trackingNumber) {
    const tid = String(trackingNumber || "").trim().toUpperCase();
    if (this.backend === "mysql") {
      const [rows] = await this.pool.execute(
        "SELECT tracking_number, credit_union_name, topic, status, stage, assigned_to, filed_date FROM complaints WHERE tracking_number = ?",
        [tid]
      );
      if (!rows.length) return null;
      const r = rows[0];
      return {
        id: r.tracking_number, cu: r.credit_union_name, topic: r.topic,
        filed: dstr(r.filed_date), status: r.status, stage: Number(r.stage), analyst: r.assigned_to,
      };
    }
    const list = readJson(COMPLAINTS_FILE, buildDefaultCaseObjects());
    const found = list.find((c) => c.id === tid);
    if (!found) return null;
    return {
      id: found.id, cu: found.cu, topic: found.topic,
      filed: found.filed, status: found.status, stage: Number(found.stage || 0), analyst: found.asg,
    };
  }

  async listComplaintsAdmin() {
    if (this.backend === "mysql") {
      const [cases] = await this.pool.query("SELECT * FROM complaints ORDER BY filed_date DESC, tracking_number DESC");
      const [events] = await this.pool.query("SELECT * FROM complaint_events ORDER BY id ASC");
      const evMap = {};
      for (const ev of events) {
        if (!evMap[ev.tracking_number]) evMap[ev.tracking_number] = [];
        evMap[ev.tracking_number].push({ t: ev.event_type, w: ev.actor, d: dstr(ev.event_date), m: ev.message });
      }
      return cases.map((r) => ({
        id: r.tracking_number,
        cu: r.credit_union_name,
        topic: r.topic,
        member: r.complainant_name,
        email: r.complainant_email,
        phone: r.complainant_phone,
        address: r.complainant_address,
        filed: dstr(r.filed_date),
        status: r.status,
        stage: Number(r.stage),
        prio: r.priority,
        asg: r.assigned_to,
        desc: r.description,
        want: r.desired_outcome,
        amount: r.amount_involved,
        due: dstr(r.due_date),
        log: evMap[r.tracking_number] || [],
      }));
    }
    return readJson(COMPLAINTS_FILE, buildDefaultCaseObjects());
  }

  async updateComplaintAdmin(trackingNumber, updates, actor) {
    const today = new Date().toISOString().slice(0, 10);
    if (this.backend === "mysql") {
      const [rows] = await this.pool.execute("SELECT * FROM complaints WHERE tracking_number = ?", [trackingNumber]);
      if (!rows.length) return false;
      const cur = rows[0];
      const status = updates.status || cur.status;
      const asg = updates.asg || cur.assigned_to;
      const prio = updates.prio || cur.priority;
      let due = updates.due || dstr(cur.due_date);

      if (updates.status && updates.status !== cur.status) {
        if (status === "Under review") due = addDays(dstr(cur.filed_date), 50);
        else if (status === "Awaiting CU response") due = addDays(today, 30);
        await this.pool.execute(
          "INSERT INTO complaint_events (tracking_number, event_type, actor, event_date, message) VALUES (?, 'ev', ?, ?, ?)",
          [trackingNumber, actor, today, `Status changed to ${status}.`]
        );
      }
      if (updates.asg && updates.asg !== cur.assigned_to) {
        await this.pool.execute(
          "INSERT INTO complaint_events (tracking_number, event_type, actor, event_date, message) VALUES (?, 'ev', ?, ?, ?)",
          [trackingNumber, actor, today, `Assigned to ${asg}.`]
        );
      }
      if (updates.prio && updates.prio !== cur.priority) {
        await this.pool.execute(
          "INSERT INTO complaint_events (tracking_number, event_type, actor, event_date, message) VALUES (?, 'ev', ?, ?, ?)",
          [trackingNumber, actor, today, `Priority set to ${prio}.`]
        );
      }
      if (updates.note) {
        await this.pool.execute(
          "INSERT INTO complaint_events (tracking_number, event_type, actor, event_date, message) VALUES (?, ?, ?, ?, ?)",
          [trackingNumber, updates.noteType || "note", actor, today, String(updates.note).slice(0, 2000)]
        );
      }
      const stage = STATUS_TO_STAGE[status] !== undefined ? STATUS_TO_STAGE[status] : Number(cur.stage);
      await this.pool.execute(
        "UPDATE complaints SET status = ?, stage = ?, priority = ?, assigned_to = ?, due_date = ? WHERE tracking_number = ?",
        [status, stage, prio, asg, due, trackingNumber]
      );
      return true;
    }

    const list = readJson(COMPLAINTS_FILE, buildDefaultCaseObjects());
    const cur = list.find((c) => c.id === trackingNumber);
    if (!cur) return false;
    if (updates.status && updates.status !== cur.status) {
      cur.status = updates.status;
      cur.stage = STATUS_TO_STAGE[cur.status] || 0;
      if (cur.status === "Under review") cur.due = addDays(cur.filed, 50);
      else if (cur.status === "Awaiting CU response") cur.due = addDays(today, 30);
      cur.log.push({ t: "ev", w: actor, d: today, m: `Status changed to ${cur.status}.` });
    }
    if (updates.asg && updates.asg !== cur.asg) {
      cur.asg = updates.asg;
      cur.log.push({ t: "ev", w: actor, d: today, m: `Assigned to ${cur.asg}.` });
    }
    if (updates.prio && updates.prio !== cur.prio) {
      cur.prio = updates.prio;
      cur.log.push({ t: "ev", w: actor, d: today, m: `Priority set to ${cur.prio}.` });
    }
    if (updates.note) {
      cur.log.push({ t: updates.noteType || "note", w: actor, d: today, m: String(updates.note).slice(0, 2000) });
    }
    writeJson(COMPLAINTS_FILE, list);
    return true;
  }

  async addRuleComment(ruleId, commenterName, organization, commentText, ip = "") {
    if (this.backend === "mysql") {
      const [rows] = await this.pool.execute("SELECT id, citation, comments_count FROM proposed_rules WHERE id = ?", [ruleId]);
      if (!rows.length) return null;
      const r = rows[0];
      await this.pool.execute(
        "INSERT INTO rule_comments (rule_id, citation, commenter_name, organization, comment_text, ip_hash) VALUES (?, ?, ?, ?, ?, ?)",
        [ruleId, r.citation, commenterName.slice(0, 160), organization.slice(0, 200), commentText.slice(0, 5000), ip ? sha256(ip) : ""]
      );
      const nextCnt = Number(r.comments_count || 0) + 1;
      await this.pool.execute("UPDATE proposed_rules SET comments_count = ? WHERE id = ?", [nextCnt, ruleId]);
      return { ruleId, citation: r.citation, comments: nextCnt };
    }

    const content = readJson(CONTENT_FILE, {});
    const rule = (content.rules || []).find((r) => r.id === ruleId);
    if (!rule) return null;
    rule.comments = Number(rule.comments || 0) + 1;
    writeJson(CONTENT_FILE, content);
    const list = readJson(RULE_COMMENTS_FILE, []);
    list.push({ ruleId, citation: rule.cite, commenterName, organization, commentText, at: new Date().toISOString() });
    writeJson(RULE_COMMENTS_FILE, list);
    return { ruleId, citation: rule.cite, comments: rule.comments };
  }

  async upsertSubscription(email, topics, frequency) {
    const cleanEmail = email.trim().toLowerCase().slice(0, 200);
    const topicsJson = JSON.stringify(topics || ["rules", "bulletins"]);
    const freq = String(frequency || "As soon as posted").slice(0, 40);
    if (this.backend === "mysql") {
      await this.pool.execute(
        `INSERT INTO email_subscriptions (email, topics_json, frequency, is_active) VALUES (?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE topics_json = VALUES(topics_json), frequency = VALUES(frequency), is_active = 1`,
        [cleanEmail, topicsJson, freq]
      );
      return { email: cleanEmail };
    }
    const subs = readJson(SUBSCRIPTIONS_FILE, {});
    subs[cleanEmail] = { topics: topics || ["rules", "bulletins"], frequency: freq, updatedAt: new Date().toISOString() };
    writeJson(SUBSCRIPTIONS_FILE, subs);
    return { email: cleanEmail };
  }
}

module.exports = { DatabaseRepository, getDbConfig, readJson, writeJson };
