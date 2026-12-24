import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import {
  db,
  persistCmsState,
  appendAuditLog
} from './db.js';
import {
  sanitizeText,
  verifySameOriginMutation,
  safeResolveInDir,
  sha256
} from './security.js';
import {
  hasAdminPermission,
  requireAdminPermission
} from './rbacMiddleware.js';
import { broadcastCampaignUpdate } from './realtimeHub.js';

const router = express.Router();

const PROJECT_ROOT = path.resolve(process.cwd());
const UPLOADS_DIR = path.resolve(PROJECT_ROOT, 'data', 'uploads');
const FM_BACKUPS_DIR = path.resolve(PROJECT_ROOT, 'data', 'file_manager_backups');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(FM_BACKUPS_DIR, { recursive: true });

export const DEFAULT_MOBILE_APP_QR = {
  enabled: true,
  title: 'Download Mobile App',
  subtitle: 'Scan QR code with your phone camera or tap below to download the Android app.',
  button_label: 'Download App',
  apk_url: 'https://drive.google.com/file/d/1VdsKPFg-wdrKIsqBuDTnVPQxRfcoPFXI/view?usp=sharing',
  qr_image_url: '/assets/images/mobile-app-qr.png',
  apk_file_name: '',
  updated_at: null
};

const BLOCKED_TOP_DIRS = new Set(['node_modules', '.git', '.aistudio']);
const BLOCKED_REL_PREFIXES = ['data/private_media', 'data/file_manager_backups'];
const CRITICAL_DELETE_PROTECTED = new Set([
  '',
  'server.js',
  'package.json',
  'package-lock.json',
  'src',
  'public',
  'data',
  'src/db.js',
  'src/security.js',
  'src/rbacMiddleware.js',
  'src/adminFileManagerRoutes.js'
]);
const EDITABLE_EXTS = new Set([
  '.html', '.htm', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.css', '.json', '.txt', '.md', '.svg', '.xml', '.sql', '.yml',
  '.yaml', '.csv', '.htaccess', '.conf', '.ini', '.example'
]);
const MAX_READ_BYTES = 2 * 1024 * 1024; // 2 MB text editor cap
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB generic file manager upload cap
const MAX_APK_BYTES = 42 * 1024 * 1024; // 42 MB APK upload cap (inside 60MB JSON body limit)
const MAX_QR_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB QR image upload cap

function sendOk(res, message, data = null, status = 200) {
  return res.status(status).json({ success: true, message, data, errors: [] });
}

function sendErr(res, message, status = 400, errors = []) {
  return res.status(status).json({ success: false, message, data: null, errors });
}

function getMobileAppQrConfig() {
  const cur = db.site_config?.mobile_app_qr;
  if (!cur || typeof cur !== 'object') {
    db.site_config.mobile_app_qr = { ...DEFAULT_MOBILE_APP_QR };
  }
  return db.site_config.mobile_app_qr;
}

function validateSafeAppOrQrUrl(raw, { allowRelativeAsset = false } = {}) {
  const val = String(raw || '').trim();
  if (!val) return { ok: true, value: '' };
  if (val.length > 1000) return { ok: false, error: 'URL is too long.' };
  if (/[\u0000-\u001F\u007F]/.test(val)) return { ok: false, error: 'Invalid characters in URL.' };
  if (/^https?:\/\//i.test(val)) {
    try {
      const parsed = new URL(val);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
      }
      return { ok: true, value: val };
    } catch {
      return { ok: false, error: 'Please enter a valid http(s) URL.' };
    }
  }
  if (allowRelativeAsset && /^\/(assets|uploads|downloads)\/[A-Za-z0-9._\-\/]+$/.test(val) && !val.includes('..')) {
    return { ok: true, value: val };
  }
  if (!allowRelativeAsset && /^\/(uploads|downloads)\/[A-Za-z0-9._\-\/]+$/.test(val) && !val.includes('..')) {
    return { ok: true, value: val };
  }
  return { ok: false, error: 'Enter a valid https:// link or use the upload button.' };
}

function detectImageExtension(buf) {
  if (!buf || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
    && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return '.png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return '.jpg';
  }
  // WEBP: RIFF....WEBP
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return '.webp';
  }
  return null;
}

