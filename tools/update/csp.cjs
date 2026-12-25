// tools/update/csp.cjs — the app's Content-Security-Policy, built from the channel this build carries.
//
// Why it is generated rather than written by hand: the policy's connect-src has to name the host the updater
// actually fetches from, and that host is a build-time fact (tools/update/deploy-target.json for a release,
// the loopback origin for a test build). A hand-written policy either carries a bare `https:`, which allows
// every host on the internet, or names a host someone guessed.
//
// Two rules, and they are the reason this file can fail a build:
//   * a release build whose deploy target is empty cannot produce a policy, because the updater it ships
//     would have nowhere it is allowed to fetch from. The build stops instead of shipping that.
//   * the host in the configured feed URL must be one of the hosts the policy names. If it is not, the
//     policy would block the updater, and a build that cannot update itself is worse than no build.
'use strict';

const fs = require('fs');
const path = require('path');

class CspError extends Error {
  constructor(message, hint) {
    super(hint ? message + '\n   ← ' + hint : message);
    this.name = 'CspError';
  }
}

// R-074. What each directive is for, in one line, because a policy nobody can read is a policy
// nobody maintains:
//   script-src 'self'            the app is a file again (dist/app.js), and nothing inline runs
//   script-src-attr 'none'       Stage 2 of R-074 landed: the page has zero inline on*= handlers
//                                (delegated listeners, data-act-*/data-fn-*), so an injected handler
//                                attribute is refused outright.
//   style-src-elem 'self'        style blocks externalized to dist/app.css by copy-dist.js;
//                                injected <style> elements are refused. Print CSS uses CSSOM.
//   style-src-attr 'unsafe-inline' REMAINS: inline style attributes still used (named remainder).
//   media-src 'self'             the prayer-times sound is not fetched from a third-party host. A local file
//                                still plays; a remote one is refused, which is what the policy already did
//                                through default-src, now said out loud.
//   connect-src                  'self', the Tauri IPC endpoints, and the exact update host(s)
const BASE = {
  defaultSrc: "'self'",
  scriptSrc: "'self'",
  scriptSrcAttr: "'none'",
  styleSrcElem: "'self'",
  styleSrcAttr: "'unsafe-inline'",
  imgSrc: "'self' data: blob:",
  mediaSrc: "'self' blob:",
  connect: ["'self'", 'ipc:', 'http://ipc.localhost'],
  objectSrc: "'none'",
  baseUri: "'none'",
  formAction: "'none'",
  frameAncestors: "'none'",
};

function isLoopback(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

function deployTarget() {
  const p = path.join(__dirname, 'deploy-target.json');
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return { feedHosts: [], publicKey: '' };
  }
}

