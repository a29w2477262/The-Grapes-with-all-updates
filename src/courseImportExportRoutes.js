import express from 'express';
import {
  db,
  persistCmsState,
  appendAuditLog
} from './db.js';
import {
  sanitizeText,
  safePositiveInt,
  safeHttpOrUploadUrl,
  escapeXml,
  verifySameOriginMutation
} from './security.js';
import { requireAdminPermission } from './rbacMiddleware.js';
import { broadcastCampaignUpdate } from './realtimeHub.js';

const router = express.Router();

const CATEGORY_LABELS = {
  ecommerce: 'E-Commerce',
  digital: 'Digital Skills',
  programming: 'Programming',
  it: 'IT Foundations'
};

const TEMPLATE_COLUMNS = [
  'course_id',
  'slug',
  'title',
  'title_ur',
  'category',
  'category_label',
  'description',
  'target_audience',
  'benefits',
  'thumbnail_url',
  'feature_video_url',
  'policy_video_url',
  'how_to_join_video_url',
  'benefits_toc_video_url',
  'rating',
  'is_active',
  'online_day',
  'online_night',
  'physical_day',
  'physical_evening',
  'package_id',
  'tier_name',
  'fee_pkr',
  'duration_summary',
  'package_description',
  'package_features',
  'is_featured',
  'package_is_active'
];

function sendOk(res, message, data = null, status = 200) {
  return res.status(status).json({ success: true, message, data, errors: [] });
}

function sendErr(res, message, status = 400, errors = []) {
  return res.status(status).json({ success: false, message, data: null, errors });
}

// Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) in CSV cells
function csvCell(val) {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  s = s.replace(/"/g, '""');
  if (/[",\r\n]/.test(s)) return `"${s}"`;
  return s;
}

function normalizeCategory(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('ecom') || s.includes('e-com') || s.includes('amazon') || s.includes('shopify')) return 'ecommerce';
  if (s.includes('digital') || s.includes('market') || s.includes('seo') || s.includes('freelanc') || s.includes('design')) return 'digital';
  if (s.includes('program') || s.includes('web') || s.includes('python') || s.includes('code') || s.includes('dev')) return 'programming';
  if (s.includes('it') || s.includes('office') || s.includes('data')) return 'it';
  return 'it';
}

function parseBoolFlag(val, fallback = 1) {
  if (val === undefined || val === null || String(val).trim() === '') return fallback;
  const s = String(val).trim().toLowerCase();
  if (['0', 'false', 'no', 'off', 'n', 'inactive'].includes(s)) return 0;
  if (['1', 'true', 'yes', 'on', 'y', 'active'].includes(s)) return 1;
  return fallback;
}

function parseListCell(val, maxItems = 20, maxLen = 220) {
  if (Array.isArray(val)) {
    return val.map((x) => sanitizeText(x, maxLen)).filter(Boolean).slice(0, maxItems);
  }
  const s = String(val || '').trim();
  if (!s) return [];
  return s.split(/[|;\r\n]+/).map((x) => sanitizeText(x, maxLen)).filter(Boolean).slice(0, maxItems);
}

function slugifyCourse(title, fallbackId) {
  const base = String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return base || `course-${fallbackId || Date.now()}`;
}

function buildFlatCourseRows() {
  const rows = [];
  for (const c of db.courses || []) {
    const pkgs = (db.course_packages || []).filter((p) => Number(p.course_id) === Number(c.id));
    if (!pkgs.length) {
      rows.push({
        course_id: c.id,
        slug: c.slug || '',
        title: c.title || '',
        title_ur: c.title_ur || '',
        category: c.category || 'it',
        category_label: c.category_label || CATEGORY_LABELS[c.category] || 'IT Foundations',
        description: c.description || '',
        target_audience: c.target_audience || '',
        benefits: Array.isArray(c.benefits) ? c.benefits.join(' | ') : '',
        thumbnail_url: c.thumbnail_url || '',
        feature_video_url: c.feature_video_url || '',
        policy_video_url: c.policy_video_url || '',
        how_to_join_video_url: c.how_to_join_video_url || '',
        benefits_toc_video_url: c.benefits_toc_video_url || '',
        rating: c.rating ?? 4.8,
        is_active: c.is_active ? 1 : 0,
        online_day: c.online_day ? 1 : 0,
        online_night: c.online_night ? 1 : 0,
        physical_day: c.physical_day ? 1 : 0,
        physical_evening: c.physical_evening ? 1 : 0,
        package_id: '',
        tier_name: 'Foundation',
        fee_pkr: c.base_fee_pkr || 12000,
        duration_summary: '8 Weeks',
        package_description: '',
        package_features: '',
        is_featured: 0,
        package_is_active: 1
      });
      continue;
    }
    for (const p of pkgs) {
      rows.push({
        course_id: c.id,
        slug: c.slug || '',
        title: c.title || '',
        title_ur: c.title_ur || '',
        category: c.category || 'it',
        category_label: c.category_label || CATEGORY_LABELS[c.category] || 'IT Foundations',
        description: c.description || '',
        target_audience: c.target_audience || '',
        benefits: Array.isArray(c.benefits) ? c.benefits.join(' | ') : '',
        thumbnail_url: c.thumbnail_url || '',
        feature_video_url: c.feature_video_url || '',
        policy_video_url: c.policy_video_url || '',
        how_to_join_video_url: c.how_to_join_video_url || '',
        benefits_toc_video_url: c.benefits_toc_video_url || '',
        rating: c.rating ?? 4.8,
        is_active: c.is_active ? 1 : 0,
        online_day: c.online_day ? 1 : 0,
        online_night: c.online_night ? 1 : 0,
        physical_day: c.physical_day ? 1 : 0,
        physical_evening: c.physical_evening ? 1 : 0,
        package_id: p.id,
        tier_name: p.tier_name || '',
        fee_pkr: Number(p.fee_pkr || 0),
        duration_summary: p.duration_summary || '',
        package_description: p.description || '',
        package_features: Array.isArray(p.features) ? p.features.join(' | ') : '',
        is_featured: p.is_featured ? 1 : 0,
        package_is_active: p.is_active ? 1 : 0
      });
    }
  }
  return rows;
}

function buildTemplateSampleRows() {
  return [
    {
      course_id: '',
      slug: 'ai-automation-mastery',
      title: 'AI AUTOMATION MASTERY',
      title_ur: '',
      category: 'digital',
      category_label: 'Digital Skills',
      description: 'Build practical no-code business automations, lead workflows, and reporting pipelines.',
      target_audience: 'Students, freelancers, and business owners automating daily work.',
      benefits: 'Hands-on workflow labs | Real client templates | Verified QR certificate',
      thumbnail_url: '/assets/images/course_digital_marketing.jpg',
      feature_video_url: '',
      policy_video_url: '',
      how_to_join_video_url: '',
      benefits_toc_video_url: '',
      rating: 4.9,
      is_active: 1,
      online_day: 1,
      online_night: 1,
      physical_day: 1,
      physical_evening: 0,
      package_id: '',
      tier_name: 'Tier 1 — Foundation',
      fee_pkr: 15000,
      duration_summary: '6 Weeks • Core Syllabus',
      package_description: 'Core lessons, recorded recap notes, and guided practice tasks.',
      package_features: 'Live classes | PDF notes | Completion record',
      is_featured: 0,
      package_is_active: 1
    },
    {
      course_id: '',
      slug: 'ai-automation-mastery',
      title: 'AI AUTOMATION MASTERY',
      title_ur: '',
      category: 'digital',
      category_label: 'Digital Skills',
      description: 'Build practical no-code business automations, lead workflows, and reporting pipelines.',
      target_audience: 'Students, freelancers, and business owners automating daily work.',
      benefits: 'Hands-on workflow labs | Real client templates | Verified QR certificate',
      thumbnail_url: '/assets/images/course_digital_marketing.jpg',
      feature_video_url: '',
      policy_video_url: '',
      how_to_join_video_url: '',
      benefits_toc_video_url: '',
      rating: 4.9,
      is_active: 1,
      online_day: 1,
      online_night: 1,
      physical_day: 1,
      physical_evening: 0,
      package_id: '',
      tier_name: 'Tier 2 — Standard Lab',
      fee_pkr: 22000,
      duration_summary: '10 Weeks • Practical Lab',
      package_description: 'Full practical labs, weekly graded assignments, and verified QR certificate.',
      package_features: 'Everything in Foundation | Weekly graded labs | Verified QR Certificate | Job board access',
      is_featured: 1,
      package_is_active: 1
    }
  ];
}

function sendSheet(res, format, baseName, rows) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.json"`);
    return res.send(JSON.stringify({ columns: TEMPLATE_COLUMNS, courses: rows }, null, 2));
  }
  if (format === 'xls') {
    const thCells = TEMPLATE_COLUMNS.map((k) => `<th>${escapeXml(k)}</th>`).join('');
    const bodyRows = rows
      .map((r) => `<tr>${TEMPLATE_COLUMNS.map((k) => `<td>${escapeXml(r[k] ?? '')}</td>`).join('')}</tr>`)
      .join('');
    const htmlSheet = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>table{border-collapse:collapse;font-family:Arial,sans-serif;font-size:12px;}th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;}th{background:#14213D;color:#fff;}</style></head><body><table><thead><tr>${thCells}</tr></thead><tbody>${bodyRows}</tbody></table></body></html>`;
    res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.xls"`);
    return res.send(htmlSheet);
  }
  const lines = [TEMPLATE_COLUMNS.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(TEMPLATE_COLUMNS.map((k) => csvCell(r[k] ?? '')).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${baseName}.csv"`);
  return res.send(`\uFEFF${lines.join('\r\n')}`);
}

// RFC-4180 compliant CSV parser (handles quoted fields, escaped quotes, CRLF/LF, BOM)
function parseCsvText(csvText) {
  const clean = String(csvText || '').replace(/^\uFEFF/, '');
  const matrix = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      matrix.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    matrix.push(row);
  }

  const nonEmpty = matrix.filter((r) => r.some((c) => String(c || '').trim() !== ''));
  if (nonEmpty.length < 2) return [];

  const headers = nonEmpty[0].map((h) =>
    String(h || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_]/g, '')
  );

  const records = [];
  for (let i = 1; i < nonEmpty.length; i++) {
    const values = nonEmpty[i];
    const obj = {};
    headers.forEach((h, idx) => {
      if (!h) return;
      obj[h] = values[idx] !== undefined ? String(values[idx]).trim() : '';
    });
    records.push(obj);
  }
  return records;
}