function isApkZipBuffer(buf) {
  if (!buf || buf.length < 4) return false;
  // ZIP local file header: PK\x03\x04
  return buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

function decodeBase64Payload(rawData) {
  if (typeof rawData !== 'string' || !rawData.trim()) return null;
  const cleaned = rawData.includes(',') ? rawData.slice(rawData.indexOf(',') + 1) : rawData;
  try {
    return Buffer.from(cleaned.trim(), 'base64');
  } catch {
    return null;
  }
}

function requireSuperAdmin(req, res, next) {
  return requireAdminPermission('updates', 'manage')(req, res, () => {
    if (!hasAdminPermission(req.user, '*')) {
      appendAuditLog({
        actorId: req.user?.id || 0,
        action: 'FILE_MANAGER_ACCESS_DENIED',
        targetTable: 'file_manager',
        targetId: req.originalUrl,
        details: { admin_role_key: req.user?.admin_role_key || null },
        ipAddress: req.ip || 'unknown'
      });
      return sendErr(res, 'Only Super Admin accounts can access the Website File Manager.', 403, ['SUPER_ADMIN_ONLY']);
    }
    return next();
  });
}

function normalizeRelPath(raw) {
  let s = String(raw || '').trim().replace(/\\/g, '/');
  if (s.includes('\0')) return null;
  s = s.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!s || s === '.') return '';
  const parts = s.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return null;
  }
  return parts.join('/');
}

function isBlockedRelPath(relPath) {
  if (!relPath) return false;
  const parts = relPath.split('/');
  const first = parts[0];
  const base = parts[parts.length - 1].toLowerCase();

  if (BLOCKED_TOP_DIRS.has(first)) return true;
  for (const p of BLOCKED_REL_PREFIXES) {
    if (relPath === p || relPath.startsWith(`${p}/`)) return true;
  }
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) return true;
  if (base.endsWith('.pem') || base.endsWith('.key') || base.endsWith('.p12') || base.endsWith('.pfx')) return true;
  if (base === 'id_rsa' || base === 'id_ed25519') return true;
  return false;
}

function resolveProjectPath(rawRel) {
  const rel = normalizeRelPath(rawRel);
  if (rel === null) return { ok: false, error: 'Invalid file path.' };
  if (isBlockedRelPath(rel)) {
    return { ok: false, error: 'Access to protected secret or system path is blocked.' };
  }
  const abs = rel ? path.resolve(PROJECT_ROOT, rel) : PROJECT_ROOT;
  if (abs !== PROJECT_ROOT && !abs.startsWith(PROJECT_ROOT + path.sep)) {
    return { ok: false, error: 'Path escapes website directory.' };
  }
  // Validate realpath for the path itself (or nearest existing ancestor) so symlinks cannot escape PROJECT_ROOT
  try {
    const realRoot = fs.realpathSync(PROJECT_ROOT);
    let checkPath = abs;
    while (!fs.existsSync(checkPath) && checkPath !== PROJECT_ROOT) {
      const parent = path.dirname(checkPath);
      if (parent === checkPath) break;
      checkPath = parent;
    }
    const realAbs = fs.realpathSync(checkPath);
    if (realAbs !== realRoot && !realAbs.startsWith(realRoot + path.sep)) {
      return { ok: false, error: 'Symlink target escapes website directory.' };
    }
  } catch {
    return { ok: false, error: 'Unable to validate path.' };
  }
  return { ok: true, rel, abs };
}

function backupExistingFile(relPath, absPath) {
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const keyHash = sha256(relPath).slice(0, 10);
  const safeBase = path.basename(relPath).replace(/[^A-Za-z0-9._-]/g, '_');
  const dir = path.join(FM_BACKUPS_DIR, keyHash);
  fs.mkdirSync(dir, { recursive: true });
  const backupName = `${stamp}__${safeBase}.bak`;
  const backupPath = safeResolveInDir(dir, backupName);
  if (!backupPath) return null;
  fs.copyFileSync(absPath, backupPath);

  // Keep latest 15 backups per file
  const existing = fs.readdirSync(dir).filter((f) => f.endsWith('.bak')).sort().reverse();
  for (const old of existing.slice(15)) {
    try { fs.unlinkSync(path.join(dir, old)); } catch {}
  }
  return { backup_id: `${keyHash}/${backupName}`, created_at: new Date().toISOString() };
}

function listBackupsForFile(relPath) {
  const keyHash = sha256(relPath).slice(0, 10);
  const dir = path.join(FM_BACKUPS_DIR, keyHash);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.bak'))
    .sort()
    .reverse()
    .slice(0, 15)
    .map((f) => {
      const full = path.join(dir, f);
      const st = fs.statSync(full);
      return {
        backup_id: `${keyHash}/${f}`,
        file_name: f,
        size_bytes: st.size,
        created_at: st.mtime.toISOString()
      };
    });
}

function isEditableFile(relPath) {
  const ext = path.extname(relPath).toLowerCase();
  const base = path.basename(relPath).toLowerCase();
  if (EDITABLE_EXTS.has(ext)) return true;
  if (['dockerfile', 'procfile', '.gitignore', '.env.example', 'makefile'].includes(base)) return true;
  return false;
}

