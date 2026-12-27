import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.TGI_SKIP_AUTO_LISTEN = '1';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'cms-state.json');
let hadStateBefore = false;
let stateBackup = null;

const { app, httpServer } = await import('../server.js');
const { db } = await import('../src/db.js');
const { signSessionToken, verifyMagicBytesForExt } = await import('../src/security.js');

let baseUrl = '';

describe('Static Asset Versioning, Security Headers, Health & TGIApi Contracts', () => {
  before(async () => {
    hadStateBefore = fs.existsSync(STATE_FILE);
    if (hadStateBefore) stateBackup = fs.readFileSync(STATE_FILE);
    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        const addr = httpServer.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => httpServer.close(resolve));
    if (hadStateBefore && stateBackup) {
      fs.writeFileSync(STATE_FILE, stateBackup);
    } else if (!hadStateBefore && fs.existsSync(STATE_FILE)) {
      fs.unlinkSync(STATE_FILE);
    }
  });

  test('GET /health and /ready return operational JSON responses', async () => {
    const hRes = await fetch(`${baseUrl}/health`);
    assert.equal(hRes.status, 200);
    const hJson = await hRes.json();
    assert.equal(hJson.status, 'ok');
    assert.equal(hJson.service, 'the-grapes-institute');

    const rRes = await fetch(`${baseUrl}/ready`);
    assert.equal(rRes.status, 200);
    const rJson = await rRes.json();
    assert.equal(rJson.ready, true);
    assert.ok(['JSON_FILE_STORE', 'MYSQL_AND_JSON'].includes(rJson.storage_mode));
  });

  test('HTML pages send Cache-Control: no-store and deterministic ?v= asset hashes', async () => {
    const pages = [
      '/home/Home.html',
      '/home-mobile/HomeMobile.html',
      '/admin-dashboard/AdminDashboard.html',
      '/admin-dashboard-mobile/AdminDashboardMobile.html',
      '/student-dashboard/StudentDashboard.html',
      '/agent-dashboard/AgentDashboard.html'
    ];
    for (const p of pages) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 200, `Expected 200 for ${p}`);
      const cc = res.headers.get('cache-control') || '';
      assert.match(cc, /no-store/i, `Expected no-store Cache-Control on ${p}`);
      const html = await res.text();
      assert.match(html, /\/assets\/js\/api-client\.js\?v=[a-f0-9]{8}/, `Expected hashed api-client.js on ${p}`);
      assert.match(html, /\/assets\/js\/tgi-recruitment-hero-media\.js\?v=[a-f0-9]{8}/, `Expected hashed recruitment-hero-media.js on ${p}`);
    }
  });

  test('Private upload prefix prv_ is blocked from public /uploads/ static route', async () => {
    const res = await fetch(`${baseUrl}/uploads/prv_secret_lecture.mp4`);
    assert.equal(res.status, 403);
  });

  test('All window.TGIApi.* calls in public/ exist in api-client.js including previously missing admin functions', () => {
    const apiClientPath = path.resolve(process.cwd(), 'public/assets/js/api-client.js');
    const apiSrc = fs.readFileSync(apiClientPath, 'utf8');
    const requiredMethods = [
      'adminCreatePromotion',
      'adminUpdateApiConfig',
      'adminVerifySmtp',
      'adminArchivePromotion',
      'adminRestorePromotion',
      'adminGetEmailDiagnostics',
      'getPublicHero',
      'adminGetHero',
      'getAccessibleMediaLibrary',
      'getMediaComments',
      'postMediaComment',
      'rateMediaItem',
      'adminGetRecruitmentOverview',
      'applyPublicOrStudentJob'
    ];
    for (const m of requiredMethods) {
      assert.ok(apiSrc.includes(m), `api-client.js missing method ${m}`);
    }
  });

  test('/api/v1/admin/profile supports GET, PATCH, POST, and POST + X-HTTP-Method-Override: PATCH', async () => {
    const token = signSessionToken({ uid: 1, role: 'ADMIN' });
    const origName = db.users.find((u) => u.id === 1)?.full_name || 'M Awais (Principal Admin)';

    const getRes = await fetch(`${baseUrl}/api/v1/admin/profile`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(getRes.status, 200);

    const patchRes = await fetch(`${baseUrl}/api/v1/admin/profile`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ short_bio: 'Updated via PATCH' })
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).data.profile.short_bio, 'Updated via PATCH');

    const postRes = await fetch(`${baseUrl}/api/v1/admin/profile`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ short_bio: 'Updated via POST' })
    });
    assert.equal(postRes.status, 200);
    assert.equal((await postRes.json()).data.profile.short_bio, 'Updated via POST');

    const overrideRes = await fetch(`${baseUrl}/api/v1/admin/profile`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'TGI-Portal',
        'X-HTTP-Method-Override': 'PATCH'
      },
      body: JSON.stringify({ full_name: origName, short_bio: 'Updated via header override' })
    });
    assert.equal(overrideRes.status, 200);
    assert.equal((await overrideRes.json()).data.profile.short_bio, 'Updated via header override');

    const queryOverrideRes = await fetch(`${baseUrl}/api/v1/admin/profile?_method=PATCH`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'TGI-Portal'
      },
      body: JSON.stringify({ full_name: origName, short_bio: 'Principal Administrator & Lead E-Commerce Mentor at The Grapes Institute.' })
    });
    assert.equal(queryOverrideRes.status, 200);
    assert.equal(
      (await queryOverrideRes.json()).data.profile.short_bio,
      'Principal Administrator & Lead E-Commerce Mentor at The Grapes Institute.'
    );
  });

  test('verifySameOriginMutation accepts comma-separated X-Forwarded-Host matching Origin', async () => {
    const token = signSessionToken({ uid: 1, role: 'ADMIN' });
    const res = await fetch(`${baseUrl}/api/v1/admin/profile?_method=PATCH`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Origin: 'https://thegrapesofficial.com',
        'X-Forwarded-Host': 'thegrapesofficial.com, 10.0.0.1'
      },
      body: JSON.stringify({ short_bio: 'Principal Administrator & Lead E-Commerce Mentor at The Grapes Institute.' })
    });
    assert.equal(res.status, 200);
  });

  test('PATCH /api/v1/admin/lectures/:id updates ACL fields (not shadowed by duplicate route)', async () => {
    const token = signSessionToken({ uid: 1, role: 'ADMIN' });
    const targetLecture = (db.lectures || [])[0];
    assert.ok(targetLecture, 'Expected at least one seeded lecture');
    const prevScope = targetLecture.visibility_scope || 'ENROLLED_ONLY';
    const prevAllowRating = targetLecture.allow_rating;

    const res = await fetch(`${baseUrl}/api/v1/admin/lectures/${targetLecture.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'TGI-Portal'
      },
      body: JSON.stringify({
        visibility_scope: 'ASSIGNED_ONLY',
        allow_rating: 0,
        watch_enabled: 1
      })
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.data.lecture.visibility_scope, 'ASSIGNED_ONLY');
    assert.equal(json.data.lecture.allow_rating, 0);

    // Restore original values
    const restoreRes = await fetch(`${baseUrl}/api/v1/admin/lectures/${targetLecture.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'TGI-Portal'
      },
      body: JSON.stringify({
        visibility_scope: prevScope,
        allow_rating: prevAllowRating ?? 1,
        watch_enabled: 1
      })
    });
    assert.equal(restoreRes.status, 200);
  });

  test('Announcement bar edits and site-config topbar changes reflect immediately on public endpoints with no-store', async () => {
    const token = signSessionToken({ uid: 1, role: 'ADMIN' });
    const createRes = await fetch(`${baseUrl}/api/v1/admin/announcement-bars`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({
        title: 'Test Bar',
        message: 'Initial message',
        audiences: ['ALL'],
        page_scope: 'https://thegrapesofficial.com/home/Home.html'
      })
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).data.bar;

    const editRes = await fetch(`${baseUrl}/api/v1/admin/announcement-bars/${created.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({
        title: 'Updated Bar',
        message: 'Live updated message on Home',
        bg_color: '#5C244E'
      })
    });
    assert.equal(editRes.status, 200);

    const campRes = await fetch(`${baseUrl}/api/v1/public/campaigns?page=/home/Home.html`);
    assert.equal(campRes.status, 200);
    assert.match(campRes.headers.get('cache-control') || '', /no-store/i);
    const campJson = await campRes.json();
    const matchedBar = (campJson.data?.announcement_bars || []).find((b) => b.id === created.id);
    assert.ok(matchedBar, 'Expected edited bar to appear on /home/Home.html');
    assert.equal(matchedBar.title, 'Updated Bar');
    assert.equal(matchedBar.message, 'Live updated message on Home');

    const prevNotice = db.site_config.topbar_notice_text || '';
    const cfgPatch = await fetch(`${baseUrl}/api/v1/admin/site-config`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ topbar_notice_text: 'Live Topbar Flash Notice' })
    });
    assert.equal(cfgPatch.status, 200);

    const pubCfgRes = await fetch(`${baseUrl}/api/v1/public/site-config`);
    assert.equal(pubCfgRes.status, 200);
    assert.match(pubCfgRes.headers.get('cache-control') || '', /no-store/i);
    assert.equal((await pubCfgRes.json()).data?.site_config?.topbar_notice_text, 'Live Topbar Flash Notice');

    // Clean up test bar and restore topbar_notice_text
    await fetch(`${baseUrl}/api/v1/admin/announcement-bars/${created.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}`, 'X-Requested-With': 'TGI-Portal' }
    });
    await fetch(`${baseUrl}/api/v1/admin/site-config`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ topbar_notice_text: prevNotice })
    });
  });

  test('Global geo endpoints return world countries, states, and cities without local area locks', async () => {
    const cRes = await fetch(`${baseUrl}/api/v1/geo/countries`);
    assert.equal(cRes.status, 200);
    const cJson = await cRes.json();
    assert.ok(Array.isArray(cJson.data?.countries) && cJson.data.countries.length >= 200, 'Expected full world countries list');

    const sRes = await fetch(`${baseUrl}/api/v1/geo/states?country=US`);
    assert.equal(sRes.status, 200);
    const sJson = await sRes.json();
    assert.ok(Array.isArray(sJson.data?.states) && sJson.data.states.some((s) => s.isoCode === 'CA' || s.name === 'California'));

    const cityRes = await fetch(`${baseUrl}/api/v1/geo/cities?country=US&state=CA`);
    assert.equal(cityRes.status, 200);
    const cityJson = await cityRes.json();
    assert.ok(Array.isArray(cityJson.data?.cities) && cityJson.data.cities.length > 10);
  });

  test('Admissions signup pages omit default location values and promo credit usage, and registration rejects missing location', async () => {
    for (const pg of [
      '/admissions-registration/AdmissionsRegistration.html',
      '/admissions-registration-mobile/AdmissionsRegistrationMobile.html'
    ]) {
      const res = await fetch(`${baseUrl}${pg}`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.match(html, /tgi-world-geo\.js/, `Expected tgi-world-geo.js on ${pg}`);
      assert.doesNotMatch(html, /regUseCreditsChk|regCreditSummaryBox|Apply available promo\/signup credits/i, `Signup credit usage must be hidden on ${pg}`);
      assert.doesNotMatch(html, /value=["'](Mian Channu|Punjab|Pakistan)["']/i, `Default local address values must not exist on ${pg}`);
    }

    const badRegRes = await fetch(`${baseUrl}/api/v1/admissions/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({
        role: 'STUDENT',
        doc_type: 'CNIC',
        full_name: 'Global Test Student',
        father_name: 'Test Guardian',
        dob: '2001-05-10',
        email: `global.missing.${Date.now()}@example.com`,
        phone: '+447911123456',
        whatsapp: '+447911123456',
        address: '221B Baker Street',
        city: '',
        province: '',
        country: '',
        password: 'Password123!',
        confirm_password: 'Password123!',
        terms_accepted: true,
        doc_number: `99999-${String(Date.now()).slice(-7)}-1`,
        course_id: 1
      })
    });
    assert.equal(badRegRes.status, 400);
    const badJson = await badRegRes.json();
    assert.ok(badJson.field_errors?.country, 'Expected validation error for missing country');
    assert.ok(badJson.field_errors?.province, 'Expected validation error for missing province/state');
    assert.ok(badJson.field_errors?.city, 'Expected validation error for missing city');
  });

  test('Admin can customize, add, remove, and toggle Admission Help Desk and public site-config reflects it', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const prevDesk = structuredClone(db.site_config.admission_help_desk);

    const patchRes = await fetch(`${baseUrl}/api/v1/admin/site-config`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({
        admission_help_desk: {
          enabled: true,
          title: 'Global Admissions Desk',
          subtitle: '24/7 Support Worldwide',
          items: [
            { id: 'hd-1', label: 'UK Desk', value: '+44 20 7946 0958', note: 'WhatsApp' },
            { id: 'hd-2', label: 'Email Support', value: 'admissions@thegrapesofficial.com', note: 'Fast Reply' }
          ]
        }
      })
    });
    assert.equal(patchRes.status, 200);

    const pubRes1 = await fetch(`${baseUrl}/api/v1/public/site-config`);
    assert.equal(pubRes1.status, 200);
    const pubDesk1 = (await pubRes1.json()).data?.site_config?.admission_help_desk;
    assert.equal(pubDesk1.title, 'Global Admissions Desk');
    assert.equal(pubDesk1.items.length, 2);
    assert.equal(pubDesk1.items[1].value, 'admissions@thegrapesofficial.com');

    // Remove item & disable
    const patchRes2 = await fetch(`${baseUrl}/api/v1/admin/site-config`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({
        admission_help_desk: {
          enabled: false,
          title: 'Global Admissions Desk',
          subtitle: '',
          items: [{ id: 'hd-1', label: 'UK Desk', value: '+44 20 7946 0958', note: '' }]
        }
      })
    });
    assert.equal(patchRes2.status, 200);
    const pubDesk2 = (await (await fetch(`${baseUrl}/api/v1/public/site-config`)).json()).data?.site_config?.admission_help_desk;
    assert.equal(pubDesk2.enabled, false);
    assert.equal(pubDesk2.items.length, 1);

    // Restore original desk
    await fetch(`${baseUrl}/api/v1/admin/site-config`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ admission_help_desk: prevDesk })
    });
  });

  test('Agent commissions on courses & packages are shown ONLY to authenticated AGENT users and hidden when logged out or STUDENT', async () => {
    const anonRes = await fetch(`${baseUrl}/api/v1/courses`);
    assert.equal(anonRes.status, 200);
    const anonJson = await anonRes.json();
    assert.equal(anonJson.data.viewer_role, 'PUBLIC');
    assert.equal(anonJson.data.agent_commission_summary, undefined);
    assert.ok(anonJson.data.courses.every((c) => (c.packages || []).every((p) => !p.agent_commission)));

    const stuToken = signSessionToken({ uid: 4, role: 'STUDENT' });
    const stuRes = await fetch(`${baseUrl}/api/v1/courses`, {
      headers: { Authorization: `Bearer ${stuToken}` }
    });
    assert.equal(stuRes.status, 200);
    const stuJson = await stuRes.json();
    assert.equal(stuJson.data.viewer_role, 'STUDENT');
    assert.equal(stuJson.data.agent_commission_summary, undefined);
    assert.ok(stuJson.data.courses.every((c) => (c.packages || []).every((p) => !p.agent_commission)));

    const agtToken = signSessionToken({ uid: 3, role: 'AGENT' });
    const agtRes = await fetch(`${baseUrl}/api/v1/courses`, {
      headers: { Authorization: `Bearer ${agtToken}` }
    });
    assert.equal(agtRes.status, 200);
    const agtJson = await agtRes.json();
    assert.equal(agtJson.data.viewer_role, 'AGENT');
    assert.ok(agtJson.data.agent_commission_summary && typeof agtJson.data.agent_commission_summary.commission_pct === 'number');
    assert.ok(agtJson.data.courses.some((c) => (c.packages || []).some((p) => p.agent_commission && typeof p.agent_commission.total_est_pkr === 'number')));

    const agtDashRes = await fetch(`${baseUrl}/api/v1/agent/dashboard`, {
      headers: { Authorization: `Bearer ${agtToken}` }
    });
    assert.equal(agtDashRes.status, 200);
    const agtDash = await agtDashRes.json();
    assert.ok(Array.isArray(agtDash.data?.course_package_commissions) && agtDash.data.course_package_commissions.length > 0);
  });

  test('Course video widget hides gracefully when no videos are configured on a course', async () => {
    const courseVideoSrc = fs.readFileSync(path.resolve(process.cwd(), 'public/assets/js/course-video.js'), 'utf8');
    assert.match(courseVideoSrc, /if\s*\(!availableKinds\.length\)\s*\{\s*return null;/);
  });

  test('OTP verification is removed from signup forms and registration succeeds without OTP even on hosted domain', async () => {
    for (const pg of [
      '/admissions-registration/AdmissionsRegistration.html',
      '/admissions-registration-mobile/AdmissionsRegistrationMobile.html'
    ]) {
      const res = await fetch(`${baseUrl}${pg}`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.doesNotMatch(html, /signupOtpCodeInput|sendSignupOtpBtn|verifySignupOtpBtn|signupOtpChannelSelect/i, `OTP UI must be removed from ${pg}`);
    }

    const uniq = Date.now();
    const okRegRes = await fetch(`${baseUrl}/api/v1/admissions/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'TGI-Portal',
        Host: 'thegrapesofficial.com'
      },
      body: JSON.stringify({
        role: 'STUDENT',
        doc_type: 'CNIC',
        full_name: 'No OTP Test Student',
        father_name: 'Test Guardian',
        dob: '2001-05-10',
        email: `nootp.${uniq}@example.com`,
        phone: `+447911${String(uniq).slice(-6)}`,
        whatsapp: `+447911${String(uniq).slice(-6)}`,
        address: '221B Baker Street',
        city: 'London',
        province: 'England',
        country: 'United Kingdom',
        password: 'Password123!',
        confirm_password: 'Password123!',
        terms_accepted: true,
        doc_number: `88888-${String(uniq).slice(-7)}-1`,
        course_id: 1
      })
    });
    assert.equal(okRegRes.status, 201);
    const okJson = await okRegRes.json();
    assert.equal(okJson.success, true);
  });

  test('SMTP settings accept clear_smtp_pass, expose matching diagnostics fields, and report exact missing fields', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const prevSmtp = structuredClone(db.email_settings);

    try {
      const clearRes = await fetch(`${baseUrl}/api/v1/admin/email-settings`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({
          provider: 'CUSTOM_SMTP',
          smtp_host: '',
          smtp_user: 'test@thegrapesofficial.com',
          clear_smtp_pass: true
        })
      });
      assert.equal(clearRes.status, 200);
      const clearJson = await clearRes.json();
      assert.equal(clearJson.data.password_status, 'CLEARED');

      const verifyRes = await fetch(`${baseUrl}/api/v1/admin/email-settings/test-connection`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' }
      });
      assert.equal(verifyRes.status, 400);
      const verifyJson = await verifyRes.json();
      assert.match(verifyJson.message, /SMTP Host/);
      assert.match(verifyJson.message, /Password\/App Password/);

      const diagRes = await fetch(`${baseUrl}/api/v1/admin/email-settings/diagnostics`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(diagRes.status, 200);
      const diag = (await diagRes.json()).data;
      assert.ok('encryption_status' in diag);
      assert.ok('has_smtp_pass' in diag);
      assert.ok('decryption_ok' in diag);
      assert.ok('health_code' in diag);
    } finally {
      db.email_settings = prevSmtp;
    }
  });

  test('Public pages have zero Mian Channu tags and include scannable mobile app QR code in Hero sections', async () => {
    const appDriveUrl = 'https://drive.google.com/file/d/1VdsKPFg-wdrKIsqBuDTnVPQxRfcoPFXI/view?usp=sharing';
    for (const pg of ['/home/Home.html', '/home-mobile/HomeMobile.html']) {
      const res = await fetch(`${baseUrl}${pg}`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.doesNotMatch(html, /mian[- _]?channu|میاں چنوں/i, `Unexpected Mian Channu tag on ${pg}`);
      assert.ok(html.includes('/assets/images/mobile-app-qr.png'), `Expected QR code image on ${pg}`);
      assert.ok(html.includes(appDriveUrl), `Expected mobile app Google Drive URL on ${pg}`);
    }

    const qrRes = await fetch(`${baseUrl}/assets/images/mobile-app-qr.png`);
    assert.equal(qrRes.status, 200);
    assert.match(qrRes.headers.get('content-type') || '', /image\/png/);
  });

  test('Mobile App QR Manager API supports get, update, generate, remove QR image, and disable card', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const prevQr = structuredClone(db.site_config.mobile_app_qr);
    const createdFiles = [];

    try {
      const getRes = await fetch(`${baseUrl}/api/v1/admin/mobile-app-qr`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(getRes.status, 200);
      const getJson = await getRes.json();
      assert.ok(getJson.data?.mobile_app_qr);

      // Update metadata
      const patchRes = await fetch(`${baseUrl}/api/v1/admin/mobile-app-qr`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'TGI-Portal'
        },
        body: JSON.stringify({
          title: 'Get Android App',
          button_label: 'Install APK',
          apk_url: 'https://example.com/app-v2.apk'
        })
      });
      assert.equal(patchRes.status, 200);
      const patchJson = await patchRes.json();
      assert.equal(patchJson.data.mobile_app_qr.title, 'Get Android App');
      assert.equal(patchJson.data.mobile_app_qr.button_label, 'Install APK');

      // Generate fresh QR code
      const genRes = await fetch(`${baseUrl}/api/v1/admin/mobile-app-qr/generate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'TGI-Portal'
        },
        body: JSON.stringify({ apk_url: 'https://example.com/app-v2.apk' })
      });
      assert.equal(genRes.status, 200);
      const genJson = await genRes.json();
      assert.match(genJson.data.mobile_app_qr.qr_image_url, /^\/uploads\/qr_mobile_app_\d+\.png$/);
      createdFiles.push(path.basename(genJson.data.mobile_app_qr.qr_image_url));

      // Remove only QR image
      const rmImgRes = await fetch(`${baseUrl}/api/v1/admin/mobile-app-qr/qr-image`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
      });
      assert.equal(rmImgRes.status, 200);
      assert.equal((await rmImgRes.json()).data.mobile_app_qr.qr_image_url, '');

      // Disable / remove entire card
      const rmCardRes = await fetch(`${baseUrl}/api/v1/admin/mobile-app-qr`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
      });
      assert.equal(rmCardRes.status, 200);
      assert.equal((await rmCardRes.json()).data.mobile_app_qr.enabled, false);
    } finally {
      const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
      for (const f of createdFiles) {
        const p = path.join(uploadsDir, f);
        if (fs.existsSync(p)) {
          try { fs.unlinkSync(p); } catch {}
        }
      }
      db.site_config.mobile_app_qr = prevQr;
    }
  });

  test('Website File Manager enforces Super Admin access, blocks secrets/traversal, validates JSON, and supports backup/restore', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const stuToken = signSessionToken({ uid: 4, role: 'STUDENT' });

    // Unauthenticated rejected
    const anonList = await fetch(`${baseUrl}/api/v1/admin/files/list`);
    assert.equal(anonList.status, 401);

    // Non-admin rejected
    const stuList = await fetch(`${baseUrl}/api/v1/admin/files/list`, {
      headers: { Authorization: `Bearer ${stuToken}` }
    });
    assert.equal(stuList.status, 403);

    // Traversal and secret paths blocked
    for (const badPath of ['../package.json', '.env', 'node_modules', 'data/file_manager_backups']) {
      const badRes = await fetch(`${baseUrl}/api/v1/admin/files/list?path=${encodeURIComponent(badPath)}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(badRes.status, 403, `Expected 403 for blocked path: ${badPath}`);
    }

    // Create -> Read -> Reject invalid JSON -> Write valid JSON (creates backup) -> Restore -> Delete
    const tmpName = `_tgi_fm_test_${Date.now()}.json`;
    const tmpRel = `public/assets/${tmpName}`;
    try {
      const createRes = await fetch(`${baseUrl}/api/v1/admin/files/create`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'TGI-Portal'
        },
        body: JSON.stringify({ parent_path: 'public/assets', name: tmpName, type: 'file', content: '{"v":1}' })
      });
      assert.equal(createRes.status, 201);

      const readRes = await fetch(`${baseUrl}/api/v1/admin/files/read?path=${encodeURIComponent(tmpRel)}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(readRes.status, 200);
      assert.equal((await readRes.json()).data.content, '{"v":1}');

      // Invalid JSON must be aborted without corrupting file
      const badWrite = await fetch(`${baseUrl}/api/v1/admin/files/write`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'TGI-Portal'
        },
        body: JSON.stringify({ path: tmpRel, content: '{broken json' })
      });
      assert.equal(badWrite.status, 400);
      const badWriteJson = await badWrite.json();
      assert.ok(badWriteJson.errors.includes('INVALID_JSON'));

      // Valid JSON write creates backup
      const okWrite = await fetch(`${baseUrl}/api/v1/admin/files/write`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'TGI-Portal'
        },
        body: JSON.stringify({ path: tmpRel, content: '{"v":2}' })
      });
      assert.equal(okWrite.status, 200);
      const okWriteJson = await okWrite.json();
      assert.ok(okWriteJson.data.backups.length >= 1);

      // Restore original v1 from backup
      const backupId = okWriteJson.data.backups[0].backup_id;
      const restoreRes = await fetch(`${baseUrl}/api/v1/admin/files/restore`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'TGI-Portal'
        },
        body: JSON.stringify({ path: tmpRel, backup_id: backupId })
      });
      assert.equal(restoreRes.status, 200);
      assert.equal((await restoreRes.json()).data.content, '{"v":1}');

      // Core system file deletion blocked
      const coreDel = await fetch(`${baseUrl}/api/v1/admin/files?path=server.js`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
      });
      assert.equal(coreDel.status, 403);
    } finally {
      // Cleanup temp file and any backup directory created for it
      await fetch(`${baseUrl}/api/v1/admin/files?path=${encodeURIComponent(tmpRel)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
      });
      const absTmp = path.resolve(process.cwd(), tmpRel);
      if (fs.existsSync(absTmp)) {
        try { fs.unlinkSync(absTmp); } catch {}
      }
      const keyHash = crypto.createHash('sha256').update(tmpRel).digest('hex').slice(0, 10);
      const bkDir = path.resolve(process.cwd(), 'data', 'file_manager_backups', keyHash);
      if (fs.existsSync(bkDir)) {
        try { fs.rmSync(bkDir, { recursive: true, force: true }); } catch {}
      }
    }
  });

  test('Hero Slider exposes live courses preview, QR config, and add/remove course promotion slides', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const homeRes = await fetch(`${baseUrl}/home/Home.html`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes('data-hero-slide-img="1"'), 'Home hero banner must isolate slide img from QR card');

    const firstCourseId = db.courses?.[0]?.id;
    assert.ok(firstCourseId, 'Expected at least one course');
    const prevFeatured = Array.isArray(db.site_config.hero_settings?.featured_course_ids)
      ? [...db.site_config.hero_settings.featured_course_ids]
      : null;

    try {
      const addPromo = await fetch(`${baseUrl}/api/v1/admin/hero/course-promotions/${firstCourseId}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
      });
      assert.equal(addPromo.status, 200);

      const pubRes = await fetch(`${baseUrl}/api/v1/public/hero`);
      assert.equal(pubRes.status, 200);
      const pubData = (await pubRes.json()).data;
      assert.ok(Array.isArray(pubData.courses_preview));
      assert.ok(Array.isArray(pubData.course_promo_slides));
      assert.ok(pubData.mobile_app_qr && typeof pubData.mobile_app_qr === 'object');
      assert.equal(typeof pubData.settings?.show_qr_in_slider, 'boolean');
      assert.ok(pubData.course_promo_slides.some((s) => Number(s.course_id) === Number(firstCourseId)));

      const rmPromo = await fetch(`${baseUrl}/api/v1/admin/hero/course-promotions/${firstCourseId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
      });
      assert.equal(rmPromo.status, 200);
    } finally {
      if (db.site_config.hero_settings) {
        if (prevFeatured === null) {
          delete db.site_config.hero_settings.featured_course_ids;
        } else {
          db.site_config.hero_settings.featured_course_ids = prevFeatured;
        }
      }
    }
  });

  test('Signup and Home pages replace course dropdown listboxes with e-commerce thumbnail cart selector and multi-course checkout', async () => {
    for (const pg of [
      '/admissions-registration/AdmissionsRegistration.html',
      '/admissions-registration-mobile/AdmissionsRegistrationMobile.html'
    ]) {
      const res = await fetch(`${baseUrl}${pg}`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.doesNotMatch(html, /id=["']regCourseSelect["']|id=["']regPackageSelect["']/, `Old course listbox must be removed from ${pg}`);
      assert.ok(html.includes('id="signupCourseStorefrontMount"'), `Expected thumbnail storefront mount on ${pg}`);
      assert.ok(html.includes('id="regCartSummaryMount"'), `Expected cart order summary mount on ${pg}`);
      assert.ok(html.includes('tgi-course-cart.js'), `Expected shared cart script injected on ${pg}`);
      assert.ok(
        html.indexOf('</form>') > 0 && html.indexOf('</form>') < html.indexOf('id="signupCourseStorefrontMount"'),
        `Suggested courses must appear BELOW the registration form on ${pg}`
      );
    }

    for (const hp of ['/home/Home.html', '/home-mobile/HomeMobile.html']) {
      const res = await fetch(`${baseUrl}${hp}`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('data-tgi-cart-btn="1"'), `Expected header Cart button on ${hp}`);
      assert.ok(html.includes('tgi-course-cart.js'), `Expected shared cart script injected on ${hp}`);
    }

    // Multi-course cart registration ignores client-sent fake fee_pkr and computes real total server-side
    const c1 = db.courses?.[0];
    const c2 = db.courses?.[1];
    assert.ok(c1 && c2, 'Expected at least 2 courses for multi-course cart test');
    const p1 = db.course_packages.find((p) => p.course_id === c1.id && p.is_active) || db.course_packages.find((p) => p.course_id === c1.id);
    const p2 = db.course_packages.find((p) => p.course_id === c2.id && p.is_active) || db.course_packages.find((p) => p.course_id === c2.id);
    assert.ok(p1 && p2, 'Expected packages for both courses');

    const uniq = Date.now();
    const regRes = await fetch(`${baseUrl}/api/v1/admissions/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'TGI-Portal',
        Host: 'thegrapesofficial.com'
      },
      body: JSON.stringify({
        role: 'STUDENT',
        doc_type: 'CNIC',
        full_name: 'Cart Checkout Student',
        father_name: 'Cart Guardian',
        dob: '2000-08-15',
        email: `cart.${uniq}@example.com`,
        phone: `+447922${String(uniq).slice(-6)}`,
        whatsapp: `+447922${String(uniq).slice(-6)}`,
        address: '100 Market Street',
        city: 'Toronto',
        province: 'Ontario',
        country: 'Canada',
        password: 'Password123!',
        confirm_password: 'Password123!',
        terms_accepted: true,
        doc_number: `77777-${String(uniq).slice(-7)}-2`,
        course_selections: [
          { course_id: c1.id, package_id: p1.id, study_mode: 'ONLINE', shift_slot: 'DAY', fee_pkr: 1 },
          { course_id: c2.id, package_id: p2.id, study_mode: 'PHYSICAL', shift_slot: 'EVENING', fee_pkr: 1 }
        ]
      })
    });
    assert.equal(regRes.status, 201);
    const regJson = await regRes.json();
    assert.equal(regJson.data.selected_courses.length, 2);
    const expectedTotal = Number(p1.fee_pkr) + Number(p2.fee_pkr);
    assert.equal(regJson.data.credit_summary.service_fee_pkr, expectedTotal, 'Server must compute real total ignoring spoofed client fee_pkr');
  });

  test('Admin Master CRUD API enforces RBAC, hides sensitive fields, supports full lifecycle, and injects Admin modules', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const stuToken = signSessionToken({ uid: 4, role: 'STUDENT' });

    // Unauthenticated & non-admin blocked
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/crud/schema`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/crud/schema`, {
      headers: { Authorization: `Bearer ${stuToken}` }
    })).status, 403);

    // Schema lists allowed collections and excludes immutable/security tables
    const schemaRes = await fetch(`${baseUrl}/api/v1/admin/crud/schema`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(schemaRes.status, 200);
    const cols = (await schemaRes.json()).data.collections;
    const keys = cols.map((c) => c.key);
    assert.ok(keys.includes('users') && keys.includes('courses') && keys.includes('enrollments'));
    assert.ok(!keys.includes('audit_logs') && !keys.includes('api_keys') && !keys.includes('password_resets'));

    // Users CRUD lifecycle (create -> read -> update -> block self-delete -> delete)
    const uniq = Date.now();
    const createUserRes = await fetch(`${baseUrl}/api/v1/admin/crud/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({
        full_name: 'CRUD Test User',
        email: `crud.${uniq}@example.com`,
        role: 'STUDENT',
        status: 'ACTIVE',
        new_password: 'Password123!'
      })
    });
    assert.equal(createUserRes.status, 201);
    const createdUser = (await createUserRes.json()).data.record;
    assert.equal(createdUser.password_hash, undefined, 'password_hash must never be returned');

    const getRes = await fetch(`${baseUrl}/api/v1/admin/crud/users/${createdUser.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(getRes.status, 200);
    assert.equal((await getRes.json()).data.record.password_hash, undefined);

    const patchRes = await fetch(`${baseUrl}/api/v1/admin/crud/users/${createdUser.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ full_name: 'CRUD Updated User', status: 'SUSPENDED' })
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).data.record.full_name, 'CRUD Updated User');

    // Self-delete must be blocked
    const selfDel = await fetch(`${baseUrl}/api/v1/admin/crud/users/1`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
    });
    assert.equal(selfDel.status, 400);

    // Clean delete newly created user
    const delUser = await fetch(`${baseUrl}/api/v1/admin/users/${createdUser.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
    });
    assert.equal(delUser.status, 200);
    assert.ok(!db.users.some((u) => Number(u.id) === Number(createdUser.id)));

    // Non-user record lifecycle (contact_inquiries)
    const mkInq = await fetch(`${baseUrl}/api/v1/admin/crud/contact_inquiries`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ full_name: 'Test Lead', email: 'lead@example.com', subject: 'Hello', status: 'NEW' })
    });
    assert.equal(mkInq.status, 201);
    const inqId = (await mkInq.json()).data.record.id;
    const updInq = await fetch(`${baseUrl}/api/v1/admin/crud/contact_inquiries/${inqId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ status: 'REPLIED' })
    });
    assert.equal(updInq.status, 200);
    const delInq = await fetch(`${baseUrl}/api/v1/admin/crud/contact_inquiries/${inqId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
    });
    assert.equal(delInq.status, 200);

    // Admin dashboards auto-inject CRUD, Courses IO, and Menu Badges scripts
    for (const admPage of ['/admin-dashboard/AdminDashboard.html', '/admin-dashboard-mobile/AdminDashboardMobile.html']) {
      const r = await fetch(`${baseUrl}${admPage}`);
      assert.equal(r.status, 200);
      const html = await r.text();
      assert.ok(html.includes('tgi-admin-crud-manager.js'), `${admPage} must include tgi-admin-crud-manager.js`);
      assert.ok(html.includes('tgi-admin-courses-io.js'), `${admPage} must include tgi-admin-courses-io.js`);
      assert.ok(html.includes('tgi-admin-menu-badges.js'), `${admPage} must include tgi-admin-menu-badges.js`);
    }
  });

  test('Courses Export, Upload Template, and Bulk Upload with Pricing work end-to-end', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const stuToken = signSessionToken({ uid: 4, role: 'STUDENT' });

    // Security check
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/courses/export`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/courses/export`, {
      headers: { Authorization: `Bearer ${stuToken}` }
    })).status, 403);

    // Export CSV & JSON
    const expCsv = await fetch(`${baseUrl}/api/v1/admin/courses/export?format=csv`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(expCsv.status, 200);
    const csvText = await expCsv.text();
    assert.ok(csvText.includes('tier_name') && csvText.includes('fee_pkr'));

    const expJson = await fetch(`${baseUrl}/api/v1/admin/courses/export?format=json`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(expJson.status, 200);
    assert.ok(Array.isArray((await expJson.json()).courses));

    // Template CSV
    const tplRes = await fetch(`${baseUrl}/api/v1/admin/courses/template?format=csv`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(tplRes.status, 200);
    const tplText = await tplRes.text();
    assert.ok(tplText.includes('AI AUTOMATION MASTERY'));

    // Dry-run preview then real import of a unique test course with 2 pricing tiers
    const slug = `bulk-test-${Date.now()}`;
    const sampleCsv = [
      'slug,title,category,description,tier_name,fee_pkr,duration_summary,is_featured',
      `${slug},BULK TEST COURSE,digital,Testing bulk upload,Foundation,9500,4 Weeks,0`,
      `${slug},BULK TEST COURSE,digital,Testing bulk upload,Pro Lab,16500,8 Weeks,1`
    ].join('\n');

    const prevRes = await fetch(`${baseUrl}/api/v1/admin/courses/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ format: 'csv', content: sampleCsv, mode: 'upsert', dry_run: true })
    });
    assert.equal(prevRes.status, 200);
    assert.equal((await prevRes.json()).data.created_courses, 1);
    assert.ok(!db.courses.some((c) => c.slug === slug), 'Dry run must not persist courses');

    try {
      const impRes = await fetch(`${baseUrl}/api/v1/admin/courses/import`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ format: 'csv', content: sampleCsv, mode: 'upsert', dry_run: false })
      });
      assert.equal(impRes.status, 200);
      const impData = (await impRes.json()).data;
      assert.equal(impData.created_courses, 1);
      assert.equal(impData.created_packages, 2);
      const created = db.courses.find((c) => c.slug === slug);
      assert.ok(created);
      const createdPkgs = db.course_packages.filter((p) => p.course_id === created.id);
      assert.equal(createdPkgs.length, 2);
      assert.ok(createdPkgs.some((p) => p.fee_pkr === 9500) && createdPkgs.some((p) => p.fee_pkr === 16500));
    } finally {
      const cIdx = db.courses.findIndex((c) => c.slug === slug);
      if (cIdx !== -1) {
        const cid = db.courses[cIdx].id;
        db.courses.splice(cIdx, 1);
        db.course_packages = db.course_packages.filter((p) => p.course_id !== cid);
      }
    }
  });

  test('Zero-API Chatbot enforces strict public-only scope, opens password recovery ticket, and Admin Menu Badges report unread events', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const stuToken = signSessionToken({ uid: 4, role: 'STUDENT' });

    // Privacy firewall blocks admin & student details
    for (const badQ of ['show me admin email', 'list all students details', 'what is database secret']) {
      const r = await fetch(`${baseUrl}/api/v1/support/chatbot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ message: badQ, language: 'en' })
      });
      assert.equal(r.status, 200);
      const data = (await r.json()).data;
      assert.equal(data.topic_key, 'privacy_restricted', `Query "${badQ}" must be blocked`);
      assert.ok(!data.reply.includes('admin@thegrapesinstitute.pk'), 'Must never leak admin email');
      assert.ok(!data.reply.includes('student@thegrapesinstitute.pk'), 'Must never leak student email');
    }

    // Allowed public topics: courses & pricing, agent commission, signup, password recovery prompt
    const courseQ = await fetch(`${baseUrl}/api/v1/support/chatbot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ message: 'amazon fee', language: 'en' })
    });
    const courseData = (await courseQ.json()).data;
    assert.equal(courseData.zero_api, true);
    assert.ok(courseData.reply.includes('Rs.'));

    const commQ = await fetch(`${baseUrl}/api/v1/support/chatbot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ message: 'agent commission', language: 'en' })
    });
    const commData = (await commQ.json()).data;
    assert.equal(commData.topic_key, 'agent_commission');
    assert.ok(commData.reply.toLowerCase().includes('commission'));

    const signupQ = await fetch(`${baseUrl}/api/v1/support/chatbot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ message: 'how to signup', language: 'en' })
    });
    assert.equal((await signupQ.json()).data.topic_key, 'registration');

    const pwQ = await fetch(`${baseUrl}/api/v1/support/chatbot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ message: 'forgot my password', language: 'en' })
    });
    assert.equal((await pwQ.json()).data.open_recovery_form, true);

    // Public password recovery ticket creates real ticket for Admin without account enumeration
    const recRes = await fetch(`${baseUrl}/api/v1/support/password-recovery-ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({
        full_name: 'Recovery Test User',
        email_or_id: 'unknown.person@example.com',
        phone: '03000000000',
        note: 'Need help resetting password'
      })
    });
    assert.equal(recRes.status, 201);
    const tktCode = (await recRes.json()).data.ticket_code;
    assert.ok(tktCode && tktCode.startsWith('PWR-'));

    try {
      // Admin menu badges RBAC & live count
      assert.equal((await fetch(`${baseUrl}/api/v1/admin/menu-badges`)).status, 401);
      assert.equal((await fetch(`${baseUrl}/api/v1/admin/menu-badges`, {
        headers: { Authorization: `Bearer ${stuToken}` }
      })).status, 403);
      const badgeRes = await fetch(`${baseUrl}/api/v1/admin/menu-badges`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(badgeRes.status, 200);
      const bData = (await badgeRes.json()).data;
      assert.ok(bData.counts.tickets >= 1, 'Expected open password recovery ticket counted in tickets badge');
      assert.equal(typeof bData.counts.verifications, 'number');
      assert.equal(typeof bData.counts.payments, 'number');
      assert.equal(typeof bData.counts.dashboard, 'number');
    } finally {
      db.support_tickets = db.support_tickets.filter((t) => t.ticket_code !== tktCode);
      db.notifications = db.notifications.filter((n) => !String(n.title || '').includes(tktCode));
    }
  });

  test('Master CRUD covers 80+ collections, global search, and Super Admin settings editor without exposing secrets', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const stuToken = signSessionToken({ uid: 4, role: 'STUDENT' });

    const schemaRes = await fetch(`${baseUrl}/api/v1/admin/crud/schema`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(schemaRes.status, 200);
    const cols = (await schemaRes.json()).data.collections;
    const keys = cols.map((c) => c.key);
    assert.ok(keys.length >= 80, `Expected >= 80 editable collections, got ${keys.length}`);
    for (const requiredKey of ['teacher_appeals', 'wallet_ledger', 'chat_messages', 'admin_roles', 'service_subscriptions', 'backup_history']) {
      assert.ok(keys.includes(requiredKey), `Expected ${requiredKey} in Master CRUD schema`);
    }
    for (const excludedKey of ['audit_logs', 'api_keys', 'password_resets', 'otp_challenges', 'refresh_tokens', 'schema_migrations']) {
      assert.ok(!keys.includes(excludedKey), `Security/immutable table ${excludedKey} must remain excluded`);
    }

    // Global search across collections
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/crud/global-search?q=amazon`)).status, 401);
    const gsRes = await fetch(`${baseUrl}/api/v1/admin/crud/global-search?q=amazon`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(gsRes.status, 200);
    const gsData = await gsRes.json();
    assert.ok(Array.isArray(gsData.data.matches) && gsData.data.matches.length >= 1, 'Global search should find Amazon records');

    // Settings editor RBAC + secret stripping + save/restore
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/crud-settings`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/crud-settings`, {
      headers: { Authorization: `Bearer ${stuToken}` }
    })).status, 403);

    const setRes = await fetch(`${baseUrl}/api/v1/admin/crud-settings`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(setRes.status, 200);
    const sections = (await setRes.json()).data.sections;
    const secKeys = sections.map((s) => s.key);
    assert.ok(secKeys.includes('system_settings') && secKeys.includes('site_config'));
    assert.ok(!secKeys.includes('otp_settings') && !secKeys.includes('email_settings'));
    for (const sec of sections) {
      for (const k of Object.keys(sec.entries || {})) {
        assert.doesNotMatch(k, /(pass|secret|token|api_key|private|encrypt|salt|hash|smtp_pass)/i, `Secret key leaked in ${sec.key}: ${k}`);
      }
    }

    const sysSec = sections.find((s) => s.key === 'system_settings');
    const testKey = '_tgi_crud_setting_test';
    const hadPrev = db.system_settings.has(testKey);
    const prevVal = db.system_settings.get(testKey);
    assert.ok(sysSec);
    try {
      const patchSet = await fetch(`${baseUrl}/api/v1/admin/crud-settings/system_settings`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ entries: { [testKey]: 'verified_ok', api_secret_ignored: 'should_not_save' } })
      });
      assert.equal(patchSet.status, 200);
      assert.equal(db.system_settings.get(testKey), 'verified_ok');
      assert.equal(db.system_settings.has('api_secret_ignored'), false);
    } finally {
      if (hadPrev) db.system_settings.set(testKey, prevVal);
      else db.system_settings.delete(testKey);
    }
  });

  test('OTP settings are disabled across API and UI, and selected courses with thumbnails appear above signup form', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const stuToken = signSessionToken({ uid: 4, role: 'STUDENT' });

    // Disabled OTP endpoints return 410 Gone
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/otp-settings`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    })).status, 410);
    assert.equal((await fetch(`${baseUrl}/api/v1/auth/signup-otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ channel: 'EMAIL', email: 'test@example.com' })
    })).status, 410);
    assert.equal((await fetch(`${baseUrl}/api/v1/auth/verify-2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ challenge_id: 'none', code: '123456' })
    })).status, 410);
    assert.equal((await fetch(`${baseUrl}/api/v1/auth/two-factor`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${stuToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({ enabled: true, channel: 'EMAIL' })
    })).status, 410);

    // Public site config reports OTP disabled
    const cfgRes = await fetch(`${baseUrl}/api/v1/public/site-config`);
    assert.equal(cfgRes.status, 200);
    const otpPolicy = (await cfgRes.json()).data.otp_policy;
    assert.equal(otpPolicy.student_registration, false);
    assert.equal(otpPolicy.agent_registration, false);
    assert.equal(otpPolicy.login, false);

    // Dashboards, login, and signup pages contain zero OTP settings UI controls
    for (const pg of [
      '/student-dashboard/StudentDashboard.html',
      '/student-dashboard-mobile/StudentDashboardMobile.html',
      '/agent-dashboard/AgentDashboard.html',
      '/agent-dashboard-mobile/AgentDashboardMobile.html',
      '/admin-dashboard/AdminDashboard.html',
      '/login/Login.html',
      '/login-mobile/LoginMobile.html',
      '/admissions-registration/AdmissionsRegistration.html',
      '/admissions-registration-mobile/AdmissionsRegistrationMobile.html'
    ]) {
      const html = await (await fetch(`${baseUrl}${pg}`)).text();
      assert.doesNotMatch(html, /id=["'](regEnable2faChk|twoFactorStepBox|twoFactorToggleChk)["']/, `Found removed OTP/2FA control in ${pg}`);
    }

    // Both Desktop and Mobile signup pages place selected courses ABOVE <form> and other courses BELOW </form>
    for (const pg of [
      '/admissions-registration/AdmissionsRegistration.html',
      '/admissions-registration-mobile/AdmissionsRegistrationMobile.html'
    ]) {
      const html = await (await fetch(`${baseUrl}${pg}`)).text();
      const cartIdx = html.indexOf('id="regCartSummaryMount"');
      const formStartIdx = html.indexOf('<form id="regForm"');
      const formEndIdx = html.indexOf('</form>', formStartIdx);
      const otherCoursesIdx = html.indexOf('id="signupCourseStorefrontMount"');
      assert.ok(cartIdx > 0 && formStartIdx > 0 && formEndIdx > formStartIdx && otherCoursesIdx > 0);
      assert.ok(cartIdx < formStartIdx, `Selected courses cart MUST be ABOVE signup form on ${pg}`);
      assert.ok(otherCoursesIdx > formEndIdx, `Other courses catalog MUST be BELOW signup form on ${pg}`);
    }

    // Selected courses cart script renders thumbnails inside mountCheckoutCartSummary
    const cartJs = await (await fetch(`${baseUrl}/assets/js/tgi-course-cart.js`)).text();
    const summaryStart = cartJs.indexOf('function mountCheckoutCartSummary');
    assert.ok(summaryStart > 0);
    const summaryBody = cartJs.slice(summaryStart, summaryStart + 4500);
    assert.ok(summaryBody.includes('createCourseThumb('), 'mountCheckoutCartSummary must render course thumbnails');
  });

  test('Agent signup replaces dropdown listbox with selectable offer cards with thumbnails above and below form', async () => {
    const cfgRes = await fetch(`${baseUrl}/api/v1/public/site-config`);
    assert.equal(cfgRes.status, 200);
    const tps = (await cfgRes.json()).data.target_packages || [];
    assert.ok(tps.length >= 3, 'Expected at least 3 active Agent offers');
    for (const tp of tps) {
      assert.ok(tp.thumbnail_url, `Agent offer ${tp.name} must expose thumbnail_url`);
      if (String(tp.thumbnail_url).startsWith('/assets/images/agent-offer-')) {
        const imgRes = await fetch(`${baseUrl}${tp.thumbnail_url}`);
        assert.equal(imgRes.status, 200, `Offer thumbnail must load: ${tp.thumbnail_url}`);
      }
    }

    for (const pg of [
      '/admissions-registration/AdmissionsRegistration.html',
      '/admissions-registration-mobile/AdmissionsRegistrationMobile.html'
    ]) {
      const html = await (await fetch(`${baseUrl}${pg}`)).text();
      assert.doesNotMatch(html, /<select[^>]*id=["']regAgentTargetSelect["']/i, `Old Agent dropdown listbox must be replaced on ${pg}`);
      assert.ok(html.includes('tgi-agent-offers.js'), `Expected tgi-agent-offers.js loaded on ${pg}`);
      const selOfferIdx = html.indexOf('id="regAgentSelectedOfferMount"');
      const formStartIdx = html.indexOf('<form id="regForm"');
      const formEndIdx = html.indexOf('</form>', formStartIdx);
      const gridIdx = html.indexOf('id="agentOffersGridMount"');
      assert.ok(selOfferIdx > 0 && formStartIdx > 0 && formEndIdx > formStartIdx && gridIdx > 0);
      assert.ok(selOfferIdx < formStartIdx, `Selected Agent offer MUST appear ABOVE signup form on ${pg}`);
      assert.ok(gridIdx > formEndIdx, `Selectable Agent offers grid MUST appear BELOW signup form on ${pg}`);
    }
  });

  test('Admin can change password and email even when ADMIN_PASSCODE is set, and favicon/title apply dynamically', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const adminUser = db.users.find((u) => Number(u.id) === 1);
    const prevEnvPass = process.env.ADMIN_PASSCODE;
    const prevEmail = adminUser.email;
    const prevPassHash = adminUser.password_hash;
    const prevChangedFlag = adminUser.password_changed_via_dashboard;
    const prevFav = db.site_config.favicon_url;
    const prevTitle = db.site_config.brand_title;
    const prevSeoTitle = db.site_config.seo_meta_title;

    process.env.ADMIN_PASSCODE = 'HostPass!2026';
    try {
      const profGet = await fetch(`${baseUrl}/api/v1/admin/profile`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(profGet.status, 200);
      const profData = (await profGet.json()).data;
      assert.equal(profData.env_password_locked, false);
      assert.ok(profData.password_source);

      // Wrong current password must return 401
      const badUpd = await fetch(`${baseUrl}/api/v1/admin/profile`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ current_password: 'wrong-password', new_password: 'NewAdminPass!2026' })
      });
      assert.equal(badUpd.status, 401);

      // Valid host passcode updates password and email
      const newEmail = `admin-updated-${Date.now()}@example.com`;
      const goodUpd = await fetch(`${baseUrl}/api/v1/admin/profile`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({
          full_name: adminUser.full_name,
          email: newEmail,
          current_password: 'HostPass!2026',
          new_password: 'NewAdminPass!2026'
        })
      });
      assert.equal(goodUpd.status, 200);
      assert.equal(adminUser.email, newEmail);
      assert.equal(adminUser.password_changed_via_dashboard, true);

      // Login succeeds with the new dashboard password
      const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ identifier: newEmail, password: 'NewAdminPass!2026' })
      });
      assert.equal(loginRes.status, 200);

      // Favicon & Title update reflects in server-rendered HTML
      const iconUrl = '/uploads/custom-icon-test.ico';
      const scRes = await fetch(`${baseUrl}/api/v1/admin/site-config`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({
          favicon_url: iconUrl,
          brand_title: 'TGI Brand Test',
          seo_meta_title: 'TGI Dynamic Title Test'
        })
      });
      assert.equal(scRes.status, 200);

      const homeHtml = await (await fetch(`${baseUrl}/home/Home.html`)).text();
      assert.ok(homeHtml.includes(iconUrl), '/home/Home.html must inject dynamic favicon_url');
      assert.ok(homeHtml.includes('TGI Dynamic Title Test'), '/home/Home.html must inject dynamic seo_meta_title');
      const loginHtml = await (await fetch(`${baseUrl}/login/Login.html`)).text();
      assert.ok(loginHtml.includes(iconUrl), '/login/Login.html must inject dynamic favicon_url');
      assert.ok(loginHtml.includes('TGI Brand Test'), '/login/Login.html must inject dynamic brand_title');

      // .ico magic byte validation accepts valid ICO header and rejects HTML
      const validIco = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10]);
      const fakeIco = Buffer.from('<svg><script>alert(1)</script></svg>');
      assert.equal(verifyMagicBytesForExt('.ico', validIco).valid, true);
      assert.equal(verifyMagicBytesForExt('.ico', fakeIco).valid, false);
    } finally {
      if (prevEnvPass === undefined) delete process.env.ADMIN_PASSCODE;
      else process.env.ADMIN_PASSCODE = prevEnvPass;
      adminUser.email = prevEmail;
      adminUser.password_hash = prevPassHash;
      adminUser.password_changed_via_dashboard = prevChangedFlag;
      db.site_config.favicon_url = prevFav;
      db.site_config.brand_title = prevTitle;
      db.site_config.seo_meta_title = prevSeoTitle;
    }
  });

  test('Admin dashboard includes Users CRUD manager, WooCommerce-style course listing, icon/title editor, and dual helping video controls', async () => {
    const html = await (await fetch(`${baseUrl}/admin-dashboard/AdminDashboard.html`)).text();
    for (const token of [
      'tgi-admin-users-crud.js',
      'tgi-admin-course-catalog.js',
      'saveSiteIconTitleBtn',
      'cmsFaviconFile',
      'admProfConfirmPass',
      'editCourseJoinVideoUrl',
      'editCourseBenefitsVideoUrl'
    ]) {
      assert.ok(html.includes(token), `AdminDashboard.html missing ${token}`);
    }
    assert.equal((await fetch(`${baseUrl}/assets/js/tgi-admin-users-crud.js`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/assets/js/tgi-admin-course-catalog.js`)).status, 200);
  });

  test('Signup strictly requires agreement, routes course-less signups to Dashboard and course signups to Checkout, and omits duplicate cart header button', async () => {
    for (const pg of [
      '/admissions-registration/AdmissionsRegistration.html',
      '/admissions-registration-mobile/AdmissionsRegistrationMobile.html'
    ]) {
      const html = await (await fetch(`${baseUrl}${pg}`)).text();
      assert.doesNotMatch(html, /id=["'](regHeaderCartBtn|mobRegCartBtn)["']/, `Duplicate header cart button must be removed on ${pg}`);
    }

    const basePayload = {
      role: 'STUDENT',
      doc_type: 'CNIC',
      full_name: 'Validation Check User',
      father_name: 'Guardian Name',
      gender: 'Male',
      dob: '2001-05-10',
      email: `valcheck-${Date.now()}@example.com`,
      phone: '03001112233',
      whatsapp: '03001112233',
      address: 'Street 1, Block A',
      city: 'Lahore',
      province: 'Punjab',
      country: 'Pakistan',
      password: 'SafePassword123',
      confirm_password: 'SafePassword123',
      doc_number: `35202-${String(Date.now()).slice(-7)}-1`,
      terms_accepted: false,
      course_selections: []
    };

    const failTerms = await fetch(`${baseUrl}/api/v1/admissions/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify(basePayload)
    });
    assert.equal(failTerms.status, 400);
    const failJson = await failTerms.json();
    assert.ok(failJson.field_errors?.terms_accepted, 'Missing terms_accepted must return field error');

    const createdEmails = [];
    try {
      // Signup with NO course -> Dashboard redirect + session cookie works on read-only dashboard
      const noCourseEmail = `nocourse-${Date.now()}@example.com`;
      createdEmails.push(noCourseEmail);
      const uniqA = String(Date.now()).slice(-7);
      const okDash = await fetch(`${baseUrl}/api/v1/admissions/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({
          ...basePayload,
          email: noCourseEmail,
          phone: `0301${uniqA}`,
          whatsapp: `0301${uniqA}`,
          doc_number: `35201-${uniqA}-3`,
          terms_accepted: true,
          course_selections: []
        })
      });
      assert.equal(okDash.status, 201);
      const setCookie = okDash.headers.get('set-cookie') || '';
      const dashJson = await okDash.json();
      assert.equal(dashJson.data.redirect_target, 'dashboard');
      assert.equal(dashJson.data.has_selected_courses, false);
      assert.ok(setCookie.includes('tgi_session='), 'Expected pending session cookie');

      const cookiePair = setCookie.split(';')[0];
      assert.equal((await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: cookiePair } })).status, 200);
      assert.equal((await fetch(`${baseUrl}/api/v1/student/dashboard`, { headers: { Cookie: cookiePair } })).status, 200);
      assert.equal((await fetch(`${baseUrl}/api/v1/admin/profile`, { headers: { Cookie: cookiePair } })).status, 401);

      // Signup WITH course selection -> Checkout redirect
      const withCourseEmail = `withcourse-${Date.now()}@example.com`;
      const uniqB = String(Date.now() + 7).slice(-7);
      createdEmails.push(withCourseEmail);
      const okCheckout = await fetch(`${baseUrl}/api/v1/admissions/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({
          ...basePayload,
          email: withCourseEmail,
          phone: `0302${uniqB}`,
          whatsapp: `0302${uniqB}`,
          doc_number: `35203-${uniqB}-5`,
          terms_accepted: true,
          course_selections: [{ course_id: 1 }]
        })
      });
      assert.equal(okCheckout.status, 201);
      const coJson = await okCheckout.json();
      assert.equal(coJson.data.redirect_target, 'checkout');
      assert.equal(coJson.data.has_selected_courses, true);
    } finally {
      const removedIds = new Set(db.users.filter((u) => createdEmails.includes(u.email)).map((u) => u.id));
      db.users = db.users.filter((u) => !removedIds.has(u.id));
      db.enrollments = db.enrollments.filter((e) => !removedIds.has(e.student_id));
      db.notifications = db.notifications.filter((n) => !removedIds.has(n.user_id));
    }
  });

  test('Course helping videos persist and Agent-only exact per-tier PKR commissions are computed server-side', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const stuToken = signSessionToken({ uid: 4, role: 'STUDENT' });
    const agentUser = db.users.find((u) => u.role === 'AGENT' && u.status === 'ACTIVE');
    assert.ok(agentUser, 'Expected seeded active agent');
    const agentToken = signSessionToken({ uid: agentUser.id, role: 'AGENT' });

    const course = db.courses[0];
    const prevJoin = course.how_to_join_video_url;
    const prevBen = course.benefits_toc_video_url;
    try {
      const upd = await fetch(`${baseUrl}/api/v1/admin/courses/${course.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({
          how_to_join_video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          benefits_toc_video_url: '/uploads/benefits_demo.mp4'
        })
      });
      assert.equal(upd.status, 200);

      // Public/Student course list exposes videos but hides agent commission
      const pubCourses = (await (await fetch(`${baseUrl}/api/v1/courses`, {
        headers: { Authorization: `Bearer ${stuToken}` }
      })).json()).data.courses;
      const pubMatch = pubCourses.find((c) => Number(c.id) === Number(course.id));
      assert.equal(pubMatch.how_to_join_video_url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
      assert.equal(pubMatch.benefits_toc_video_url, '/uploads/benefits_demo.mp4');
      assert.equal(pubMatch.packages[0].agent_commission, undefined);

      // Signed-in Agent sees exact per-tier PKR commission
      const agtCourses = (await (await fetch(`${baseUrl}/api/v1/courses`, {
        headers: { Authorization: `Bearer ${agentToken}` }
      })).json()).data.courses;
      const agtMatch = agtCourses.find((c) => Number(c.id) === Number(course.id));
      for (const pkg of agtMatch.packages) {
        assert.ok(pkg.agent_commission, 'Agent must receive per-tier commission');
        const expected = Math.round((Number(pkg.fee_pkr) * Number(pkg.agent_commission.commission_pct)) / 100);
        assert.equal(Number(pkg.agent_commission.fee_commission_pkr), expected);
      }
    } finally {
      course.how_to_join_video_url = prevJoin;
      course.benefits_toc_video_url = prevBen;
    }

    // Add-to-cart outside signup immediately redirects to checkout
    const cartJs = await (await fetch(`${baseUrl}/assets/js/tgi-course-cart.js`)).text();
    assert.ok(cartJs.includes('isOnSignupPage') && cartJs.includes('getCheckoutUrl(cid, resolvedPkgId)'));
  });

  test('Production Coupon & Promo Code system enforces course rules, % clamp, role isolation, bulk/duplicate, safe CSV export, and multi-page widgets', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const stuToken = signSessionToken({ uid: 4, role: 'STUDENT' });
    const code = `TESTCPN${String(Date.now()).slice(-6)}`;
    const createdIds = [];

    try {
      // Percent > 100 must clamp safely to 100%
      const createRes = await fetch(`${baseUrl}/api/v1/admin/promotions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({
          promo_code: code,
          title: '=HYPERLINK("bad") Test Coupon',
          promo_type: 'COURSE_DISCOUNT',
          discount_kind: 'PERCENT',
          discount_value: 150,
          min_spend_pkr: 1000,
          eligible_role: 'STUDENT',
          applicable_course_ids: [1],
          excluded_course_ids: [2],
          per_user_limit: 2,
          usage_limit: 10
        })
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()).data.promotion;
      createdIds.push(created.id);
      assert.equal(created.discount_value, 100, 'Percentage discount must clamp to 100');

      // Course inclusion & exclusion checks on evaluate
      const okEval = await fetch(`${baseUrl}/api/v1/promotions/evaluate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ promo_code: code, amount_pkr: 10000, course_id: 1 })
      });
      assert.equal(okEval.status, 200);
      assert.equal((await okEval.json()).data.net_payable_pkr, 0);

      const wrongCourseEval = await fetch(`${baseUrl}/api/v1/promotions/evaluate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ promo_code: code, amount_pkr: 10000, course_id: 2 })
      });
      assert.equal(wrongCourseEval.status, 400);

      // Duplicate coupon creates paused copy with unique code
      const dupRes = await fetch(`${baseUrl}/api/v1/admin/promotions/${created.id}/duplicate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: '{}'
      });
      assert.equal(dupRes.status, 201);
      const dup = (await dupRes.json()).data.promotion;
      createdIds.push(dup.id);
      assert.equal(dup.is_active, 0);
      assert.ok(dup.promo_code.startsWith(`${code}-COPY`));

      // Bulk pause + reset usage
      const bulkRes = await fetch(`${baseUrl}/api/v1/admin/promotions/bulk`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ action: 'PAUSE', ids: createdIds })
      });
      assert.equal(bulkRes.status, 200);
      assert.equal((await bulkRes.json()).data.affected, createdIds.length);

      // Safe CSV export neutralizes leading formula character '='
      const expRes = await fetch(`${baseUrl}/api/v1/admin/promotions/export?format=csv`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.equal(expRes.status, 200);
      const csv = await expRes.text();
      assert.ok(csv.includes(`"'=HYPERLINK`), 'CSV export must guard formula prefixes');

      // Agent-only coupon stays blocked from students
      const agtCode = `AGTONLY${String(Date.now()).slice(-5)}`;
      const agtCreate = await fetch(`${baseUrl}/api/v1/admin/promotions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ promo_code: agtCode, title: 'Agent Only', promo_type: 'AGENT_BONUS', discount_kind: 'FIXED_PKR', discount_value: 500, eligible_role: 'AGENT' })
      });
      const agtPromo = (await agtCreate.json()).data.promotion;
      createdIds.push(agtPromo.id);
      const stuBlocked = await fetch(`${baseUrl}/api/v1/promotions/evaluate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${stuToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ promo_code: agtCode, amount_pkr: 10000 })
      });
      assert.equal(stuBlocked.status, 403);

      // Admin & portal pages auto-inject coupon modules and master prompt doc exists
      const admHtml = await (await fetch(`${baseUrl}/admin-dashboard/AdminDashboard.html`)).text();
      assert.ok(admHtml.includes('tgi-admin-coupons.js'));
      const coHtml = await (await fetch(`${baseUrl}/fee-checkout/FeeCheckout.html`)).text();
      assert.ok(coHtml.includes('tgi-coupon-widget.js'));
      const regHtml = await (await fetch(`${baseUrl}/admissions-registration/AdmissionsRegistration.html`)).text();
      assert.ok(regHtml.includes('tgi-coupon-widget.js'));
      assert.ok(fs.existsSync(path.resolve(process.cwd(), 'docs/COUPON_MASTER_PROMPT.md')));
    } finally {
      const rmSet = new Set(createdIds.map(Number));
      db.promotions = db.promotions.filter((p) => !rmSet.has(Number(p.id)));
    }
  });

  test('Login pages hide hosted-domain/demo banners and bootstrap-status omits internal hostname and non-admin emails', async () => {
    for (const pg of ['/login/Login.html', '/login-mobile/LoginMobile.html']) {
      const html = await (await fetch(`${baseUrl}${pg}`)).text();
      assert.ok(!html.includes('securityModeBanner'), `${pg} must not contain securityModeBanner`);
      assert.ok(!html.includes('Hosted Domain'), `${pg} must not show Hosted Domain text`);
    }
    const apiClient = await (await fetch(`${baseUrl}/assets/js/api-client.js`)).text();
    assert.ok(!apiClient.includes('Hosted Domain ('));
    assert.ok(!apiClient.includes('Other Unclaimed Preview Accounts'));

    const bsRes = await fetch(`${baseUrl}/api/v1/auth/bootstrap-status`);
    assert.equal(bsRes.status, 200);
    const bs = (await bsRes.json()).data;
    assert.equal(bs.claimable_accounts, undefined, 'Must not expose non-admin unclaimed accounts publicly');
    assert.equal(bs.security?.hostname, undefined, 'Must not expose internal hostname publicly');
  });

  test('Agent free default, 2nd same-identity credit fee, Admin policies/offers/tabs CRUD, and public Apply for Credits work end-to-end', async () => {
    const adminToken = signSessionToken({ uid: 1, role: 'ADMIN' });
    const stuToken = signSessionToken({ uid: 4, role: 'STUDENT' });

    // RBAC protection on admin policy endpoints
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/policies`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/v1/admin/policies`, {
      headers: { Authorization: `Bearer ${stuToken}` }
    })).status, 403);

    // Public credits info + ApplyCredits page + Admin Offers/Policies JS injection
    const pubInfoRes = await fetch(`${baseUrl}/api/v1/credits/public-info`);
    assert.equal(pubInfoRes.status, 200);
    const pubInfo = (await pubInfoRes.json()).data;
    assert.ok(pubInfo.credit_rate_pkr > 0);
    assert.ok(Array.isArray(pubInfo.payment_methods));

    const acPage = await fetch(`${baseUrl}/apply-credits/ApplyCredits.html`);
    assert.equal(acPage.status, 200);
    assert.ok((await acPage.text()).includes('Apply for Account Credits'));

    const admHtml = await (await fetch(`${baseUrl}/admin-dashboard/AdminDashboard.html`)).text();
    assert.ok(admHtml.includes('tgi-admin-offers-policies.js'));

    // Public Apply for Credits enforces server-computed credit math (ignores client credits) & rejects duplicate TID
    const uniqueTid = `PUB-TID-${Date.now()}`;
    const validMethodId = pubInfo.payment_methods[0]?.id || 1;
    const applyRes = await fetch(`${baseUrl}/api/v1/credits/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({
        applicant_name: 'Outside Applicant',
        email_or_id: 'does-not-exist-test@example.com',
        phone: '03001112233',
        amount_pkr: 1000,
        credits_delta: 999999,
        credits: 999999,
        payment_method_id: validMethodId,
        tx_reference: uniqueTid
      })
    });
    assert.equal(applyRes.status, 201);
    const applied = (await applyRes.json()).data;
    assert.equal(applied.credits_requested, Math.floor(1000 / pubInfo.credit_rate_pkr), 'Server must compute credits from amount_pkr');
    assert.equal(applied.status, 'PENDING');

    const dupApply = await fetch(`${baseUrl}/api/v1/credits/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
      body: JSON.stringify({
        applicant_name: 'Outside Applicant',
        email_or_id: 'does-not-exist-test@example.com',
        amount_pkr: 500,
        payment_method_id: validMethodId,
        tx_reference: uniqueTid
      })
    });
    assert.equal(dupApply.status, 409, 'Duplicate transaction reference must be rejected');

    // Update policy & ensure 1st Agent signup = FREE, 2nd same-identity requires Credits
    const savedFee = db.system_settings.get('agent_second_account_credit_fee');
    const savedFree = db.system_settings.get('agent_default_signup_free');
    const savedAllow = db.system_settings.get('allow_same_identity_second_account');
    const testCnic = `36103-${String(Date.now()).slice(-7)}-1`;
    const createdUserIds = [];
    let createdPkgId = null;
    let dupPkgId = null;
    try {
      const patchPol = await fetch(`${baseUrl}/api/v1/admin/policies`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({
          agent_default_signup_free: true,
          allow_same_identity_second_account: true,
          agent_second_account_credit_fee: 50
        })
      });
      assert.equal(patchPol.status, 200);
      assert.equal((await patchPol.json()).data.agent_second_account_credit_fee, 50);

      // 1st Agent signup with this CNIC is FREE
      const email1 = `agt1-${Date.now()}@example.com`;
      const reg1 = await fetch(`${baseUrl}/api/v1/admissions/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({
          role: 'AGENT',
          doc_type: 'CNIC',
          doc_number: testCnic,
          full_name: 'First Free Agent',
          father_name: 'Test Father',
          gender: 'Male',
          dob: '1995-01-01',
          email: email1,
          phone: '03001234561',
          whatsapp: '03001234561',
          address: 'Main Road',
          city: 'Lahore',
          province: 'Punjab',
          country: 'Pakistan',
          password: 'StrongPassword123',
          confirm_password: 'StrongPassword123',
          terms_accepted: true,
          photo_name: 'photo.jpg',
          front_name: 'front.jpg',
          back_name: 'back.jpg'
        })
      });
      assert.equal(reg1.status, 201);
      const reg1Data = (await reg1.json()).data;
      createdUserIds.push(reg1Data.application_id);
      assert.equal(reg1Data.identity_account_number, 1);
      assert.equal(reg1Data.second_account_credits_charged, 0);
      assert.equal(reg1Data.credit_summary.service_fee_pkr, 0);

      // 2nd Agent signup with same CNIC & NO payer must return 402
      const email2 = `agt2-${Date.now()}@example.com`;
      const reg2Payload = {
        role: 'AGENT',
        doc_type: 'CNIC',
        doc_number: testCnic,
        full_name: 'Second Paid Agent',
        father_name: 'Test Father',
        gender: 'Male',
        dob: '1995-01-01',
        email: email2,
        phone: '03001234562',
        whatsapp: '03001234562',
        address: 'Main Road',
        city: 'Lahore',
        province: 'Punjab',
        country: 'Pakistan',
        password: 'StrongPassword123',
        confirm_password: 'StrongPassword123',
        terms_accepted: true,
        photo_name: 'photo.jpg',
        front_name: 'front.jpg',
        back_name: 'back.jpg'
      };
      const reg2NoCredit = await fetch(`${baseUrl}/api/v1/admissions/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify(reg2Payload)
      });
      assert.equal(reg2NoCredit.status, 402);
      assert.equal((await reg2NoCredit.json()).data.requires_credits, true);

      // Wrong payer password must return 401
      const reg2BadPw = await fetch(`${baseUrl}/api/v1/admissions/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ ...reg2Payload, payer_identifier: email1, payer_password: 'WrongPassword!' })
      });
      assert.equal(reg2BadPw.status, 401);

      // Admin grants 120 credits + custom offer to 1st Agent
      const grantRes = await fetch(`${baseUrl}/api/v1/admin/offers/grant`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({
          user_id: reg1Data.application_id,
          offer_title: 'Welcome Credit Bonus',
          credit_delta: 120,
          custom_commission_pct: 12,
          offer_message: 'Enjoy bonus credits for your agency.'
        })
      });
      assert.equal(grantRes.status, 201);
      assert.equal((await grantRes.json()).data.credit_balance, 120);

      // Now 2nd Agent signup with valid payer succeeds and atomically debits 50 credits (leaving 70)
      const reg2Paid = await fetch(`${baseUrl}/api/v1/admissions/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ ...reg2Payload, payer_identifier: email1, payer_password: 'StrongPassword123' })
      });
      assert.equal(reg2Paid.status, 201);
      const reg2Data = (await reg2Paid.json()).data;
      createdUserIds.push(reg2Data.application_id);
      assert.equal(reg2Data.identity_account_number, 2);
      assert.equal(reg2Data.second_account_credits_charged, 50);
      const payerAfter = db.users.find((u) => u.id === reg1Data.application_id);
      assert.equal(payerAfter.credit_balance, 70);

      // Target package CRUD + duplicate
      const mkPkg = await fetch(`${baseUrl}/api/v1/admin/target-packages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' },
        body: JSON.stringify({ name: 'Test Free Plan', badge: 'FREE', is_free: true, is_default: false, min_admissions: 0, base_salary_pkr: 0, commission_pct: 10 })
      });
      assert.equal(mkPkg.status, 201);
      createdPkgId = (await mkPkg.json()).data.id;

      const dupPkg = await fetch(`${baseUrl}/api/v1/admin/target-packages/${createdPkgId}/duplicate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json', 'X-Requested-With': 'TGI-Portal' }
      });
      assert.equal(dupPkg.status, 201);
      dupPkgId = (await dupPkg.json()).data.id;

      assert.equal((await fetch(`${baseUrl}/api/v1/admin/target-packages/${dupPkgId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
      })).status, 200);
      dupPkgId = null;

      assert.equal((await fetch(`${baseUrl}/api/v1/admin/target-packages/${createdPkgId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'TGI-Portal' }
      })).status, 200);
      createdPkgId = null;
    } finally {
      if (savedFee !== undefined) db.system_settings.set('agent_second_account_credit_fee', savedFee);
      if (savedFree !== undefined) db.system_settings.set('agent_default_signup_free', savedFree);
      if (savedAllow !== undefined) db.system_settings.set('allow_same_identity_second_account', savedAllow);
      db.transactions = db.transactions.filter((t) => t.id !== applied.request_id);
      if (createdUserIds.length) {
        const uidSet = new Set(createdUserIds);
        db.users = db.users.filter((u) => !uidSet.has(u.id));
        db.identity_documents = db.identity_documents.filter((d) => !uidSet.has(d.user_id));
        db.agent_profiles = db.agent_profiles.filter((p) => !uidSet.has(p.user_id));
      }
      if (createdPkgId) db.target_packages = db.target_packages.filter((p) => p.id !== createdPkgId);
      if (dupPkgId) db.target_packages = db.target_packages.filter((p) => p.id !== dupPkgId);
    }
  });
});



