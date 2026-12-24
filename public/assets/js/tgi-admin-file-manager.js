/* The Grapes Institute — Admin Mobile App QR/APK Manager & Website File Manager */
(() => {
  'use strict';

  function waitForControlCenter(cb, retries = 40) {
    if (window.TGIAdminControl && window.TGIApi) return cb(window.TGIAdminControl);
    if (retries <= 0) return;
    setTimeout(() => waitForControlCenter(cb, retries - 1), 100);
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function initPanels(ctrl) {
    const { createPanelShell, showToast, el, inp, labeled, readFileAsBase64, registerLoader } = ctrl;

    // ── 1. MOBILE APP QR CODE & APK MANAGER ───────────────────────────────────
    function mountAppQrPanel() {
      const sec = createPanelShell(
        'app_qr_manager',
        'Mobile App APK & QR Code Manager',
        'Edit the Download Mobile App card in your Hero section, upload a custom QR image or .apk file, regenerate a scannable QR code from any link, or remove it completely.'
      );
      if (!sec) return;

      const body = el('div', 'flex flex-col gap-5');
      sec.appendChild(body);

      const layout = el('div', 'grid grid-cols-1 lg:grid-cols-12 gap-5');

      // Left: Form Controls
      const formCard = el('div', 'lg:col-span-7 p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-3');
      const enabledWrap = el('label', 'inline-flex items-center gap-2 text-[13px] font-label text-light-on-surface cursor-pointer');
      const enabledChk = document.createElement('input');
      enabledChk.type = 'checkbox';
      enabledChk.className = 'rounded border-light-outline-variant text-light-primary';
      enabledWrap.append(enabledChk, el('span', '', 'Show "Download Mobile App" QR Card on Home Hero (Desktop & Mobile)'));

      const titleInp = inp('', { placeholder: 'Download Mobile App' });
      const btnLabelInp = inp('', { placeholder: 'Download App' });
      const subtitleInp = inp('', { placeholder: 'Scan QR code with your phone camera or tap below to download the Android app.' });
      const apkUrlInp = inp('', { placeholder: 'https://drive.google.com/... or direct .apk download URL' });

      const saveRow = el('div', 'flex flex-wrap items-center gap-2 pt-1');
      const saveBtn = el('button', 'px-4 py-2 rounded bg-light-primary text-white font-label text-label-sm', 'Save Settings');
      saveBtn.type = 'button';
      const genBtn = el('button', 'px-4 py-2 rounded bg-light-secondary text-white font-label text-label-sm', 'Generate QR from URL');
      genBtn.type = 'button';
      const removeCardBtn = el('button', 'px-3.5 py-2 rounded border border-light-error text-light-error bg-white font-label text-label-sm', 'Remove Card from Hero');
      removeCardBtn.type = 'button';
      saveRow.append(saveBtn, genBtn, removeCardBtn);

      // Upload custom QR image section
      const qrUploadBox = el('div', 'p-3 rounded border border-light-outline-variant bg-white flex flex-col gap-2');
      qrUploadBox.appendChild(el('div', 'font-title text-[13px] font-semibold text-light-on-surface', 'Custom QR Code Image (PNG / JPG / WEBP)'));
      const qrFileInp = document.createElement('input');
      qrFileInp.type = 'file';
      qrFileInp.accept = 'image/png,image/jpeg,image/webp';
      qrFileInp.className = 'text-[12px]';
      const qrBtnRow = el('div', 'flex flex-wrap gap-2');
      const uploadQrBtn = el('button', 'px-3 py-1.5 rounded bg-light-primary text-white font-label text-[12px]', 'Upload QR Image');
      uploadQrBtn.type = 'button';
      const removeQrBtn = el('button', 'px-3 py-1.5 rounded border border-light-error text-light-error bg-white font-label text-[12px]', 'Remove QR Image');
      removeQrBtn.type = 'button';
      qrBtnRow.append(uploadQrBtn, removeQrBtn);
      qrUploadBox.append(qrFileInp, qrBtnRow);

      // Upload APK section
      const apkUploadBox = el('div', 'p-3 rounded border border-light-outline-variant bg-white flex flex-col gap-2');
      apkUploadBox.appendChild(el('div', 'font-title text-[13px] font-semibold text-light-on-surface', 'Upload Android APK File (Optional, max 42 MB)'));
      apkUploadBox.appendChild(el('p', 'text-[11px] text-light-on-surface-variant', 'Uploads your .apk directly to the server and automatically creates a scannable QR code pointing to it.'));
      const apkFileInp = document.createElement('input');
      apkFileInp.type = 'file';
      apkFileInp.accept = '.apk,application/vnd.android.package-archive';
      apkFileInp.className = 'text-[12px]';
      const uploadApkBtn = el('button', 'self-start px-3 py-1.5 rounded bg-light-secondary text-white font-label text-[12px]', 'Upload APK & Generate QR');
      uploadApkBtn.type = 'button';
      const apkInfoNote = el('div', 'text-[11px] font-mono text-light-on-surface-variant break-all', '');
      apkUploadBox.append(apkFileInp, uploadApkBtn, apkInfoNote);

      const inlineConfirmBox = el('div', 'hidden p-3 rounded border border-light-error bg-light-error-container text-light-on-error-container flex flex-wrap items-center justify-between gap-2 text-[12px]');

      formCard.append(
        enabledWrap,
        labeled('Card Title', titleInp),
        labeled('Button Label', btnLabelInp),
        labeled('Subtitle / Instructions', subtitleInp),
        labeled('APK Download URL (Google Drive, CDN, or uploaded APK path)', apkUrlInp),
        saveRow,
        inlineConfirmBox,
        qrUploadBox,
        apkUploadBox
      );

      // Right: Live Preview Card
      const previewCard = el('div', 'lg:col-span-5 p-4 rounded-md bg-white border border-light-outline-variant flex flex-col gap-3 self-start');
      previewCard.appendChild(el('h3', 'font-title text-title-md text-light-on-surface', 'Live Hero Card Preview'));
      const previewStatus = el('div', 'text-[12px] font-semibold', '');
      const previewBox = el('div', 'p-3 rounded-md bg-light-surface-container-low border border-light-outline-variant flex items-center gap-3');
      const prevImgWrap = el('div', 'shrink-0 bg-white p-1.5 rounded border border-light-outline-variant');
      const prevImg = document.createElement('img');
      prevImg.className = 'w-[96px] h-[96px] block object-contain';
      prevImg.alt = 'QR Code preview';
      prevImgWrap.appendChild(prevImg);
      const prevText = el('div', 'flex flex-col gap-1 min-w-0 flex-1');
      const prevTitle = el('div', 'font-title text-[14px] font-semibold text-light-on-surface', '');
      const prevSub = el('div', 'text-[12px] text-light-on-surface-variant leading-snug', '');
      const prevLink = el('a', 'inline-flex items-center gap-1 self-start mt-1 px-3 py-1 rounded bg-light-primary text-white font-label text-[12px]', 'Download App');
      prevLink.target = '_blank';
      prevLink.rel = 'noopener noreferrer';
      prevText.append(prevTitle, prevSub, prevLink);
      previewBox.append(prevImgWrap, prevText);
      const updatedMeta = el('div', 'text-[11px] text-light-on-surface-variant font-mono', '');
      previewCard.append(previewStatus, previewBox, updatedMeta);

      layout.append(formCard, previewCard);
      body.appendChild(layout);

      function showInlineConfirm(message, onConfirm) {
        inlineConfirmBox.textContent = '';
        inlineConfirmBox.classList.remove('hidden');
        const msg = el('span', 'font-medium', message);
        const btns = el('div', 'flex gap-2');
        const yes = el('button', 'px-2.5 py-1 rounded bg-light-error text-white font-label text-[11px]', 'Confirm Remove');
        yes.type = 'button';
        const no = el('button', 'px-2.5 py-1 rounded bg-white border border-light-outline-variant text-light-on-surface font-label text-[11px]', 'Cancel');
        no.type = 'button';
        yes.addEventListener('click', async () => {
          inlineConfirmBox.classList.add('hidden');
          await onConfirm();
        });
        no.addEventListener('click', () => inlineConfirmBox.classList.add('hidden'));
        btns.append(yes, no);
        inlineConfirmBox.append(msg, btns);
      }

      function renderState(cfg) {
        const c = cfg || {};
        enabledChk.checked = c.enabled !== false;
        titleInp.value = c.title || 'Download Mobile App';
        btnLabelInp.value = c.button_label || 'Download App';
        subtitleInp.value = c.subtitle || '';
        apkUrlInp.value = c.apk_url || '';
        apkInfoNote.textContent = c.apk_file_name ? `Current uploaded APK: ${c.apk_file_name}` : '';

        const isVisible = c.enabled !== false && (c.qr_image_url || c.apk_url);
        previewStatus.textContent = isVisible ? 'Status: Visible on Home Hero' : 'Status: Hidden from Home Hero';
        previewStatus.className = isVisible ? 'text-[12px] font-semibold text-success' : 'text-[12px] font-semibold text-warning';

        prevTitle.textContent = c.title || 'Download Mobile App';
        prevSub.textContent = c.subtitle || '';
        if (c.qr_image_url) {
          prevImg.src = c.updated_at ? `${c.qr_image_url}?t=${encodeURIComponent(c.updated_at)}` : c.qr_image_url;
          prevImgWrap.classList.remove('hidden');
        } else {
          prevImg.removeAttribute('src');
          prevImgWrap.classList.add('hidden');
        }
        if (c.apk_url) {
          prevLink.href = c.apk_url;
          prevLink.textContent = c.button_label || 'Download App';
          prevLink.classList.remove('hidden');
        } else {
          prevLink.removeAttribute('href');
          prevLink.classList.add('hidden');
        }
        updatedMeta.textContent = c.updated_at ? `Last updated: ${new Date(c.updated_at).toLocaleString()}` : 'Using default configuration';
      }

      async function load() {
        try {
          const out = await window.TGIApi.adminGetMobileAppQr();
          renderState(out.data?.mobile_app_qr);
        } catch (err) {
          showToast(err.message, true);
        }
      }

      saveBtn.addEventListener('click', async () => {
        try {
          const out = await window.TGIApi.adminUpdateMobileAppQr({
            enabled: enabledChk.checked,
            title: titleInp.value.trim(),
            button_label: btnLabelInp.value.trim(),
            subtitle: subtitleInp.value.trim(),
            apk_url: apkUrlInp.value.trim()
          });
          renderState(out.data?.mobile_app_qr);
          showToast(out.message);
        } catch (err) { showToast(err.message, true); }
      });

      genBtn.addEventListener('click', async () => {
        const url = apkUrlInp.value.trim();
        if (!url) return showToast('Enter an APK download URL first.', true);
        try {
          genBtn.disabled = true;
          const out = await window.TGIApi.adminGenerateMobileAppQr(url);
          renderState(out.data?.mobile_app_qr);
          showToast(out.message);
        } catch (err) { showToast(err.message, true); }
        finally { genBtn.disabled = false; }
      });

      uploadQrBtn.addEventListener('click', async () => {
        const file = qrFileInp.files?.[0];
        if (!file) return showToast('Choose a PNG, JPG, or WEBP QR image first.', true);
        try {
          uploadQrBtn.disabled = true;
          const b64 = await readFileAsBase64(file);
          const out = await window.TGIApi.adminUploadMobileAppQrImage({ file_name: file.name, data_base64: b64 });
          qrFileInp.value = '';
          renderState(out.data?.mobile_app_qr);
          showToast(out.message);
        } catch (err) { showToast(err.message, true); }
        finally { uploadQrBtn.disabled = false; }
      });

      removeQrBtn.addEventListener('click', () => {
        showInlineConfirm('Remove the QR code image from the hero card?', async () => {
          try {
            const out = await window.TGIApi.adminRemoveMobileAppQrImage();
            renderState(out.data?.mobile_app_qr);
            showToast(out.message);
          } catch (err) { showToast(err.message, true); }
        });
      });

      uploadApkBtn.addEventListener('click', async () => {
        const file = apkFileInp.files?.[0];
        if (!file) return showToast('Choose an .apk file first.', true);
        if (!file.name.toLowerCase().endsWith('.apk')) return showToast('Only .apk files are supported.', true);
        try {
          uploadApkBtn.disabled = true;
          uploadApkBtn.textContent = 'Uploading APK...';
          const b64 = await readFileAsBase64(file);
          const out = await window.TGIApi.adminUploadMobileAppApk({
            file_name: file.name,
            data_base64: b64,
            auto_generate_qr: true
          });
          apkFileInp.value = '';
          renderState(out.data?.mobile_app_qr);
          showToast(out.message);
        } catch (err) { showToast(err.message, true); }
        finally {
          uploadApkBtn.disabled = false;
          uploadApkBtn.textContent = 'Upload APK & Generate QR';
        }
      });

      removeCardBtn.addEventListener('click', () => {
        showInlineConfirm('Remove the entire Mobile App QR card and uploaded APK from the hero section?', async () => {
          try {
            const out = await window.TGIApi.adminDeleteMobileAppQr();
            renderState(out.data?.mobile_app_qr);
            showToast(out.message);
          } catch (err) { showToast(err.message, true); }
        });
      });

      registerLoader('app_qr_manager', load);
    }

    // ── 2. WEBSITE FILE MANAGER & CODE EDITOR (SUPER ADMIN ONLY) ──────────────
    function mountFileManagerPanel() {
      const sec = createPanelShell(
        'file_manager',
        'Website File Manager & Code Editor',
        'Browse, search, upload, create, rename, edit, and restore website coding files directly from the Admin Dashboard without opening your hosting account. Secret environment files, private keys, and node_modules are protected. Automatic backups are saved before every edit.'
      );
      if (!sec) return;

      const body = el('div', 'flex flex-col gap-3');
      sec.appendChild(body);

      let currentDir = '';
      let activeFile = null;
      let originalContent = '';
      let isDirty = false;
      let activeBackups = [];

      // Toolbar
      const toolbar = el('div', 'p-3 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-wrap items-center gap-2');
      const upBtn = el('button', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white font-label text-[12px]', '↑ Up');
      upBtn.type = 'button';
      const refreshBtn = el('button', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white font-label text-[12px]', '↻ Refresh');
      refreshBtn.type = 'button';
      const pathBadge = el('div', 'px-2.5 py-1 rounded bg-white border border-light-outline-variant font-mono text-[12px] text-light-primary flex-1 min-w-[160px] truncate', '/');
      const searchInp = inp('w-48', { type: 'search', placeholder: 'Search files...' });
      const searchBtn = el('button', 'px-2.5 py-1.5 rounded border border-light-outline-variant bg-white font-label text-[12px]', 'Find');
      searchBtn.type = 'button';
      const newFileBtn = el('button', 'px-2.5 py-1.5 rounded bg-light-primary text-white font-label text-[12px]', '+ New File');
      newFileBtn.type = 'button';
      const newDirBtn = el('button', 'px-2.5 py-1.5 rounded border border-light-primary text-light-primary bg-white font-label text-[12px]', '+ Folder');
      newDirBtn.type = 'button';
      const uploadFileInp = document.createElement('input');
      uploadFileInp.type = 'file';
      uploadFileInp.className = 'hidden';
      const uploadTriggerBtn = el('button', 'px-2.5 py-1.5 rounded bg-light-secondary text-white font-label text-[12px]', '↑ Upload');
      uploadTriggerBtn.type = 'button';
      toolbar.append(upBtn, refreshBtn, pathBadge, searchInp, searchBtn, newFileBtn, newDirBtn, uploadFileInp, uploadTriggerBtn);

      // Inline Action Bar (for create / rename / delete confirmation without browser popups)
      const actionBar = el('div', 'hidden p-3 rounded-md bg-white border border-light-primary flex flex-wrap items-center gap-2 text-[12px]');

      // Main Split Layout
      const split = el('div', 'grid grid-cols-1 lg:grid-cols-12 gap-4');

      // Left: File Browser
      const browserCard = el('div', 'lg:col-span-5 rounded-md border border-light-outline-variant bg-white flex flex-col overflow-hidden max-h-[640px]');
      const browserHeader = el('div', 'px-3 py-2 bg-light-surface-container-low border-b border-light-outline-variant flex items-center justify-between text-[12px] font-label');
      const browserCount = el('span', 'text-light-on-surface-variant', '0 items');
      browserHeader.append(el('span', 'font-semibold text-light-on-surface', 'Project Files'), browserCount);
      const listContainer = el('div', 'overflow-y-auto divide-y divide-light-outline-variant/60 flex-1');
      browserCard.append(browserHeader, listContainer);

      // Right: Code Editor
      const editorCard = el('div', 'lg:col-span-7 rounded-md border border-light-outline-variant bg-white flex flex-col overflow-hidden min-h-[540px]');
      const editorHeader = el('div', 'px-3 py-2 bg-light-surface-container-low border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-2');
      const editorFileTitle = el('div', 'font-mono text-[12px] font-semibold text-light-primary truncate', 'Select a coding file to edit');
      const editorBadge = el('span', 'hidden px-2 py-0.5 rounded-full bg-warning-container text-on-warning-container font-label text-[10px]', 'Unsaved');
      const editorActions = el('div', 'flex flex-wrap items-center gap-1.5');
      const backupSel = document.createElement('select');
      backupSel.className = 'hidden px-2 py-1 rounded border border-light-outline-variant bg-white text-[11px] font-mono max-w-[170px]';
      const restoreBtn = el('button', 'hidden px-2.5 py-1 rounded border border-light-outline-variant bg-white font-label text-[11px]', 'Restore');
      restoreBtn.type = 'button';
      const previewBtn = el('a', 'hidden px-2.5 py-1 rounded border border-light-outline-variant bg-white font-label text-[11px]', 'Open Live ↗');
      previewBtn.target = '_blank';
      previewBtn.rel = 'noopener noreferrer';
      const saveFileBtn = el('button', 'px-3 py-1 rounded bg-light-primary text-white font-label text-[12px] opacity-50', 'Save (Ctrl+S)');
      saveFileBtn.type = 'button';
      saveFileBtn.disabled = true;
      editorActions.append(backupSel, restoreBtn, previewBtn, saveFileBtn);
      const editorTitleWrap = el('div', 'flex items-center gap-2 min-w-0');
      editorTitleWrap.append(editorFileTitle, editorBadge);
      editorHeader.append(editorTitleWrap, editorActions);

      const codeArea = document.createElement('textarea');
      codeArea.className = 'flex-1 w-full p-3 font-mono text-[12px] leading-relaxed text-[#18181B] bg-[#FAF9F6] focus:outline-none resize-none min-h-[450px]';
      codeArea.spellcheck = false;
      codeArea.placeholder = 'Click any HTML, JS, CSS, JSON, SQL, or text file on the left to inspect and edit it directly.';
      codeArea.disabled = true;

      const editorFooter = el('div', 'px-3 py-1.5 bg-light-surface-container-low border-t border-light-outline-variant flex items-center justify-between text-[11px] font-mono text-light-on-surface-variant');
      const footerLeft = el('span', '', 'No file open');
      const footerRight = el('span', '', '0 lines • 0 chars');
      editorFooter.append(footerLeft, footerRight);

      editorCard.append(editorHeader, codeArea, editorFooter);
      split.append(browserCard, editorCard);
      body.append(toolbar, actionBar, split);

      function updateEditorStats() {
        const val = codeArea.value || '';
        const lines = val ? val.split('\n').length : 0;
        footerRight.textContent = `${lines} lines • ${val.length} chars`;
        isDirty = Boolean(activeFile && val !== originalContent);
        editorBadge.classList.toggle('hidden', !isDirty);
      }

      codeArea.addEventListener('input', updateEditorStats);
      codeArea.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          if (activeFile && !saveFileBtn.disabled) doSaveFile();
        } else if (e.key === 'Tab') {
          e.preventDefault();
          const s = codeArea.selectionStart;
          const end = codeArea.selectionEnd;
          codeArea.value = `${codeArea.value.slice(0, s)}  ${codeArea.value.slice(end)}`;
          codeArea.selectionStart = codeArea.selectionEnd = s + 2;
          updateEditorStats();
        }
      });

      function showPromptBar({ label, placeholder = '', defaultValue = '', confirmText = 'Confirm', danger = false, onConfirm }) {
        actionBar.textContent = '';
        actionBar.classList.remove('hidden');
        actionBar.appendChild(el('span', 'font-semibold text-light-on-surface', label));
        let inputEl = null;
        if (placeholder || defaultValue || confirmText === 'Create' || confirmText === 'Rename') {
          inputEl = inp('flex-1 min-w-[180px]', { placeholder, value: defaultValue });
          actionBar.appendChild(inputEl);
        }
        const okBtn = el('button', `px-3 py-1 rounded text-white font-label text-[12px] ${danger ? 'bg-light-error' : 'bg-light-primary'}`, confirmText);
        okBtn.type = 'button';
        const cancelBtn = el('button', 'px-3 py-1 rounded border border-light-outline-variant bg-white font-label text-[12px]', 'Cancel');
        cancelBtn.type = 'button';
        okBtn.addEventListener('click', async () => {
          const val = inputEl ? inputEl.value.trim() : '';
          actionBar.classList.add('hidden');
          await onConfirm(val);
        });
        cancelBtn.addEventListener('click', () => actionBar.classList.add('hidden'));
        actionBar.append(okBtn, cancelBtn);
        if (inputEl) inputEl.focus();
      }

      function renderBackupDropdown(backups) {
        activeBackups = Array.isArray(backups) ? backups : [];
        backupSel.textContent = '';
        if (!activeBackups.length) {
          backupSel.classList.add('hidden');
          restoreBtn.classList.add('hidden');
          return;
        }
        const ph = document.createElement('option');
        ph.value = '';
        ph.textContent = `Backups (${activeBackups.length})`;
        backupSel.appendChild(ph);
        for (const b of activeBackups) {
          const opt = document.createElement('option');
          opt.value = b.backup_id;
          opt.textContent = `${new Date(b.created_at).toLocaleString()} (${formatBytes(b.size_bytes)})`;
          backupSel.appendChild(opt);
        }
        backupSel.classList.remove('hidden');
        restoreBtn.classList.remove('hidden');
      }

      async function openFile(relPath) {
        if (isDirty) {
          showPromptBar({
            label: `Discard unsaved changes to ${activeFile}?`,
            confirmText: 'Discard & Open',
            danger: true,
            onConfirm: async () => { isDirty = false; await openFile(relPath); }
          });
          return;
        }
        try {
          const out = await window.TGIApi.adminFmRead(relPath);
          const d = out.data || {};
          activeFile = d.path;
          originalContent = d.content || '';
          codeArea.value = originalContent;
          codeArea.disabled = false;
          saveFileBtn.disabled = false;
          saveFileBtn.classList.remove('opacity-50');
          editorFileTitle.textContent = d.path;
          footerLeft.textContent = `${formatBytes(d.size_bytes)} • Updated ${d.modified_at ? new Date(d.modified_at).toLocaleString() : ''}`;
          renderBackupDropdown(d.backups);

          if (d.path.startsWith('public/') && /\.(html|htm|svg)$/i.test(d.path)) {
            previewBtn.href = `/${d.path.slice('public/'.length)}`;
            previewBtn.classList.remove('hidden');
          } else {
            previewBtn.classList.add('hidden');
          }
          updateEditorStats();
        } catch (err) {
          showToast(err.message, true);
        }
      }

      async function doSaveFile() {
        if (!activeFile) return;
        try {
          saveFileBtn.disabled = true;
          saveFileBtn.textContent = 'Saving...';
          const out = await window.TGIApi.adminFmWrite(activeFile, codeArea.value);
          originalContent = codeArea.value;
          footerLeft.textContent = `${formatBytes(out.data?.size_bytes)} • Saved just now`;
          renderBackupDropdown(out.data?.backups);
          updateEditorStats();
          showToast(out.message);
          await loadDir(currentDir);
        } catch (err) {
          showToast(err.message, true);
        } finally {
          saveFileBtn.disabled = false;
          saveFileBtn.textContent = 'Save (Ctrl+S)';
        }
      }

      saveFileBtn.addEventListener('click', doSaveFile);

      restoreBtn.addEventListener('click', () => {
        const bId = backupSel.value;
        if (!bId) return showToast('Select a backup version from the dropdown first.', true);
        showPromptBar({
          label: `Restore ${activeFile} to selected backup?`,
          confirmText: 'Restore Backup',
          danger: true,
          onConfirm: async () => {
            try {
              const out = await window.TGIApi.adminFmRestore(activeFile, bId);
              originalContent = out.data?.content || '';
              codeArea.value = originalContent;
              renderBackupDropdown(out.data?.backups);
              updateEditorStats();
              showToast(out.message);
            } catch (err) { showToast(err.message, true); }
          }
        });
      });

      function renderEntries(entries, isSearch = false) {
        listContainer.textContent = '';
        browserCount.textContent = `${entries.length} item${entries.length === 1 ? '' : 's'}${isSearch ? ' (search)' : ''}`;
        if (!entries.length) {
          listContainer.appendChild(el('div', 'p-4 text-[12px] text-light-on-surface-variant text-center', isSearch ? 'No matching files found.' : 'This folder is empty.'));
          return;
        }

        for (const item of entries) {
          const row = el('div', 'px-3 py-2 flex items-center justify-between gap-2 hover:bg-light-surface-container-low/70');
          const left = el('button', 'flex items-center gap-2 min-w-0 flex-1 text-start');
          left.type = 'button';
          const icon = el('span', `material-symbols-outlined text-[18px] shrink-0 ${item.type === 'dir' ? 'text-warning' : 'text-light-primary'}`, item.type === 'dir' ? 'folder' : (item.editable ? 'code' : 'description'));
          const info = el('div', 'min-w-0 flex-1');
          const nameLine = el('div', 'text-[12px] font-mono text-light-on-surface truncate', isSearch ? item.path : item.name);
          const metaLine = el('div', 'text-[10px] text-light-on-surface-variant', item.type === 'dir' ? 'Folder' : `${formatBytes(item.size_bytes)}${item.editable ? ' • Editable' : ' • Binary'}`);
          info.append(nameLine, metaLine);
          left.append(icon, info);

          left.addEventListener('click', () => {
            if (item.type === 'dir') loadDir(item.path);
            else if (item.editable) openFile(item.path);
            else showToast('Binary file — use Download button to inspect.', false);
          });

          const acts = el('div', 'flex items-center gap-1 shrink-0');
          if (item.type === 'file') {
            const dl = el('a', 'p-1 rounded hover:bg-white border border-transparent hover:border-light-outline-variant text-light-on-surface-variant', '');
            dl.href = `/api/v1/admin/files/download?path=${encodeURIComponent(item.path)}`;
            dl.title = 'Download file';
            dl.appendChild(el('span', 'material-symbols-outlined text-[16px]', 'download'));
            acts.appendChild(dl);
          }
          if (!item.protected) {
            const ren = el('button', 'p-1 rounded hover:bg-white border border-transparent hover:border-light-outline-variant text-light-on-surface-variant', '');
            ren.type = 'button';
            ren.title = 'Rename';
            ren.appendChild(el('span', 'material-symbols-outlined text-[16px]', 'edit'));
            ren.addEventListener('click', () => {
              showPromptBar({
                label: `Rename "${item.name}" to:`,
                defaultValue: item.name,
                confirmText: 'Rename',
                onConfirm: async (newName) => {
                  if (!newName || newName === item.name) return;
                  try {
                    await window.TGIApi.adminFmRename(item.path, newName);
                    showToast(`Renamed to ${newName}`);
                    if (activeFile === item.path) activeFile = null;
                    await loadDir(currentDir);
                  } catch (err) { showToast(err.message, true); }
                }
              });
            });
            acts.appendChild(ren);

            const del = el('button', 'p-1 rounded hover:bg-light-error-container text-light-error', '');
            del.type = 'button';
            del.title = 'Delete';
            del.appendChild(el('span', 'material-symbols-outlined text-[16px]', 'delete'));
            del.addEventListener('click', () => {
              showPromptBar({
                label: `Delete ${item.type === 'dir' ? 'folder' : 'file'} "${item.path}"?${item.type === 'file' ? ' (Auto backup saved)' : ''}`,
                confirmText: 'Delete',
                danger: true,
                onConfirm: async () => {
                  try {
                    await window.TGIApi.adminFmDelete(item.path, item.type === 'dir');
                    showToast(`Deleted ${item.name}`);
                    if (activeFile === item.path) {
                      activeFile = null;
                      codeArea.value = '';
                      codeArea.disabled = true;
                      saveFileBtn.disabled = true;
                      saveFileBtn.classList.add('opacity-50');
                      editorFileTitle.textContent = 'Select a coding file to edit';
                      renderBackupDropdown([]);
                      updateEditorStats();
                    }
                    await loadDir(currentDir);
                  } catch (err) { showToast(err.message, true); }
                }
              });
            });
            acts.appendChild(del);
          }

          row.append(left, acts);
          listContainer.appendChild(row);
        }
      }

      async function loadDir(dirPath = '') {
        try {
          const out = await window.TGIApi.adminFmList(dirPath);
          const d = out.data || {};
          currentDir = d.current_path || '';
          pathBadge.textContent = currentDir ? `/${currentDir}` : '/';
          upBtn.disabled = d.parent_path === null;
          upBtn.classList.toggle('opacity-40', d.parent_path === null);
          renderEntries(d.entries || [], false);
        } catch (err) {
          listContainer.textContent = '';
          listContainer.appendChild(el('div', 'p-4 text-[12px] text-light-error', err.message));
          showToast(err.message, true);
        }
      }

      upBtn.addEventListener('click', () => {
        if (!currentDir) return;
        const parent = currentDir.split('/').slice(0, -1).join('/');
        loadDir(parent);
      });
      refreshBtn.addEventListener('click', () => loadDir(currentDir));

      const runSearch = async () => {
        const q = searchInp.value.trim();
        if (!q) return loadDir(currentDir);
        try {
          const out = await window.TGIApi.adminFmSearch(q);
          renderEntries(out.data?.results || [], true);
        } catch (err) { showToast(err.message, true); }
      };
      searchBtn.addEventListener('click', runSearch);
      searchInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });

      newFileBtn.addEventListener('click', () => {
        showPromptBar({
          label: `New file in /${currentDir}:`,
          placeholder: 'e.g. notes.html or script.js',
          confirmText: 'Create',
          onConfirm: async (name) => {
            if (!name) return;
            try {
              const out = await window.TGIApi.adminFmCreate({ parent_path: currentDir, name, type: 'file', content: '' });
              showToast(out.message);
              await loadDir(currentDir);
              if (out.data?.path) openFile(out.data.path);
            } catch (err) { showToast(err.message, true); }
          }
        });
      });

      newDirBtn.addEventListener('click', () => {
        showPromptBar({
          label: `New folder in /${currentDir}:`,
          placeholder: 'e.g. custom-assets',
          confirmText: 'Create',
          onConfirm: async (name) => {
            if (!name) return;
            try {
              const out = await window.TGIApi.adminFmCreate({ parent_path: currentDir, name, type: 'dir' });
              showToast(out.message);
              await loadDir(currentDir);
            } catch (err) { showToast(err.message, true); }
          }
        });
      });

      uploadTriggerBtn.addEventListener('click', () => uploadFileInp.click());
      uploadFileInp.addEventListener('change', async () => {
        const file = uploadFileInp.files?.[0];
        if (!file) return;
        try {
          const b64 = await readFileAsBase64(file);
          const out = await window.TGIApi.adminFmUpload({
            dir_path: currentDir,
            file_name: file.name,
            data_base64: b64
          });
          uploadFileInp.value = '';
          showToast(out.message);
          await loadDir(currentDir);
        } catch (err) { showToast(err.message, true); }
      });

      registerLoader('file_manager', () => loadDir(currentDir));
    }

    mountAppQrPanel();
    mountFileManagerPanel();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => waitForControlCenter(initPanels));
  } else {
    waitForControlCenter(initPanels);
  }
})();