function removeUploadedLocalAsset(url) {
  if (typeof url !== 'string') return;
  if (url.startsWith('/uploads/')) {
    const base = path.basename(url);
    if (base.startsWith('qr_mobile_app_') || base.startsWith('apk_app_')) {
      const target = safeResolveInDir(UPLOADS_DIR, base);
      if (target && fs.existsSync(target)) {
        try { fs.unlinkSync(target); } catch {}
      }
    }
  }
}

// ── 1. MOBILE APP QR CODE & APK MANAGER ──────────────────────────────────────

router.get('/admin/mobile-app-qr', requireAdminPermission('updates', 'view'), (_req, res) => {
  return sendOk(res, 'Mobile App QR configuration loaded.', {
    mobile_app_qr: getMobileAppQrConfig()
  });
});

router.patch('/admin/mobile-app-qr', verifySameOriginMutation, requireAdminPermission('updates', 'edit'), async (req, res) => {
  try {
    const b = req.body || {};
    const cur = getMobileAppQrConfig();

    if (b.enabled !== undefined) cur.enabled = Boolean(b.enabled);
    if (b.title !== undefined) cur.title = sanitizeText(b.title, 80) || 'Download Mobile App';
    if (b.subtitle !== undefined) cur.subtitle = sanitizeText(b.subtitle, 220);
    if (b.button_label !== undefined) cur.button_label = sanitizeText(b.button_label, 48) || 'Download App';

    if (b.apk_url !== undefined) {
      const check = validateSafeAppOrQrUrl(b.apk_url, { allowRelativeAsset: false });
      if (!check.ok) return sendErr(res, check.error, 400);
      cur.apk_url = check.value;
    }
    if (b.qr_image_url !== undefined) {
      const check = validateSafeAppOrQrUrl(b.qr_image_url, { allowRelativeAsset: true });
      if (!check.ok) return sendErr(res, check.error, 400);
      cur.qr_image_url = check.value;
    }

    if (b.auto_generate_qr === true && cur.apk_url) {
      const fname = `qr_mobile_app_${Date.now()}.png`;
      const outPath = safeResolveInDir(UPLOADS_DIR, fname);
      await QRCode.toFile(outPath, cur.apk_url, {
        width: 512,
        margin: 2,
        errorCorrectionLevel: 'H',
        color: { dark: '#14213D', light: '#FFFFFF' }
      });
      removeUploadedLocalAsset(cur.qr_image_url);
      cur.qr_image_url = `/uploads/${fname}`;
    }

    cur.updated_at = new Date().toISOString();
    appendAuditLog({
      actorId: req.user.id,
      action: 'MOBILE_APP_QR_UPDATED',
      targetTable: 'site_config',
      targetId: 'mobile_app_qr',
      details: { enabled: cur.enabled, has_apk_url: Boolean(cur.apk_url), has_qr_image: Boolean(cur.qr_image_url) },
      ipAddress: req.ip || 'unknown'
    });
    persistCmsState();
    broadcastCampaignUpdate('site_config:updated', { mobile_app_qr: cur });
    return sendOk(res, 'Mobile App QR settings saved.', { mobile_app_qr: cur });
  } catch (err) {
    return sendErr(res, err.message || 'Unable to update Mobile App QR settings.', 400);
  }
});

router.post('/admin/mobile-app-qr/generate', verifySameOriginMutation, requireAdminPermission('updates', 'edit'), async (req, res) => {
  try {
    const cur = getMobileAppQrConfig();
    const rawUrl = req.body?.apk_url !== undefined ? req.body.apk_url : cur.apk_url;
    const check = validateSafeAppOrQrUrl(rawUrl, { allowRelativeAsset: false });
    if (!check.ok || !check.value) {
      return sendErr(res, check.error || 'Enter a valid APK download URL first.', 400);
    }

    // Handle relative /downloads/app/... link by encoding full request origin so phone cameras can scan it
    let qrPayload = check.value;
    if (qrPayload.startsWith('/')) {
      const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
      const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
      if (host) qrPayload = `${proto}://${host}${qrPayload}`;
    }

    const fname = `qr_mobile_app_${Date.now()}.png`;
    const outPath = safeResolveInDir(UPLOADS_DIR, fname);
    await QRCode.toFile(outPath, qrPayload, {
      width: 512,
      margin: 2,
      errorCorrectionLevel: 'H',
      color: { dark: '#14213D', light: '#FFFFFF' }
    });

    removeUploadedLocalAsset(cur.qr_image_url);
    cur.apk_url = check.value;
    cur.qr_image_url = `/uploads/${fname}`;
    cur.enabled = true;
    cur.updated_at = new Date().toISOString();

    appendAuditLog({
      actorId: req.user.id,
      action: 'MOBILE_APP_QR_GENERATED',
      targetTable: 'site_config',
      targetId: 'mobile_app_qr',
      details: { file: fname, target: cur.apk_url },
      ipAddress: req.ip || 'unknown'
    });
    persistCmsState();
    broadcastCampaignUpdate('site_config:updated', { mobile_app_qr: cur });
    return sendOk(res, 'Scannable QR code generated and published.', { mobile_app_qr: cur, encoded_url: qrPayload });
  } catch (err) {
    return sendErr(res, err.message || 'Failed to generate QR code.', 400);
  }
});