// opts: { feedUrl, announceUrl, release, target }
function buildCsp(opts) {
  const o = opts || {};
  const feedUrl = String(o.feedUrl || '').trim();
  const announceUrl = String(o.announceUrl || '').trim();
  const annHosts = [];
  const release = !!o.release;
  const target = o.target || deployTarget();
  const hosts = [];

  if (feedUrl) {
    let u;
    try {
      u = new URL(feedUrl);
    } catch (e) {
      throw new CspError('عنوان قناة التحديث ليس رابطًا صالحًا، فلا يمكن بناء سياسة الأمان: ' + feedUrl);
    }
    if (release) {
      const allowed = (target.feedHosts || []).map((h) => String(h).toLowerCase());
      if (!allowed.length) {
        throw new CspError(
          'بناء الإصدار موقوف: tools/update/deploy-target.json لا يحدد أي مضيف للتحديث، فسياسة الأمان لن تسمح للبرنامج بأن يحدّث نفسه',
          'يُملأ الملف بمراجعة قبل أي إصدار — مضيف واحد على الأقل ومفتاح التوقيع'
        );
      }
      const host = u.hostname.toLowerCase();
      if (!allowed.includes(host)) {
        throw new CspError(
          'بناء الإصدار موقوف: مضيف قناة التحديث «' + host + '» ليس من مضيفي النشر المسجّلين (' + allowed.join('، ') + ')، فالسياسة ستمنع التحديث',
          'إمّا صحّح العنوان أو أضف المضيف إلى deploy-target.json بمراجعة'
        );
      }
      for (const h of allowed) hosts.push('https://' + h);
    } else {
      if (!isLoopback(u.hostname)) {
        throw new CspError('بناء محلي موقوف: عنوان التحديث «' + u.hostname + '» ليس مضيفًا محليًا، فلا يمكن بناء سياسة تسمح به');
      }
      hosts.push(u.origin);
    }
  }

  // NEW-L7: announcement fetch + image + sound origins, named narrowly — the
  // exact configured announce host(s) only, never a bare https:.
  if (announceUrl) {
    let u;
    try { u = new URL(announceUrl); } catch (e) {
      throw new CspError('عنوان قناة الإعلانات ليس رابطًا صالحًا: ' + announceUrl);
    }
    if (release) {
      const allowed = (target.announceHosts || []).map((h) => String(h).toLowerCase());
      if (!allowed.length) throw new CspError('بناء الإصدار موقوف: deploy-target.json لا يحدد announceHosts، فسياسة الأمان ستحجب الإعلانات');
      if (!allowed.includes(u.hostname.toLowerCase())) {
        throw new CspError('بناء الإصدار موقوف: مضيف الإعلانات «' + u.hostname + '» ليس من announceHosts المسجّلة');
      }
      for (const h of allowed) annHosts.push('https://' + h);
    } else {
      if (!isLoopback(u.hostname)) throw new CspError('بناء محلي موقوف: عنوان الإعلانات «' + u.hostname + '» ليس مضيفًا محليًا');
      annHosts.push(u.origin);
    }
  }
  // 1.1.97: announcement images may sit on the update host (same Pages repo),
  // so img/media allow the union of feed+announce hosts — still exact hosts.
  const imgHosts = [...new Set([...hosts, ...annHosts])];
  // Assistant pack direct download (Granite GGUF on Hugging Face + its CDN
  // redirect). Exact hosts only; the pack is hash-verified in Rust before use.
  // M-04: explicit hosts only — no hf.co subdomain wildcard (any hf.co
  // subdomain would be allowed to receive connections). If Hugging Face
  // redirects the pack to another host, name that host here explicitly.
  // 1.3.4 root cause (owner: download stops alone, resume too): HF now redirects
  // resolve/ to its Xet bridge (us.aws.cdn.hf.co, region varies) — not in this list,
  // so CSP blocked the fetch after the redirect. Every redirect host is named here.
  const packHosts = ['https://huggingface.co', 'https://cdn-lfs.huggingface.co',
    'https://us.aws.cdn.hf.co', 'https://eu.aws.cdn.hf.co', 'https://ap.aws.cdn.hf.co',
    'https://cas-bridge.xethub.hf.co', 'https://cdn-lfs-us-1.hf.co', 'https://cdn-lfs-eu-1.hf.co',
    // 1.3.15 voice pack runtimes: embeddable Python (python.org) and the
    // ONNX Runtime / NumPy wheels (PyPI files host). Exact hosts, hash-verified.
    'https://www.python.org', 'https://files.pythonhosted.org'];
  const connect = BASE.connect.concat(hosts, annHosts, packHosts).join(' ');
  return [
    'default-src ' + BASE.defaultSrc,
    'script-src ' + BASE.scriptSrc,
    'script-src-attr ' + BASE.scriptSrcAttr,
    'style-src-elem ' + BASE.styleSrcElem,
    'style-src-attr ' + BASE.styleSrcAttr,
    'img-src ' + BASE.imgSrc + (imgHosts.length ? ' ' + imgHosts.join(' ') : ''),
    'media-src ' + BASE.mediaSrc + (imgHosts.length ? ' ' + imgHosts.join(' ') : ''),
    'connect-src ' + connect,
    'object-src ' + BASE.objectSrc,
    'base-uri ' + BASE.baseUri,
    'form-action ' + BASE.formAction,
    'frame-ancestors ' + BASE.frameAncestors,
  ].join('; ');
}

// Writes the policy into the config the installer is built from. Only the csp field is touched.
function stamp(confPath, policy) {
  const p = confPath || path.join(__dirname, '..', '..', 'src-tauri', 'tauri.conf.json');
  const raw = fs.readFileSync(p, 'utf8');
  const conf = JSON.parse(raw);
  if (!conf.app || !conf.app.security) {
    throw new CspError('لا يوجد app.security في ' + p + '، فلا مكان لسياسة الأمان');
  }
  if (conf.app.security.csp === policy) return policy;
  conf.app.security.csp = policy;
  fs.writeFileSync(p, JSON.stringify(conf, null, 2) + '\n', 'utf8');
  return policy;
}

module.exports = { CspError, buildCsp, stamp, deployTarget, isLoopback };