// ── 1. Export All Courses with Pricing ───────────────────────────────────────
router.get('/admin/courses/export', requireAdminPermission('courses', 'view'), (req, res) => {
  const rawFmt = String(req.query.format || 'csv').trim().toLowerCase();
  const format = ['csv', 'xls', 'json'].includes(rawFmt) ? rawFmt : 'csv';
  const rows = buildFlatCourseRows();
  const stamp = new Date().toISOString().slice(0, 10);
  return sendSheet(res, format, `tgi_courses_with_pricing_${stamp}`, rows);
});

// ── 2. Download Upload Template for Courses with Pricing ─────────────────────
router.get('/admin/courses/template', requireAdminPermission('courses', 'view'), (req, res) => {
  const rawFmt = String(req.query.format || 'csv').trim().toLowerCase();
  const format = ['csv', 'xls', 'json'].includes(rawFmt) ? rawFmt : 'csv';
  const rows = buildTemplateSampleRows();
  return sendSheet(res, format, 'tgi_courses_upload_template', rows);
});

// ── 3. Bulk Upload / Import Courses with Pricing (CSV or JSON) ───────────────
router.post('/admin/courses/import', verifySameOriginMutation, requireAdminPermission('courses', 'create'), (req, res) => {
  const mode = req.body?.mode === 'create_only' ? 'create_only' : 'upsert';
  const dryRun = Boolean(req.body?.dry_run);
  const rawFormat = String(req.body?.format || '').trim().toLowerCase();
  const rawContent = typeof req.body?.content === 'string' ? req.body.content : '';

  if (rawContent.length > 2 * 1024 * 1024) {
    return sendErr(res, 'Upload file is too large (max 2 MB).', 413);
  }

  let parsedRows = [];
  if (Array.isArray(req.body?.rows)) {
    parsedRows = req.body.rows;
  } else if (rawFormat === 'json' || rawContent.trim().startsWith('[') || rawContent.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawContent);
      parsedRows = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.courses) ? parsed.courses : []);
    } catch {
      return sendErr(res, 'Invalid JSON format. Please check your file or use the provided JSON template.', 400);
    }
  } else if (rawContent.trim()) {
    parsedRows = parseCsvText(rawContent);
  }

  if (!parsedRows.length) {
    return sendErr(res, 'No course rows found. Make sure your file includes the header row and at least one course.', 400);
  }
  if (parsedRows.length > 500) {
    return sendErr(res, 'Too many rows in one upload (max 500 rows per import).', 400);
  }

  const errors = [];
  const groupedCourses = new Map();

  parsedRows.forEach((rawRow, idx) => {
    const lineNum = idx + 2;
    if (!rawRow || typeof rawRow !== 'object') {
      errors.push(`Row ${lineNum}: Invalid row format.`);
      return;
    }
    const title = sanitizeText(rawRow.title || rawRow.course_title || rawRow.name || '', 160).toUpperCase();
    if (!title) {
      errors.push(`Row ${lineNum}: Course "title" is required.`);
      return;
    }
    const rawSlug = sanitizeText(rawRow.slug || '', 80);
    const slug = rawSlug ? slugifyCourse(rawSlug) : slugifyCourse(title);
    const groupKey = rawRow.course_id ? `id:${rawRow.course_id}` : `slug:${slug}`;

    const rawFee = rawRow.fee_pkr ?? rawRow.price ?? rawRow.fee ?? '';
    let feePkr = 0;
    if (String(rawFee).trim() !== '') {
      const numFee = Number(String(rawFee).replace(/[, ]+/g, ''));
      if (!Number.isFinite(numFee) || numFee < 0 || numFee > 5000000) {
        errors.push(`Row ${lineNum}: Invalid "fee_pkr" value "${rawFee}".`);
        return;
      }
      feePkr = Math.round(numFee);
    }

    const catKey = normalizeCategory(rawRow.category || rawRow.category_label || 'it');
    const thumbRaw = sanitizeText(rawRow.thumbnail_url || '', 500);
    const featVidRaw = sanitizeText(rawRow.feature_video_url || '', 500);
    const polVidRaw = sanitizeText(rawRow.policy_video_url || '', 500);
    const joinVidRaw = sanitizeText(rawRow.how_to_join_video_url || '', 500);
    const benVidRaw = sanitizeText(rawRow.benefits_toc_video_url || '', 500);

    if (!groupedCourses.has(groupKey)) {
      groupedCourses.set(groupKey, {
        course_id: rawRow.course_id ? safePositiveInt(rawRow.course_id, 0) : 0,
        slug,
        title,
        title_ur: sanitizeText(rawRow.title_ur || '', 200),
        category: catKey,
        category_label: sanitizeText(rawRow.category_label || '', 80) || CATEGORY_LABELS[catKey],
        description: sanitizeText(rawRow.description || '', 800),
        target_audience: sanitizeText(rawRow.target_audience || '', 400),
        benefits: parseListCell(rawRow.benefits),
        thumbnail_url: thumbRaw ? (safeHttpOrUploadUrl(thumbRaw, 500) || '') : '',
        feature_video_url: featVidRaw ? (safeHttpOrUploadUrl(featVidRaw, 500) || '') : '',
        policy_video_url: polVidRaw ? (safeHttpOrUploadUrl(polVidRaw, 500) || '') : '',
        how_to_join_video_url: joinVidRaw ? (safeHttpOrUploadUrl(joinVidRaw, 500) || '') : '',
        benefits_toc_video_url: benVidRaw ? (safeHttpOrUploadUrl(benVidRaw, 500) || '') : '',
        rating: Math.min(5, Math.max(1, Number(rawRow.rating) || 4.8)),
        is_active: parseBoolFlag(rawRow.is_active, 1),
        online_day: parseBoolFlag(rawRow.online_day, 1),
        online_night: parseBoolFlag(rawRow.online_night, 1),
        physical_day: parseBoolFlag(rawRow.physical_day, 1),
        physical_evening: parseBoolFlag(rawRow.physical_evening, 0),
        packages: []
      });
    }

    const entry = groupedCourses.get(groupKey);
    const tierName = sanitizeText(rawRow.tier_name || rawRow.package_name || '', 80);
    if (tierName || String(rawFee).trim() !== '') {
      entry.packages.push({
        package_id: rawRow.package_id ? safePositiveInt(rawRow.package_id, 0) : 0,
        tier_name: tierName || 'Standard',
        fee_pkr: feePkr,
        duration_summary: sanitizeText(rawRow.duration_summary || '', 120) || '8 Weeks',
        description: sanitizeText(rawRow.package_description || '', 400),
        features: parseListCell(rawRow.package_features),
        is_featured: parseBoolFlag(rawRow.is_featured, 0),
        is_active: parseBoolFlag(rawRow.package_is_active, 1)
      });
    }
  });

  if (!groupedCourses.size) {
    return sendErr(res, 'No valid course rows could be parsed.', 400, errors.slice(0, 20));
  }

  let createdCourses = 0;
  let updatedCourses = 0;
  let createdPackages = 0;
  let updatedPackages = 0;
  let skippedCourses = 0;
  const preview = [];

  for (const data of groupedCourses.values()) {
    const existing = (db.courses || []).find(
      (c) =>
        (data.course_id && Number(c.id) === data.course_id) ||
        String(c.slug || '').toLowerCase() === data.slug.toLowerCase() ||
        String(c.title || '').toUpperCase() === data.title
    );

    if (existing && mode === 'create_only') {
      skippedCourses++;
      preview.push({ action: 'SKIP', title: data.title, packages_count: data.packages.length });
      continue;
    }

    if (dryRun) {
      preview.push({
        action: existing ? 'UPDATE' : 'CREATE',
        title: data.title,
        category: data.category_label,
        packages_count: data.packages.length,
        starting_fee_pkr: data.packages.length ? Math.min(...data.packages.map((p) => p.fee_pkr)) : 0
      });
      if (existing) updatedCourses++;
      else createdCourses++;
      createdPackages += data.packages.length;
      continue;
    }

    let courseObj = existing;
    if (courseObj) {
      courseObj.title = data.title;
      if (data.title_ur) courseObj.title_ur = data.title_ur;
      courseObj.category = data.category;
      courseObj.category_label = data.category_label;
      if (data.description) courseObj.description = data.description;
      if (data.target_audience) courseObj.target_audience = data.target_audience;
      if (data.benefits.length) courseObj.benefits = data.benefits;
      if (data.thumbnail_url) courseObj.thumbnail_url = data.thumbnail_url;
      if (data.feature_video_url) courseObj.feature_video_url = data.feature_video_url;
      if (data.policy_video_url) courseObj.policy_video_url = data.policy_video_url;
      if (data.how_to_join_video_url) courseObj.how_to_join_video_url = data.how_to_join_video_url;
      if (data.benefits_toc_video_url) courseObj.benefits_toc_video_url = data.benefits_toc_video_url;
      courseObj.rating = data.rating;
      courseObj.is_active = data.is_active;
      courseObj.online_day = data.online_day;
      courseObj.online_night = data.online_night;
      courseObj.physical_day = data.physical_day;
      courseObj.physical_evening = data.physical_evening;
      updatedCourses++;
    } else {
      const nextCourseId = (db.counters.course || (db.courses.length + 1));
      db.counters.course = nextCourseId + 1;
      let uniqueSlug = data.slug;
      if ((db.courses || []).some((c) => c.slug === uniqueSlug)) {
        uniqueSlug = `${data.slug}-${nextCourseId}`;
      }
      courseObj = {
        id: nextCourseId,
        slug: uniqueSlug,
        title: data.title,
        title_ur: data.title_ur,
        category: data.category,
        category_label: data.category_label,
        icon_name: data.category === 'ecommerce' ? 'storefront' : data.category === 'programming' ? 'code' : data.category === 'digital' ? 'campaign' : 'computer',
        thumbnail_url: data.thumbnail_url || db.courses[0]?.thumbnail_url || '/assets/images/course_ecommerce.jpg',
        feature_video_url: data.feature_video_url,
        policy_video_url: data.policy_video_url,
        how_to_join_video_url: data.how_to_join_video_url,
        benefits_toc_video_url: data.benefits_toc_video_url,
        description: data.description || `Practical training course in ${data.title}.`,
        description_ur: '',
        benefits: data.benefits.length ? data.benefits : ['Hands-on practical assignments', 'Verified QR certificate'],
        benefits_ur: [],
        target_audience: data.target_audience || 'Students, freelancers, and professionals.',
        target_audience_ur: '',
        seo_title: '',
        seo_description: '',
        seo_keywords: '',
        rating: data.rating,
        review_count: 1,
        show_stars: 1,
        online_day: data.online_day,
        online_night: data.online_night,
        physical_day: data.physical_day,
        physical_evening: data.physical_evening,
        is_active: data.is_active,
        sort_order: nextCourseId
      };
      db.courses.push(courseObj);
      createdCourses++;
    }

    for (const pkg of data.packages) {
      const existingPkg = (db.course_packages || []).find(
        (p) =>
          Number(p.course_id) === Number(courseObj.id) &&
          (
            (pkg.package_id && Number(p.id) === pkg.package_id) ||
            String(p.tier_name || '').trim().toLowerCase() === pkg.tier_name.toLowerCase()
          )
      );
      if (existingPkg) {
        existingPkg.tier_name = pkg.tier_name;
        existingPkg.fee_pkr = pkg.fee_pkr;
        if (pkg.duration_summary) existingPkg.duration_summary = pkg.duration_summary;
        if (pkg.description) existingPkg.description = pkg.description;
        if (pkg.features.length) existingPkg.features = pkg.features;
        existingPkg.is_featured = pkg.is_featured;
        existingPkg.is_active = pkg.is_active;
        updatedPackages++;
      } else {
        const nextPkgId = (db.counters.package || (db.course_packages.length + 1));
        db.counters.package = nextPkgId + 1;
        db.course_packages.push({
          id: nextPkgId,
          course_id: courseObj.id,
          tier_name: pkg.tier_name,
          tier_name_ur: '',
          fee_pkr: pkg.fee_pkr,
          duration_summary: pkg.duration_summary,
          description: pkg.description || 'Core syllabus and live lab access.',
          features: pkg.features.length ? pkg.features : ['Live Classes', 'Certificate Eligibility'],
          features_ur: [],
          is_featured: pkg.is_featured,
          is_active: pkg.is_active
        });
        createdPackages++;
      }
    }
    preview.push({
      action: existing ? 'UPDATE' : 'CREATE',
      title: courseObj.title,
      category: courseObj.category_label,
      packages_count: data.packages.length,
      starting_fee_pkr: data.packages.length ? Math.min(...data.packages.map((p) => p.fee_pkr)) : 0
    });
  }

  if (!dryRun) {
    appendAuditLog({
      actorId: req.user.id,
      action: 'COURSES_BULK_IMPORT',
      targetTable: 'courses',
      targetId: 0,
      details: { mode, createdCourses, updatedCourses, createdPackages, updatedPackages, skippedCourses, errorCount: errors.length },
      ipAddress: req.ip || 'unknown'
    });
    persistCmsState();
    broadcastCampaignUpdate('course:updated', { action: 'bulk_import', createdCourses, updatedCourses });
  }

  const msg = dryRun
    ? `Preview ready: ${createdCourses} new course(s), ${updatedCourses} update(s), ${skippedCourses} skipped.`
    : `Import complete: ${createdCourses} created, ${updatedCourses} updated, ${createdPackages} package(s) added, ${updatedPackages} package(s) updated.`;

  return sendOk(res, msg, {
    dry_run: dryRun,
    created_courses: createdCourses,
    updated_courses: updatedCourses,
    created_packages: createdPackages,
    updated_packages: updatedPackages,
    skipped_courses: skippedCourses,
    errors: errors.slice(0, 30),
    preview: preview.slice(0, 50)
  });
});

export default router;