router.post('/admin/mobile-app-qr/upload-qr', verifySameOriginMutation, requireAdminPermission('updates', 'edit'), (req, res) => {
  try {
    const buf = decodeBase64Payload(req.body?.data_base64);
    if (!buf || !buf.length) return sendErr(res, 'Please select a valid QR code image file (PNG, JPG, or WEBP).', 400);
    if (buf.length > MAX_QR_IMAGE_BYTES) return sendErr(res, 'QR image must be 5 MB or smaller.', 400);

    const ext = detectImageExtension(buf);
    if (!ext) {
      return sendErr(res, 'Unsupported image format. Upload a real PNG, JPG, or WEBP image.', 400);
    }
    const fname = `qr_mobile_app_${Date.now()}${ext}`;
    const dest = safeResolveInDir(UPLOADS_DIR, fname);
    if (!dest) return sendErr(res, 'Invalid target filename.', 400);
    fs.writeFileSync(dest, buf);

    const cur = getMobileAppQrConfig();
    removeUploadedLocalAsset(cur.qr_image_url);
    cur.qr_image_url = `/uploads/${fname}`;
    cur.enabled = true;
    cur.updated_at = new Date().toISOString();

    appendAuditLog({
      actorId: req.user.id,
      action: 'MOBILE_APP_QR_IMAGE_UPLOADED',
      targetTable: 'site_config',
      targetId: 'mobile_app_qr',
      details: { file: fname, size_bytes: buf.length },
      ipAddress: req.ip || 'unknown'
    });
    persistCmsState();
    broadcastCampaignUpdate('site_config:updated', { mobile_app_qr: cur });
    return sendOk(res, 'Custom QR code image uploaded and published.', { mobile_app_qr: cur });
  } catch (err) {
    return sendErr(res, err.message || 'Failed to upload QR code image.', 400);
  }
});

router.post('/admin/mobile-app-qr/upload-apk', verifySameOriginMutation, requireAdminPermission('updates', 'edit'), async (req, res) => {
  try {
    const origName = path.basename(String(req.body?.file_name || 'app.apk')).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!origName.toLowerCase().endsWith('.apk')) {
      return sendErr(res, 'Only .apk Android package files are allowed here.', 400);
    }
    const buf = decodeBase64Payload(req.body?.data_base64);
    if (!buf || !buf.length) return sendErr(res, 'Please select a valid .apk file.', 400);
    if (buf.length > MAX_APK_BYTES) return sendErr(res, 'APK file must be 42 MB or smaller for direct upload. For larger APKs, paste a Google Drive or CDN link.', 400);
    if (!isApkZipBuffer(buf)) {
      return sendErr(res, 'Uploaded file does not appear to be a valid APK package.', 400);
    }

    const fname = `apk_app_${Date.now()}_${origName}`;
    const dest = safeResolveInDir(UPLOADS_DIR, fname);
    if (!dest) return sendErr(res, 'Invalid APK target path.', 400);
    fs.writeFileSync(dest, buf);

    const cur = getMobileAppQrConfig();
    if (cur.apk_url && cur.apk_url.startsWith('/downloads/app/')) {
      const oldBase = path.basename(cur.apk_url);
      if (oldBase.startsWith('apk_app_')) {
        const oldPath = safeResolveInDir(UPLOADS_DIR, oldBase);
        if (oldPath && fs.existsSync(oldPath)) {
          try { fs.unlinkSync(oldPath); } catch {}
        }
      }
    }

    const relApkUrl = `/downloads/app/${encodeURIComponent(fname)}`;
    cur.apk_url = relApkUrl;
    cur.apk_file_name = origName;
    cur.enabled = true;

    if (req.body?.auto_generate_qr !== false) {
      const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
      const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
      const qrTarget = host ? `${proto}://${host}${relApkUrl}` : relApkUrl;
      const qrName = `qr_mobile_app_${Date.now()}.png`;
      const qrDest = safeResolveInDir(UPLOADS_DIR, qrName);
      await QRCode.toFile(qrDest, qrTarget, {
        width: 512,
        margin: 2,
        errorCorrectionLevel: 'H',
        color: { dark: '#14213D', light: '#FFFFFF' }
      });
      removeUploadedLocalAsset(cur.qr_image_url);
      cur.qr_image_url = `/uploads/${qrName}`;
    }

    cur.updated_at = new Date().toISOString();
    appendAuditLog({
      actorId: req.user.id,
      action: 'MOBILE_APP_APK_UPLOADED',
      targetTable: 'site_config',
      targetId: 'mobile_app_qr',
      details: { file: fname, orig_name: origName, size_bytes: buf.length },
      ipAddress: req.ip || 'unknown'
    });
    persistCmsState();
    broadcastCampaignUpdate('site_config:updated', { mobile_app_qr: cur });
    return sendOk(res, 'APK uploaded and QR code updated!', { mobile_app_qr: cur });
  } catch (err) {
    return sendErr(res, err.message || 'APK upload failed.', 400);
  }
});

