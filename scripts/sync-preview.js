/**
 * Builds/syncs `customer-preview/` from the root `index.html`, `CUD_Admin_Portal.html`,
 * `data/content.json`, `assets/`, and `uploads/` so Netlify deploys stay 100% in sync.
 */

"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PREVIEW = path.join(ROOT, "customer-preview");

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

fs.mkdirSync(PREVIEW, { recursive: true });
copyDir(path.join(ROOT, "assets"), path.join(PREVIEW, "assets"));
copyDir(path.join(ROOT, "uploads"), path.join(PREVIEW, "uploads"));

// 1. customer-preview/content.js
const content = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "content.json"), "utf8"));
delete content._version;
const contentJs = "window.CUD_CONTENT=" + JSON.stringify(content).replace(/<\//g, "<\\/") + ";\n";
fs.writeFileSync(path.join(PREVIEW, "content.js"), contentJs, "utf8");

// 2. customer-preview/index.html
let idx = fs.readFileSync(path.join(ROOT, "index.html"), "utf8").replace(/\r\n/g, "\n");
idx = idx.replace("<head>\n", '<head>\n<meta name="robots" content="noindex, nofollow, noarchive">\n');
const barPub =
  '<div class="customer-preview-bar" role="note" style="padding:10px 16px;background:#fff2cc;color:#17243b;' +
  'border-bottom:2px solid #876600;font:700 14px/1.5 system-ui;text-align:center">' +
  "Customer progress preview. Sample data only. " +
  '<a style="color:#003b7a;text-decoration:underline" href="CUD_Admin_Portal.html">Open admin portal demo</a>' +
  '<span style="display:block;font-weight:400">Demonstration forms only. Please do not enter personal information.</span></div>\n';
idx = idx.replace("<body>\n", "<body>\n" + barPub);
fs.writeFileSync(path.join(PREVIEW, "index.html"), idx, "utf8");

// 3. customer-preview/CUD_Admin_Portal.html
let adm = fs.readFileSync(path.join(ROOT, "CUD_Admin_Portal.html"), "utf8").replace(/\r\n/g, "\n");
adm = adm.replace("<head>\n", '<head>\n<meta name="robots" content="noindex, nofollow, noarchive">\n');
adm = adm.replace(
  "</style>",
  "\nbody{display:flex;flex-direction:column;height:100dvh}.customer-preview-bar{flex-shrink:0}" +
    ".shell{flex:1;min-height:0;height:auto}.signin .warnbox{font-size:.875rem}\n</style>"
);
const barAdm =
  '<div class="customer-preview-bar" role="note" style="padding:10px 16px;background:#fff2cc;color:#17243b;' +
  'border-bottom:2px solid #876600;font:700 14px/1.5 system-ui;text-align:center">' +
  "Customer progress preview. Sample data only. " +
  '<a style="color:#003b7a;text-decoration:underline" href="index.html">View public website</a>' +
  '<span style="display:block;font-weight:400">Demonstration forms only. Please do not enter personal information.</span></div>\n';
adm = adm.replace("<body>\n", "<body>\n" + barAdm);

const oldSignin = `    <p style="margin-bottom:24px">Sign in with your staff account.</p>
    <form id="siForm" novalidate>
      <div class="field" style="margin-bottom:14px"><label for="siUser">Username</label><input class="input" id="siUser" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" style="min-height:44px"></div>
      <div class="field" style="margin-bottom:8px"><label for="siPass">Password</label><input class="input" id="siPass" name="password" type="password" autocomplete="current-password" style="min-height:44px"></div>
      <p class="err-msg" id="siErr" role="alert" style="margin-bottom:10px"></p>
      <button class="btn btn-primary" type="submit" id="siBtn" style="width:100%;min-height:48px"><svg class="ico ico-sm" aria-hidden="true"><use href="#i-lock"/></svg>Sign in</button>
    </form>
    <p class="warnbox">This is a State of Texas information system. Use is monitored and limited to authorized personnel.</p>`;

const newSignin = `    <p style="margin-bottom:24px">Explore the staff experience with sample data. Changes stay in this browser.</p>
    <form id="siForm" novalidate><input type="hidden" id="siUser" value="customer-demo"><input type="hidden" id="siPass" value="demo"><p class="err-msg" id="siErr" role="alert"></p><button class="btn btn-primary" type="submit" id="siBtn" style="width:100%;min-height:48px">Enter portal demo</button></form>
    <p class="warnbox">Customer demonstration. No staff account is required. This preview uses sample records and does not submit complaints or publish changes to the agency website.</p>`;

if (!adm.includes(oldSignin)) throw new Error("Could not find signin block in CUD_Admin_Portal.html");
adm = adm.replace(oldSignin, newSignin);
adm = adm.replace("<script>\n(function(){", '<script src="content.js"></script>\n<script>\n(function(){');

const oldApi = `/* ---------- Server API ---------- */
function api(method,url,body,file){
  var h={'X-CUD':'1'};
  if(file){h['Content-Type']='application/octet-stream';h['X-Filename']=encodeURIComponent(file.name)}else if(body)h['Content-Type']='application/json';
  return fetch(url,{method:method,credentials:'same-origin',headers:h,body:file||(body?JSON.stringify(body):undefined)}).then(function(r){
    return r.json().catch(function(){return {}}).then(function(j){
      if(!r.ok){var e=new Error(j.error||'Something went wrong. Try again.');e.status=r.status;if(r.status===401&&url!=='/api/login'&&url!=='/api/me')signOut(true);throw e}
      return j})
  },function(){throw new Error('Cannot reach the website server. Check your connection and try again.')})
}`;

const newApi = `/* ---------- Server API ---------- */
/* Customer preview uses browser-local sample data; no staff API is deployed. */
function api(method,url,body,file){
  return Promise.resolve().then(function(){
    var me={username:'customer-demo',name:'Customer Reviewer',db:'preview'};
    if(url==='/api/login'){sessionStorage.setItem('cud-preview-signed-in','1');return me}
    if(url==='/api/logout'){sessionStorage.removeItem('cud-preview-signed-in');return {ok:true}}
    if(url==='/api/me'){if(sessionStorage.getItem('cud-preview-signed-in'))return me;throw new Error('Enter the portal demo to continue.')}
    if(!sessionStorage.getItem('cud-preview-signed-in'))throw new Error('Enter the portal demo to continue.');
    if(url==='/api/admin/complaints'&&method==='GET')return [];
    if(url.indexOf('/api/admin/complaints')===0)return {ok:true,id:'CUD-2026-0599'};
    var content=JSON.parse(localStorage.getItem('cud-preview-content')||'null')||clone(window.CUD_CONTENT);
    var history=JSON.parse(localStorage.getItem('cud-preview-history')||'[]');
    var activity=JSON.parse(localStorage.getItem('cud-preview-activity')||'[]');
    if(url==='/api/content'&&method==='GET')return content;
    if(url==='/api/history')return history.map(function(x){return {id:x.id,saved:x.saved,user:x.user,note:x.note}});
    if(url==='/api/audit')return activity;
    if(url==='/api/content'&&method==='PUT'){
      history.unshift({id:String(Date.now()),saved:new Date().toISOString(),user:me.name,note:'Before saving '+body.section,content:clone(content)});
      content[body.section]=clone(body.data);content._version=(content._version||0)+1;
      activity.unshift({at:new Date().toISOString(),user:me.name,action:'Saved preview changes',item:body.section});
    }else if(url==='/api/restore'){
      var found=history.find(function(x){return x.id===body.id});if(!found)throw new Error('Preview version not found.');
      content=clone(found.content);activity.unshift({at:new Date().toISOString(),user:me.name,action:'Restored preview version',item:'website'});
    }else if(url==='/api/upload'){throw new Error('File uploads are disabled in the customer preview. Sample documents are available to review.')
    }else if(url==='/api/translate'){return {translated:0,warning:'This preview includes the current Spanish copy. Automatic translation runs on the live site.'}
    }else {throw new Error('This action is not available in the customer preview.')}
    localStorage.setItem('cud-preview-content',JSON.stringify(content));
    localStorage.setItem('cud-preview-history',JSON.stringify(history.slice(0,12)));
    localStorage.setItem('cud-preview-activity',JSON.stringify(activity.slice(0,60)));
    return {ok:true,version:content._version};
  });
}`;

if (!adm.includes(oldApi)) throw new Error("Could not find api block in CUD_Admin_Portal.html");
adm = adm.replace(oldApi, newApi);
fs.writeFileSync(path.join(PREVIEW, "CUD_Admin_Portal.html"), adm, "utf8");

console.log("Synced customer-preview/ successfully.");
