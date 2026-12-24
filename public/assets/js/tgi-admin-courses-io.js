/* The Grapes Institute — Admin Courses Export, Upload Template & Bulk Import with Pricing */
(() => {
  'use strict';

  function waitForControlCenter(cb, retries = 50) {
    if (window.TGIAdminControl && window.TGIApi) return cb(window.TGIAdminControl);
    if (retries <= 0) return;
    setTimeout(() => waitForControlCenter(cb, retries - 1), 100);
  }

  function initCoursesImportExport(ctrl) {
    const { el, showToast } = ctrl;
    const panel = document.getElementById('admin-panel-pricing');
    if (!panel || document.getElementById('tgiCoursesIoCard')) return;

    const card = el('div', 'bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 sm:p-5 flex flex-col gap-4');
    card.id = 'tgiCoursesIoCard';

    const header = el('div', 'flex flex-wrap items-start justify-between gap-3');
    const titleWrap = el('div', 'flex flex-col gap-0.5');
    titleWrap.appendChild(el('h2', 'font-title text-title-md text-light-on-surface font-semibold', 'Export Courses, Download Template & Bulk Upload with Pricing'));
    titleWrap.appendChild(el('p', 'text-[12px] text-light-on-surface-variant', 'Export all courses and pricing tiers to CSV/Excel/JSON, download a ready-to-edit template, preview changes, and upload courses with multiple pricing packages in one click.'));
    header.appendChild(titleWrap);
    card.appendChild(header);

    const grid = el('div', 'grid grid-cols-1 lg:grid-cols-2 gap-4');

    // Left: Export & Template Downloads
    const dlBox = el('div', 'p-3.5 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-3');
    dlBox.appendChild(el('div', 'text-[12px] font-bold uppercase tracking-wider text-light-on-surface', '1. Export Courses & Download Template'));

    const exportGroup = el('div', 'flex flex-col gap-1.5');
    exportGroup.appendChild(el('div', 'text-[12px] font-semibold text-light-on-surface', 'Export Current Courses (with Pricing Tiers)'));
    const exportRow = el('div', 'flex flex-wrap gap-2');
    const makeDlLink = (label, href, cls) => {
      const a = el('a', cls, label);
      a.href = href;
      a.setAttribute('download', '');
      return a;
    };
    exportRow.append(
      makeDlLink('Export CSV', '/api/v1/admin/courses/export?format=csv', 'px-3 py-1.5 rounded bg-light-primary text-white font-label text-[12px] font-semibold hover:opacity-95'),
      makeDlLink('Export Excel (.xls)', '/api/v1/admin/courses/export?format=xls', 'px-3 py-1.5 rounded bg-light-secondary text-white font-label text-[12px] font-semibold hover:opacity-95'),
      makeDlLink('Export JSON', '/api/v1/admin/courses/export?format=json', 'px-3 py-1.5 rounded border border-light-primary text-light-primary bg-white font-label text-[12px] font-semibold hover:bg-white/70')
    );
    exportGroup.appendChild(exportRow);

    const tplGroup = el('div', 'flex flex-col gap-1.5 pt-2 border-t border-light-outline-variant/60');
    tplGroup.appendChild(el('div', 'text-[12px] font-semibold text-light-on-surface', 'Download Blank Upload Template (with Sample Pricing Rows)'));
    const tplRow = el('div', 'flex flex-wrap gap-2');
    tplRow.append(
      makeDlLink('CSV Template', '/api/v1/admin/courses/template?format=csv', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px] font-semibold hover:bg-light-surface-container-low'),
      makeDlLink('Excel (.xls) Template', '/api/v1/admin/courses/template?format=xls', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px] font-semibold hover:bg-light-surface-container-low'),
      makeDlLink('JSON Template', '/api/v1/admin/courses/template?format=json', 'px-3 py-1.5 rounded border border-light-outline-variant bg-white text-light-on-surface font-label text-[12px] font-semibold hover:bg-light-surface-container-low')
    );
    tplGroup.appendChild(tplRow);
    tplGroup.appendChild(el('p', 'text-[11px] text-light-on-surface-variant', 'Tip: Put multiple rows with the same course "slug" or "title" and different "tier_name" + "fee_pkr" to attach multiple pricing packages to one course. Separate multiple benefits or features with "|".'));

    dlBox.append(exportGroup, tplGroup);

    // Right: Upload Courses with Pricing
    const upBox = el('div', 'p-3.5 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-3');
    upBox.appendChild(el('div', 'text-[12px] font-bold uppercase tracking-wider text-light-on-surface', '2. Upload Courses File (CSV or JSON)'));

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.csv,.json,text/csv,application/json';
    fileInput.className = 'text-[12px] bg-white p-2 rounded border border-light-outline-variant';

    const modeLabel = el('label', 'flex flex-col gap-1 text-[11px] font-semibold text-light-on-surface-variant');
    modeLabel.appendChild(document.createTextNode('Import Mode'));
    const modeSel = document.createElement('select');
    modeSel.className = 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white text-[12px] text-light-on-surface font-normal';
    const optUpsert = document.createElement('option');
    optUpsert.value = 'upsert';
    optUpsert.textContent = 'Update existing courses & add new ones (Recommended)';
    const optCreate = document.createElement('option');
    optCreate.value = 'create_only';
    optCreate.textContent = 'Add new courses only (Skip existing)';
    modeSel.append(optUpsert, optCreate);
    modeLabel.appendChild(modeSel);

    const btnRow = el('div', 'flex flex-wrap gap-2');
    const previewBtn = el('button', 'px-3.5 py-2 rounded border border-light-primary text-light-primary bg-white font-label text-[12px] font-semibold hover:bg-light-surface-container-low', 'Preview Upload');
    previewBtn.type = 'button';
    const importBtn = el('button', 'px-4 py-2 rounded bg-light-primary text-white font-label text-[12px] font-semibold hover:opacity-95', 'Upload & Import Courses');
    importBtn.type = 'button';
    btnRow.append(previewBtn, importBtn);

    const resultBox = el('div', 'hidden p-3 rounded border text-[12px] flex flex-col gap-2');
    upBox.append(fileInput, modeLabel, btnRow, resultBox);

    grid.append(dlBox, upBox);
    card.appendChild(grid);

    async function readSelectedFile() {
      const file = fileInput.files?.[0];
      if (!file) throw new Error('Choose a .csv or .json courses file first.');
      const ext = file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv';
      const content = await file.text();
      if (!content.trim()) throw new Error('The selected file is empty.');
      return { format: ext, content, name: file.name };
    }

    function renderResult(data, message, isError = false) {
      resultBox.textContent = '';
      resultBox.classList.remove('hidden');
      resultBox.className = isError
        ? 'p-3 rounded border border-light-error bg-light-error-container text-light-on-error-container text-[12px] flex flex-col gap-2'
        : 'p-3 rounded border border-success bg-success-container text-on-success-container text-[12px] flex flex-col gap-2';

      resultBox.appendChild(el('div', 'font-semibold', message));

      const errs = Array.isArray(data?.errors) ? data.errors : [];
      if (errs.length) {
        const errList = el('ul', 'list-disc pl-4 text-[11px] flex flex-col gap-0.5');
        for (const e of errs.slice(0, 8)) errList.appendChild(el('li', '', e));
        resultBox.appendChild(errList);
      }

      const preview = Array.isArray(data?.preview) ? data.preview : [];
      if (preview.length) {
        const tblWrap = el('div', 'overflow-x-auto max-h-44 rounded border border-light-outline-variant bg-white text-light-on-surface');
        const tbl = el('table', 'w-full text-left border-collapse text-[11px]');
        const th = el('tr', 'bg-[#FAF9F6] border-b border-light-outline-variant');
        ['Action', 'Course Title', 'Category', 'Packages', 'From Fee (PKR)'].forEach((h) => th.appendChild(el('th', 'px-2 py-1 font-semibold', h)));
        const thead = document.createElement('thead');
        thead.appendChild(th);
        const tbody = document.createElement('tbody');
        tbody.className = 'divide-y divide-light-outline-variant/60';
        for (const item of preview.slice(0, 20)) {
          const tr = document.createElement('tr');
          tr.append(
            el('td', 'px-2 py-1 font-mono font-semibold', item.action || ''),
            el('td', 'px-2 py-1', item.title || ''),
            el('td', 'px-2 py-1', item.category || ''),
            el('td', 'px-2 py-1 font-mono tabular-nums', String(item.packages_count ?? 0)),
            el('td', 'px-2 py-1 font-mono tabular-nums', item.starting_fee_pkr ? `Rs. ${Number(item.starting_fee_pkr).toLocaleString()}` : '—')
          );
          tbody.appendChild(tr);
        }
        tbl.append(thead, tbody);
        tblWrap.appendChild(tbl);
        resultBox.appendChild(tblWrap);
      }
    }

    async function runImport(dryRun) {
      const btn = dryRun ? previewBtn : importBtn;
      const origLabel = btn.textContent;
      try {
        const fileData = await readSelectedFile();
        btn.disabled = true;
        btn.textContent = dryRun ? 'Checking...' : 'Importing...';
        const out = await window.TGIApi.adminImportCourses({
          format: fileData.format,
          content: fileData.content,
          mode: modeSel.value,
          dry_run: dryRun
        });
        renderResult(out.data, out.message, false);
        showToast(out.message);
        if (!dryRun) {
          fileInput.value = '';
          // Trigger existing course selector reload if available
          window.dispatchEvent(new CustomEvent('tgi:courses-updated'));
        }
      } catch (err) {
        renderResult(null, err.message || 'Course import failed.', true);
        showToast(err.message || 'Course import failed.', true);
      } finally {
        btn.disabled = false;
        btn.textContent = origLabel;
      }
    }

    previewBtn.addEventListener('click', () => runImport(true));
    importBtn.addEventListener('click', () => runImport(false));

    // Insert right after the CRUD jump bar if present, otherwise at top of Courses panel
    const jumpBar = panel.querySelector('.tgi-crud-jump-bar');
    if (jumpBar && jumpBar.nextSibling) {
      panel.insertBefore(card, jumpBar.nextSibling);
    } else {
      panel.insertBefore(card, panel.firstChild);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => waitForControlCenter(initCoursesImportExport));
  } else {
    waitForControlCenter(initCoursesImportExport);
  }
})();