router.delete('/admin/mobile-app-qr/qr-image', verifySameOriginMutation, requireAdminPermission('updates', 'edit'), (req, res) => {
  const cur = getMobileAppQrConfig();
  removeUploadedLocalAsset(cur.qr_image_url);
  cur.qr_image_url = '';
  cur.updated_at = new Date().toISOString();
  appendAuditLog({
    actorId: req.user.id,
    action: 'MOBILE_APP_QR_IMAGE_REMOVED',
    targetTable: 'site_config',
    targetId: 'mobile_app_qr',
    details: {},
    ipAddress: req.ip || 'unknown'
  });
  persistCmsState();
  broadcastCampaignUpdate('site_config:updated', { mobile_app_qr: cur });
  return sendOk(res, 'QR code image removed.', { mobile_app_qr: cur });
});

router.delete('/admin/mobile-app-qr', verifySameOriginMutation, requireAdminPermission('updates', 'edit'), (req, res) => {
  const cur = getMobileAppQrConfig();
  removeUploadedLocalAsset(cur.qr_image_url);
  if (cur.apk_url && cur.apk_url.startsWith('/downloads/app/')) {
    const oldBase = path.basename(cur.apk_url);
    if (oldBase.startsWith('apk_app_')) {
      const oldPath = safeResolveInDir(UPLOADS_DIR, oldBase);
      if (oldPath && fs.existsSync(oldPath)) {
        try { fs.unlinkSync(oldPath); } catch {}
      }
    }
  }
  cur.enabled = false;
  cur.qr_image_url = '';
  cur.apk_url = '';
  cur.apk_file_name = '';
  cur.updated_at = new Date().toISOString();
  appendAuditLog({
    actorId: req.user.id,
    action: 'MOBILE_APP_QR_CARD_REMOVED',
    targetTable: 'site_config',
    targetId: 'mobile_app_qr',
    details: {},
    ipAddress: req.ip || 'unknown'
  });
  persistCmsState();
  broadcastCampaignUpdate('site_config:updated', { mobile_app_qr: cur });
  return sendOk(res, 'Mobile App QR card removed from hero sections.', { mobile_app_qr: cur });
});

// ── 2. ADMIN WEBSITE FILE MANAGER & CODE EDITOR (SUPER ADMIN ONLY) ───────────

router.get('/admin/files/list', requireSuperAdmin, (req, res) => {
  try {
    const resolved = resolveProjectPath(req.query.path || '');
    if (!resolved.ok) return sendErr(res, resolved.error, 403);
    if (!fs.existsSync(resolved.abs)) return sendErr(res, 'Directory not found.', 404);
    const stat = fs.statSync(resolved.abs);
    if (!stat.isDirectory()) return sendErr(res, 'Path is not a directory.', 400);

    const entries = [];
    for (const dirent of fs.readdirSync(resolved.abs, { withFileTypes: true })) {
      const childRel = resolved.rel ? `${resolved.rel}/${dirent.name}` : dirent.name;
      if (isBlockedRelPath(childRel)) continue;
      const childAbs = path.join(resolved.abs, dirent.name);
      let size = 0;
      let mtime = null;
      let isDir = dirent.isDirectory();
      try {
        const st = fs.statSync(childAbs);
        size = st.size;
        mtime = st.mtime.toISOString();
        isDir = st.isDirectory();
      } catch {
        continue;
      }
      entries.push({
        name: dirent.name,
        path: childRel,
        type: isDir ? 'dir' : 'file',
        size_bytes: isDir ? 0 : size,
        modified_at: mtime,
        editable: !isDir && isEditableFile(childRel),
        protected: CRITICAL_DELETE_PROTECTED.has(childRel),
        ext: isDir ? '' : path.extname(dirent.name).toLowerCase()
      });
    }

    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    const parent = resolved.rel ? resolved.rel.split('/').slice(0, -1).join('/') : null;
    return sendOk(res, 'Directory loaded.', {
      current_path: resolved.rel,
      parent_path: parent,
      entries
    });
  } catch (err) {
    return sendErr(res, err.message || 'Unable to list directory.', 500);
  }
});

router.get('/admin/files/search', requireSuperAdmin, (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (!q || q.length < 2) return sendOk(res, 'Enter at least 2 characters to search.', { results: [] });

    const results = [];
    const MAX_RESULTS = 80;
    const walk = (dirRel, dirAbs, depth) => {
      if (depth > 5 || results.length >= MAX_RESULTS) return;
      let list = [];
      try { list = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch { return; }
      for (const dirent of list) {
        if (results.length >= MAX_RESULTS) return;
        const childRel = dirRel ? `${dirRel}/${dirent.name}` : dirent.name;
        if (isBlockedRelPath(childRel)) continue;
        const childAbs = path.join(dirAbs, dirent.name);
        if (dirent.name.toLowerCase().includes(q) || childRel.toLowerCase().includes(q)) {
          let size = 0;
          try { size = fs.statSync(childAbs).size; } catch {}
          results.push({
            name: dirent.name,
            path: childRel,
            type: dirent.isDirectory() ? 'dir' : 'file',
            size_bytes: dirent.isDirectory() ? 0 : size,
            editable: !dirent.isDirectory() && isEditableFile(childRel)
          });
        }
        if (dirent.isDirectory()) walk(childRel, childAbs, depth + 1);
      }
    };
    walk('', PROJECT_ROOT, 0);
    return sendOk(res, `Found ${results.length} matching item(s).`, { query: q, results });
  } catch (err) {
    return sendErr(res, err.message || 'Search failed.', 500);
  }
});

router.get('/admin/files/read', requireSuperAdmin, (req, res) => {
  try {
    const resolved = resolveProjectPath(req.query.path || '');
    if (!resolved.ok || !resolved.rel) return sendErr(res, resolved.error || 'File path is required.', 403);
    if (!fs.existsSync(resolved.abs)) return sendErr(res, 'File not found.', 404);
    const stat = fs.statSync(resolved.abs);
    if (!stat.isFile()) return sendErr(res, 'Selected item is not a file.', 400);
    if (!isEditableFile(resolved.rel)) {
      return sendErr(res, 'Binary files cannot be opened in the code editor. Use Download or Preview instead.', 400);
    }
    if (stat.size > MAX_READ_BYTES) {
      return sendErr(res, 'File exceeds 2 MB editor limit. Use Download to edit locally.', 400);
    }
    const content = fs.readFileSync(resolved.abs, 'utf8');
    return sendOk(res, 'File loaded.', {
      path: resolved.rel,
      name: path.basename(resolved.rel),
      size_bytes: stat.size,
      modified_at: stat.mtime.toISOString(),
      sha256: sha256(content),
      ext: path.extname(resolved.rel).toLowerCase(),
      content,
      backups: listBackupsForFile(resolved.rel)
    });
  } catch (err) {
    return sendErr(res, err.message || 'Unable to read file.', 500);
  }
});

router.put('/admin/files/write', verifySameOriginMutation, requireSuperAdmin, (req, res) => {
  try {
    const resolved = resolveProjectPath(req.body?.path || '');
    if (!resolved.ok || !resolved.rel) return sendErr(res, resolved.error || 'File path is required.', 403);
    if (typeof req.body?.content !== 'string') return sendErr(res, 'File content must be text.', 400);
    if (!isEditableFile(resolved.rel)) return sendErr(res, 'Only text/code files can be saved from the editor.', 400);
    if (Buffer.byteLength(req.body.content, 'utf8') > MAX_READ_BYTES) {
      return sendErr(res, 'Content exceeds 2 MB limit.', 400);
    }

    const ext = path.extname(resolved.rel).toLowerCase();
    if (ext === '.json') {
      try {
        JSON.parse(req.body.content);
      } catch (e) {
        return sendErr(res, `Invalid JSON syntax — save aborted to protect your site: ${e.message}`, 400, ['INVALID_JSON']);
      }
    }

    fs.mkdirSync(path.dirname(resolved.abs), { recursive: true });
    const backup = backupExistingFile(resolved.rel, resolved.abs);

    // Atomic temp-write then rename
    const tmpPath = `${resolved.abs}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, req.body.content, 'utf8');
    fs.renameSync(tmpPath, resolved.abs);

    const st = fs.statSync(resolved.abs);
    appendAuditLog({
      actorId: req.user.id,
      action: 'FILE_MANAGER_WRITE',
      targetTable: 'file_manager',
      targetId: resolved.rel,
      details: { size_bytes: st.size, backup_id: backup?.backup_id || null },
      ipAddress: req.ip || 'unknown'
    });
    return sendOk(res, `Saved ${resolved.rel}${backup ? ' (backup created)' : ''}.`, {
      path: resolved.rel,
      size_bytes: st.size,
      modified_at: st.mtime.toISOString(),
      sha256: sha256(req.body.content),
      backups: listBackupsForFile(resolved.rel)
    });
  } catch (err) {
    return sendErr(res, err.message || 'Unable to save file.', 500);
  }
});

router.post('/admin/files/create', verifySameOriginMutation, requireSuperAdmin, (req, res) => {
  try {
    const parentResolved = resolveProjectPath(req.body?.parent_path || '');
    if (!parentResolved.ok) return sendErr(res, parentResolved.error, 403);
    const rawName = String(req.body?.name || '').trim();
    if (!rawName || rawName.includes('/') || rawName.includes('\\') || rawName.includes('..') || rawName.includes('\0')) {
      return sendErr(res, 'Enter a valid file or folder name without slashes.', 400);
    }
    const targetRel = parentResolved.rel ? `${parentResolved.rel}/${rawName}` : rawName;
    const resolved = resolveProjectPath(targetRel);
    if (!resolved.ok) return sendErr(res, resolved.error, 403);
    if (fs.existsSync(resolved.abs)) return sendErr(res, 'A file or folder with this name already exists.', 409);

    const kind = String(req.body?.type || 'file').toLowerCase() === 'dir' ? 'dir' : 'file';
    if (kind === 'dir') {
      fs.mkdirSync(resolved.abs, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(resolved.abs), { recursive: true });
      fs.writeFileSync(resolved.abs, typeof req.body?.content === 'string' ? req.body.content : '', 'utf8');
    }

    appendAuditLog({
      actorId: req.user.id,
      action: kind === 'dir' ? 'FILE_MANAGER_MKDIR' : 'FILE_MANAGER_CREATE',
      targetTable: 'file_manager',
      targetId: resolved.rel,
      details: { type: kind },
      ipAddress: req.ip || 'unknown'
    });
    return sendOk(res, `${kind === 'dir' ? 'Folder' : 'File'} created: ${resolved.rel}`, { path: resolved.rel, type: kind }, 201);
  } catch (err) {
    return sendErr(res, err.message || 'Unable to create item.', 500);
  }
});

router.post('/admin/files/upload', verifySameOriginMutation, requireSuperAdmin, (req, res) => {
  try {
    const dirResolved = resolveProjectPath(req.body?.dir_path || '');
    if (!dirResolved.ok) return sendErr(res, dirResolved.error, 403);
    if (!fs.existsSync(dirResolved.abs) || !fs.statSync(dirResolved.abs).isDirectory()) {
      return sendErr(res, 'Target folder not found.', 404);
    }
    const fileName = path.basename(String(req.body?.file_name || '')).replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_').trim();
    if (!fileName || fileName === '.' || fileName === '..') {
      return sendErr(res, 'Invalid filename.', 400);
    }
    const targetRel = dirResolved.rel ? `${dirResolved.rel}/${fileName}` : fileName;
    const targetResolved = resolveProjectPath(targetRel);
    if (!targetResolved.ok) return sendErr(res, targetResolved.error, 403);

    const buf = decodeBase64Payload(req.body?.data_base64);
    if (!buf) return sendErr(res, 'Invalid file data.', 400);
    if (buf.length > MAX_UPLOAD_BYTES) return sendErr(res, 'File exceeds 15 MB upload limit.', 400);

    const backup = backupExistingFile(targetResolved.rel, targetResolved.abs);
    fs.writeFileSync(targetResolved.abs, buf);

    appendAuditLog({
      actorId: req.user.id,
      action: 'FILE_MANAGER_UPLOAD',
      targetTable: 'file_manager',
      targetId: targetResolved.rel,
      details: { size_bytes: buf.length, backup_id: backup?.backup_id || null },
      ipAddress: req.ip || 'unknown'
    });
    return sendOk(res, `Uploaded ${targetResolved.rel}.`, {
      path: targetResolved.rel,
      size_bytes: buf.length
    }, 201);
  } catch (err) {
    return sendErr(res, err.message || 'Upload failed.', 500);
  }
});

router.post('/admin/files/rename', verifySameOriginMutation, requireSuperAdmin, (req, res) => {
  try {
    const oldResolved = resolveProjectPath(req.body?.path || '');
    if (!oldResolved.ok || !oldResolved.rel) return sendErr(res, oldResolved.error || 'Source path required.', 403);
    if (CRITICAL_DELETE_PROTECTED.has(oldResolved.rel)) {
      return sendErr(res, 'Core system file or folder cannot be renamed.', 403);
    }
    if (!fs.existsSync(oldResolved.abs)) return sendErr(res, 'Source not found.', 404);

    const newName = String(req.body?.new_name || '').trim();
    if (!newName || newName.includes('/') || newName.includes('\\') || newName.includes('..') || newName.includes('\0')) {
      return sendErr(res, 'Enter a valid new name without slashes.', 400);
    }
    const parentRel = oldResolved.rel.includes('/') ? oldResolved.rel.split('/').slice(0, -1).join('/') : '';
    const newRel = parentRel ? `${parentRel}/${newName}` : newName;
    const newResolved = resolveProjectPath(newRel);
    if (!newResolved.ok) return sendErr(res, newResolved.error, 403);
    if (fs.existsSync(newResolved.abs)) return sendErr(res, 'Destination name already exists.', 409);

    fs.renameSync(oldResolved.abs, newResolved.abs);
    appendAuditLog({
      actorId: req.user.id,
      action: 'FILE_MANAGER_RENAME',
      targetTable: 'file_manager',
      targetId: newResolved.rel,
      details: { from: oldResolved.rel, to: newResolved.rel },
      ipAddress: req.ip || 'unknown'
    });
    return sendOk(res, `Renamed to ${newName}.`, { path: newResolved.rel });
  } catch (err) {
    return sendErr(res, err.message || 'Rename failed.', 500);
  }
});

router.delete('/admin/files', verifySameOriginMutation, requireSuperAdmin, (req, res) => {
  try {
    const rawPath = req.query.path || req.body?.path || '';
    const resolved = resolveProjectPath(rawPath);
    if (!resolved.ok || !resolved.rel) return sendErr(res, resolved.error || 'Path required.', 403);
    if (CRITICAL_DELETE_PROTECTED.has(resolved.rel)) {
      return sendErr(res, 'Core system file or folder is protected from deletion.', 403);
    }
    if (!fs.existsSync(resolved.abs)) return sendErr(res, 'Item not found.', 404);

    const st = fs.statSync(resolved.abs);
    if (st.isDirectory()) {
      const children = fs.readdirSync(resolved.abs);
      if (children.length > 0 && req.query.recursive !== '1') {
        return sendErr(res, 'Folder is not empty. Remove inner files first or confirm recursive delete.', 400);
      }
      fs.rmSync(resolved.abs, { recursive: true, force: true });
    } else {
      backupExistingFile(resolved.rel, resolved.abs);
      fs.unlinkSync(resolved.abs);
    }

    appendAuditLog({
      actorId: req.user.id,
      action: 'FILE_MANAGER_DELETE',
      targetTable: 'file_manager',
      targetId: resolved.rel,
      details: { type: st.isDirectory() ? 'dir' : 'file' },
      ipAddress: req.ip || 'unknown'
    });
    return sendOk(res, `Deleted ${resolved.rel}.`, { deleted: resolved.rel });
  } catch (err) {
    return sendErr(res, err.message || 'Delete failed.', 500);
  }
});

router.get('/admin/files/download', requireSuperAdmin, (req, res) => {
  try {
    const resolved = resolveProjectPath(req.query.path || '');
    if (!resolved.ok || !resolved.rel) return sendErr(res, resolved.error || 'Path required.', 403);
    if (!fs.existsSync(resolved.abs) || !fs.statSync(resolved.abs).isFile()) {
      return sendErr(res, 'File not found.', 404);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(resolved.abs).replace(/"/g, '')}"`);
    return res.sendFile(resolved.abs);
  } catch (err) {
    return sendErr(res, err.message || 'Download failed.', 500);
  }
});

router.post('/admin/files/restore', verifySameOriginMutation, requireSuperAdmin, (req, res) => {
  try {
    const resolved = resolveProjectPath(req.body?.path || '');
    if (!resolved.ok || !resolved.rel) return sendErr(res, resolved.error || 'File path required.', 403);
    const backupId = String(req.body?.backup_id || '').trim();
    const parts = backupId.split('/');
    if (parts.length !== 2 || !/^[a-f0-9]{10}$/.test(parts[0]) || !/^[A-Za-z0-9._-]+\.bak$/.test(parts[1])) {
      return sendErr(res, 'Invalid backup identifier.', 400);
    }
    const expectedHash = sha256(resolved.rel).slice(0, 10);
    if (parts[0] !== expectedHash) {
      return sendErr(res, 'Backup does not match selected file.', 403);
    }
    const backupDir = safeResolveInDir(FM_BACKUPS_DIR, parts[0]);
    const backupPath = backupDir ? safeResolveInDir(backupDir, parts[1]) : null;
    if (!backupPath || !fs.existsSync(backupPath)) return sendErr(res, 'Backup not found.', 404);

    backupExistingFile(resolved.rel, resolved.abs);
    fs.copyFileSync(backupPath, resolved.abs);
    const content = fs.readFileSync(resolved.abs, 'utf8');

    appendAuditLog({
      actorId: req.user.id,
      action: 'FILE_MANAGER_RESTORE',
      targetTable: 'file_manager',
      targetId: resolved.rel,
      details: { backup_id: backupId },
      ipAddress: req.ip || 'unknown'
    });
    return sendOk(res, `Restored ${resolved.rel} from backup.`, {
      path: resolved.rel,
      content,
      sha256: sha256(content),
      backups: listBackupsForFile(resolved.rel)
    });
  } catch (err) {
    return sendErr(res, err.message || 'Restore failed.', 500);
  }
});

export default router;
