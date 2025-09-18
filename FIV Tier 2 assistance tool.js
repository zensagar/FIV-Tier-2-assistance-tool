// ==UserScript==
// @name         FIV Overlay - AAP / Optimus / Anduril Integrator (Tier2) - Modified (patched)
// @namespace    http://tampermonkey.net/
// @version      0.11
// @description  Overlay UI to extract from AAP/Optimus, compare with docs, and inject into Anduril/FIV Communication. Modified with drag, minimize, reset features, unload handling & dual SAAC selector.
// @author       You
// @match        https://anduril.cors.amazon.dev/v5/task*
// @match        https://paragon-na.amazon.com/hz/view-case?caseId=*
// @match        https://optimus-internal.amazon.com/carrier-accounts/profile/*
// @match        https://aap-na.corp.amazon.com/asset/*
// @match        https://aap-na.corp.amazon.com/asset/*?tab=Attributes*
// @match        https://aap-na.corp.amazon.com/asset/*?tab=Documents*
// @match        file:///C:/Users/zensagar/Desktop/Highway%20Snip/General/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// ==/UserScript==

(function () {
  'use strict';

  /***************************************************************************
   * 1) SELECTORS - replace placeholders if needed
   ***************************************************************************/
  const SELECTORS = {
    aap: {
      lp: '#licensePlateId',
      lp_state: '#licensePlateSubnationalEntity',
      vin: '#vin',
      asset_type: 'div.css-mpfq9v:nth-child(1) > p:nth-child(2)',
      ownership: 'td.css-18tzy6q:nth-child(3) > span:nth-child(1) > p:nth-child(1)'
    },
    aap_docs: {
      doc_description: '#select-298-value',
      doc_date: '#datepicker-698',
      doc_type_tags: {
        registration: '#select-365-value',
        rent_lease: '#select-499-value',
        other: '#select-561-value',
        title: '#select-618-value'
      },
      doc_list: '.document-row, .doc-entry, .awsui-table-row',
      doc_entry: '.document-row, .doc-entry, .awsui-table-row',
      doc_description_entry: '.doc-description, .filename, .desc',
      doc_date_entry: '.doc-date, .uploaded-date, .date'
    },
    // Note: saac now accepts an array of selectors (it will check each)
    optimus: {
      carrier_name: 'form.col-md-12 > div:nth-child(1) > div:nth-child(1) > div:nth-child(5) > div:nth-child(2) > h6:nth-child(2)',
      us_dot: 'div.div__item:nth-child(10) > h6:nth-child(2)',
      saac: ['#scac-input', 'form.col-md-12 > div:nth-child(1) > div:nth-child(1) > div:nth-child(9) > div:nth-child(1) > h6:nth-child(2)']
    },
    anduril: {
      lp: '#licence-plate-input',
      lp_state: '#licence-plate-state-input',
      vin: '#vin-country-input',
      asset_type: '#asset-type-dropdown',
      ownership: '#ownership-type-dropdown',
      case_type: '#case-type-dropdown',
      asset_identity_status: '#asset-identity-status-dropdown',
      operator_authority_status: '#operator-authority-status-dropdown',
      case_status: '#case-status-dropdown'
    },
    fiv_communication: {
      company_name: '#companyName',
      scac: '#scac',
      lp_number: '#lpNumber',
      us_dot: '#usDot',
      lp_state: '#state',
      vin: '#vin'
    }
  };

  const DOC_KEYWORDS = {
    registration: 'registration',
    rent_lease: 'lease',
    title: 'title',
    other: 'other'
  };
  const DOC_REQUIRED_DATE_CHECK_DAYS = 0;

  /***************************************************************************
   * 2) Utilities + robust GM/localStorage wrapper
   ***************************************************************************/
  const log = (...args) => {
    console.log('[FIVOverlay]', ...args);
    try { window.FIV_LAST_LOG = (window.FIV_LAST_LOG || []).concat([args]); } catch (e) {}
  };

  function qs(sel, ctx = document) {
    if (!sel) return null;
    try { return ctx.querySelector(sel); } catch (e) { return null; }
  }
  function qsa(sel, ctx = document) {
    if (!sel) return []; try { return Array.from(ctx.querySelectorAll(sel)); } catch (e) { return []; }
  }
  function textOf(sel, ctx = document) {
    if (!sel) return '';
    const el = qs(sel, ctx);
    if (!el) return '';
    return (el.value || el.textContent || '').trim();
  }
  function normalizeText(s) {
    if (s === null || s === undefined) return '';
    return String(s).trim().replace(/\s+/g, ' ').toLowerCase();
  }
  function parseDateFlexible(s) {
    if (!s) return null;
    s = String(s).trim();
    const iso = Date.parse(s);
    if (!isNaN(iso)) return new Date(iso);
    const m = s.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
    if (m) {
      let mm = parseInt(m[1], 10);
      let dd = parseInt(m[2], 10);
      let yy = parseInt(m[3], 10);
      if (yy < 100) yy += (yy > 50 ? 1900 : 2000);
      return new Date(yy, mm - 1, dd);
    }
    const m2 = s.match(/(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})/);
    if (m2) return new Date(s);
    return null;
  }
  function formatMMDDYYYY(d) {
    if (!d) return '';
    return `${String(d.getMonth() + 1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}/${d.getFullYear()}`;
  }
  function getTodayMidnight() {
    const d = new Date(); d.setHours(0,0,0,0); return d;
  }

  // ---- gm wrapper: uses GM_getValue/GM_setValue if present, otherwise localStorage fallback
  function gmSet(key, value) {
    const toStore = (typeof value === 'string') ? value : JSON.stringify(value);
    try {
      if (typeof GM_setValue !== 'undefined') {
        GM_setValue(key, toStore);
      } else {
        localStorage.setItem(key, toStore);
      }
    } catch (e) {
      try { localStorage.setItem(key, toStore); } catch (e2) { log('gmSet fail', e, e2); }
    }
  }
  function gmGet(key) {
    try {
      if (typeof GM_getValue !== 'undefined') {
        const raw = GM_getValue(key, null);
        if (raw === null || raw === undefined) return null;
        if (typeof raw === 'string') {
          try { return JSON.parse(raw); } catch (e) { return raw; }
        }
        return raw;
      } else {
        const raw2 = localStorage.getItem(key);
        if (!raw2) return null;
        try { return JSON.parse(raw2); } catch (e) { return raw2; }
      }
    } catch (e) {
      try { const raw2 = localStorage.getItem(key); if (!raw2) return null; return JSON.parse(raw2); } catch (e2) { return null; }
    }
  }

  /***************************************************************************
   * 3) Storage helpers (use gmGet/gmSet)
   ***************************************************************************/
  function getAssetIdFromURL() {
    const m = location.href.match(/\/asset\/([^/?#]+)/i);
    return m ? m[1] : null;
  }
  function getCarrierUUIDFromURL() {
    const m = location.href.match(/profile\/([0-9a-fA-F-]{10,})/i);
    return m ? m[1] : null;
  }
  function storageKeyForAsset(aid) { return `FIV:asset:${aid}`; }
  function storageKeyForCarrier(cid) { return `FIV:carrier:${cid}`; }
  function storageKeyForDocData() { return 'FIV:docdata'; }

  function saveAssetData(aid, obj) {
    if (!aid) return;
    try {
      gmSet(storageKeyForAsset(aid), { ts: Date.now(), data: obj });
      saveCurrentSnapshot({ assetId: aid, asset: obj });
    } catch (e) { log('saveAssetData error', e); }
  }
  function loadAssetData(aid) {
    if (!aid) return null;
    try {
      const v = gmGet(storageKeyForAsset(aid));
      return v ? v.data || v : null;
    } catch (e) { log('loadAssetData error', e); return null; }
  }
  function saveCarrierData(cid, obj) {
    if (!cid) return;
    try {
      gmSet(storageKeyForCarrier(cid), { ts: Date.now(), data: obj });
      saveCurrentSnapshot({ carrierId: cid, carrier: obj });
    } catch (e) { log('saveCarrierData error', e); }
  }
  function loadCarrierData(cid) {
    if (!cid) return null;
    try {
      const v = gmGet(storageKeyForCarrier(cid));
      return v ? v.data || v : null;
    } catch (e) { log('loadCarrierData error', e); return null; }
  }

  // Save/load document field data separately for persistence
  function saveDocData(data) {
    try {
      gmSet(storageKeyForDocData(), { ts: Date.now(), data });
    } catch (e) { log('saveDocData error', e); }
  }
  function loadDocData() {
    try {
      const v = gmGet(storageKeyForDocData());
      return v ? v.data || v : null;
    } catch (e) { log('loadDocData error', e); return null; }
  }

  // Save/load the "current" snapshot that other pages (without asset id visible) can read
  function saveCurrentSnapshot({ assetId = null, asset = null, carrierId = null, carrier = null } = {}) {
    try {
      const key = 'FIV:current';
      let cur = gmGet(key) || {};
      if (assetId) { cur.assetId = assetId; cur.asset = asset || cur.asset; }
      if (carrierId) { cur.carrierId = carrierId; cur.carrier = carrier || cur.carrier; }
      if (!asset && assetId) {
        const a = loadAssetData(assetId); if (a) cur.asset = a;
      }
      if (!carrier && carrierId) {
        const c = loadCarrierData(carrierId); if (c) cur.carrier = c;
      }
      gmSet(key, cur);
    } catch (e) { log('saveCurrentSnapshot error', e); }
  }
  function loadCurrentSnapshot() {
    try { return gmGet('FIV:current') || null; } catch (e) { return null; }
  }

  // helper: remove asset or carrier from current snapshot when the page is closed
  function removeAssetFromCurrent(assetId) {
    try {
      const key = 'FIV:current';
      const cur = gmGet(key) || {};
      if (!cur) return;
      if (cur.assetId && cur.assetId === assetId) {
        delete cur.assetId; delete cur.asset;
        gmSet(key, cur);
      }
    } catch (e) { log('removeAssetFromCurrent', e); }
  }
  function removeCarrierFromCurrent(carrierId) {
    try {
      const key = 'FIV:current';
      const cur = gmGet(key) || {};
      if (!cur) return;
      if (cur.carrierId && cur.carrierId === carrierId) {
        delete cur.carrierId; delete cur.carrier;
        gmSet(key, cur);
      }
    } catch (e) { log('removeCarrierFromCurrent', e); }
  }

  /***************************************************************************
   * 4) UI: overlay creation with drag, minimize, reset features
   ***************************************************************************/
  const OVERLAY_ID = 'fiv-overlay-container';
  let overlayRoot = null;
  let isMinimized = false;
  let isDragging = false;
  let dragOffset = { x: 0, y: 0 };

  function createOverlay() {
    if (document.getElementById(OVERLAY_ID)) return document.getElementById(OVERLAY_ID);

    overlayRoot = document.createElement('div');
    overlayRoot.id = OVERLAY_ID;
    overlayRoot.style.position = 'fixed';
    overlayRoot.style.right = '12px';
    overlayRoot.style.top = '60px';
    overlayRoot.style.zIndex = 2147483647;
    overlayRoot.style.width = '420px';
    overlayRoot.style.maxHeight = '85vh';
    overlayRoot.style.overflow = 'auto';
    overlayRoot.style.background = '#fff';
    overlayRoot.style.border = '1px solid #bbb';
    overlayRoot.style.boxShadow = '0 6px 18px rgba(0,0,0,0.15)';
    overlayRoot.style.borderRadius = '8px';
    overlayRoot.style.fontFamily = 'Arial, sans-serif';
    overlayRoot.style.fontSize = '12px';
    overlayRoot.style.padding = '10px';
    overlayRoot.style.color = '#111';
    overlayRoot.style.cursor = 'default'; // only header is draggable now

    overlayRoot.innerHTML = `
      <div id="fiv-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;cursor:move;">
        <div style="display:flex;align-items:center;">
          <strong>Case Type: </strong>
          <div style="margin-left:10px;">
            <button id="fiv-toggle-tier2" style="margin-right:6px;background:#1f8ef1;color:white;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;">Tier 2</button>
            <button id="fiv-toggle-tier1" style="background:#eee;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;">Tier 1</button>
          </div>
        </div>
        <div style="display:flex;gap:4px;">
          <button id="fiv-minimize" style="background:#f59e0b;color:white;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;">−</button>
          <button id="fiv-reset" style="background:#ef4444;color:white;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;">Reset</button>
        </div>
      </div>

      <div id="fiv-content">
        <div style="margin-bottom:8px;"><strong>Asset Level Verification</strong></div>
        <div id="fiv-asset-rows"></div>

        <hr style="margin:8px 0;" />

        <div style="margin-bottom:8px;"><strong>Operator Level Verification</strong></div>
        <div id="fiv-operator-rows"></div>

        <hr style="margin:8px 0;" />

        <div style="margin-bottom:6px;"><strong>Documents Uploaded</strong> <small id="fiv-docs-info" style="color:#666;"></small></div>
        <div id="fiv-docs-section" style="opacity:0.5;pointer-events:none;">
          <label><input type="checkbox" id="fiv-docs-checkbox" disabled> Documents Uploaded (enable when asset+operator green)</label>
          <div id="fiv-docs-list" style="margin-top:6px;"></div>
        </div>

        <hr style="margin:8px 0;" />
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button id="fiv-submit-anduril" style="padding:6px 8px;border-radius:4px;border:none;background:#6b21a8;color:white;cursor:pointer;">Submit to Anduril</button>
          <button id="fiv-submit-fiv" style="padding:6px 8px;border-radius:4px;border:none;background:#1f8ef1;color:white;cursor:pointer;">Submit to FIV Communication</button>
        </div>

        <details style="margin-top:8px;">
          <summary style="cursor:pointer;">Debug / Logs</summary>
          <pre id="fiv-log" style="height:120px;overflow:auto;background:#f7f7f7;padding:6px;border-radius:4px;"></pre>
        </details>
      </div>
    `;

    document.body.appendChild(overlayRoot);

    // Setup drag functionality
    setupDragFunctionality();

    // wire up toggle buttons
    overlayRoot.querySelector('#fiv-toggle-tier2').addEventListener('click', ()=>activateTier('tier2'));
    overlayRoot.querySelector('#fiv-toggle-tier1').addEventListener('click', ()=>activateTier('tier1'));

    // wire up new buttons
    overlayRoot.querySelector('#fiv-minimize').addEventListener('click', toggleMinimize);
    overlayRoot.querySelector('#fiv-reset').addEventListener('click', resetAllFields);
    overlayRoot.querySelector('#fiv-submit-anduril').addEventListener('click', submitToAnduril);
    overlayRoot.querySelector('#fiv-submit-fiv').addEventListener('click', submitToFivCommunication);

    overlayRoot.querySelector('#fiv-docs-checkbox').addEventListener('change', onDocsCheckboxChange);

    return overlayRoot;
  }

  function setupDragFunctionality() {
    const header = overlayRoot.querySelector('#fiv-header');
    header.style.cursor = 'move';

    header.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'BUTTON') return; // Don't drag when clicking header buttons
      isDragging = true;
      const rect = overlayRoot.getBoundingClientRect();
      dragOffset.x = e.clientX - rect.left;
      dragOffset.y = e.clientY - rect.top;
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      overlayRoot.style.left = (e.clientX - dragOffset.x) + 'px';
      overlayRoot.style.top = (e.clientY - dragOffset.y) + 'px';
      overlayRoot.style.right = 'auto';
      e.preventDefault();
    });

    document.addEventListener('mouseup', () => {
      isDragging = false;
    });
  }

  function toggleMinimize() {
    const content = document.getElementById('fiv-content');
    const button = document.getElementById('fiv-minimize');

    if (isMinimized) {
      content.style.display = 'block';
      button.textContent = '−';
      overlayRoot.style.height = 'auto';
      isMinimized = false;
    } else {
      content.style.display = 'none';
      button.textContent = '+';
      overlayRoot.style.height = 'auto';
      isMinimized = true;
    }
  }

  // NOTE: Keeping reset functionality as you originally had (per your request).
  function resetAllFields() {
    // Clear all input fields inside overlay
    overlayRoot.querySelectorAll('input[type="text"], input:not([type="checkbox"])').forEach(input => {
      input.value = '';
    });

    // Uncheck documents checkbox
    const docsCheckbox = document.getElementById('fiv-docs-checkbox');
    if (docsCheckbox) docsCheckbox.checked = false;

    // Clear storage (keeping as-is from your version)
    try {
      gmSet(storageKeyForDocData(), null);
      gmSet('FIV:current', null);
    } catch (e) { log('Reset error', e); }

    // Reset all status indicators
    overlayRoot.querySelectorAll('.fiv-status').forEach(status => {
      setStatus(status, 'neutral');
    });

    logToUI('All fields reset');
  }

  function logToUI(...args) {
    log(...args);
    const el = document.getElementById('fiv-log');
    if (!el) return;
    el.textContent = (el.textContent ? el.textContent + '\n' : '') + args.join(' ');
    el.scrollTop = el.scrollHeight;
  }

  function activateTier(t) {
    if (t === 'tier2') {
      overlayRoot.querySelector('#fiv-toggle-tier2').style.background = '#1f8ef1';
      overlayRoot.querySelector('#fiv-toggle-tier1').style.background = '#eee';
    } else {
      overlayRoot.querySelector('#fiv-toggle-tier1').style.background = '#1f8ef1';
      overlayRoot.querySelector('#fiv-toggle-tier2').style.background = '#eee';
    }
  }

  /***************************************************************************
   * 5) Rows UI
   ***************************************************************************/
  const ASSET_ROWS = [
    { key: 'expiry', label: 'Expiry date' },
    { key: 'lp', label: 'LP' },
    { key: 'lp_state', label: 'LP state' },
    { key: 'vin', label: 'VIN' },
    { key: 'asset_type', label: 'Asset type' },
    { key: 'ownership', label: 'Ownership' }
  ];
  const OPERATOR_ROWS = [
    { key: 'carrier_name', label: 'Carrier name' },
    { key: 'us_dot', label: 'US DOT' },
    { key: 'saac', label: 'SAAC' }
  ];

  function buildRowsUI() {
    const assetContainer = document.getElementById('fiv-asset-rows');
    const opContainer = document.getElementById('fiv-operator-rows');
    assetContainer.innerHTML = '';
    opContainer.innerHTML = '';

    ASSET_ROWS.forEach(row => {
      const rowEl = document.createElement('div');
      rowEl.style.display = 'flex';
      rowEl.style.gap = '6px';
      rowEl.style.alignItems = 'center';
      rowEl.style.marginBottom = '6px';
      rowEl.id = `fiv-row-asset-${row.key}`;
      rowEl.innerHTML = `
        <div style="width:18px;text-align:center;"><span class="fiv-status neutral">◻</span></div>
        <div style="flex:1;"><label style="font-weight:600">${row.label}</label></div>
        <div style="width:140px;"><input class="fiv-from-aap" data-key="${row.key}" readonly style="width:100%;padding:4px;border:1px solid #ddd;border-radius:4px;background:#f7f7f7;" /></div>
        <div style="width:140px;"><input class="fiv-from-doc" data-key="${row.key}" placeholder="from documents" style="width:100%;padding:4px;border:1px solid #ddd;border-radius:4px;" /></div>
        <div><button class="fiv-fill-from-aap" data-key="${row.key}" title="Copy from AAP" style="padding:4px;border-radius:4px;">↪</button></div>
      `;
      assetContainer.appendChild(rowEl);
    });

    OPERATOR_ROWS.forEach(row => {
      const rowEl = document.createElement('div');
      rowEl.style.display = 'flex';
      rowEl.style.gap = '6px';
      rowEl.style.alignItems = 'center';
      rowEl.style.marginBottom = '6px';
      rowEl.id = `fiv-row-operator-${row.key}`;
      rowEl.innerHTML = `
        <div style="width:18px;text-align:center;"><span class="fiv-status neutral">◻</span></div>
        <div style="flex:1;"><label style="font-weight:600">${row.label}</label></div>
        <div style="width:140px;"><input class="fiv-from-opt" data-key="${row.key}" readonly style="width:100%;padding:4px;border:1px solid #ddd;border-radius:4px;background:#f7f7f7;" /></div>
        <div style="width:140px;"><input class="fiv-from-doc" data-key="${row.key}" placeholder="from documents" style="width:100%;padding:4px;border:1px solid #ddd;border-radius:4px;" /></div>
        <div><button class="fiv-fill-from-opt" data-key="${row.key}" title="Copy from Optimus" style="padding:4px;border-radius:4px;">↪</button></div>
      `;
      opContainer.appendChild(rowEl);
    });

    overlayRoot.querySelectorAll('.fiv-fill-from-aap').forEach(btn => btn.addEventListener('click', (e)=>{
      const key = e.target.dataset.key;
      const inpA = overlayRoot.querySelector(`.fiv-from-aap[data-key="${key}"]`);
      const inpDoc = overlayRoot.querySelector(`.fiv-from-doc[data-key="${key}"]`);
      if (inpA && inpDoc) inpDoc.value = inpA.value;
      runCompareForKey(key);
      saveDocFieldsToStorage();
    }));
    overlayRoot.querySelectorAll('.fiv-fill-from-opt').forEach(btn => btn.addEventListener('click', (e)=>{
      const key = e.target.dataset.key;
      const inpA = overlayRoot.querySelector(`.fiv-from-opt[data-key="${key}"]`);
      const inpDoc = overlayRoot.querySelector(`.fiv-from-doc[data-key="${key}"]`);
      if (inpA && inpDoc) inpDoc.value = inpA.value;
      runCompareForKey(key);
      saveDocFieldsToStorage();
    }));
    overlayRoot.querySelectorAll('.fiv-from-doc').forEach(inp => {
      inp.addEventListener('input', (e)=>{
        runCompareForKey(e.target.dataset.key);
        saveDocFieldsToStorage();
      });
    });
  }

  // Save document field values for persistence
  function saveDocFieldsToStorage() {
    const docData = {};
    [...ASSET_ROWS, ...OPERATOR_ROWS].forEach(row => {
      const inp = overlayRoot.querySelector(`.fiv-from-doc[data-key="${row.key}"]`);
      if (inp) docData[row.key] = inp.value;
    });
    saveDocData(docData);
  }

  /***************************************************************************
   * 6) Extraction functions (unchanged unless required)
   ***************************************************************************/
  function extractFromAAP() {
    const assetId = getAssetIdFromURL();
    if (!assetId) {
      logToUI('No asset id found in URL for AAP extraction.');
      return null;
    }
    const data = {};
    try {
      data.lp = textOf(SELECTORS.aap.lp) || '';
      data.lp_state = textOf(SELECTORS.aap.lp_state) || '';
      data.vin = textOf(SELECTORS.aap.vin) || '';
      data.asset_type = textOf(SELECTORS.aap.asset_type) || '';
      data.ownership = textOf(SELECTORS.aap.ownership) || '';
      data.expiry = formatMMDDYYYY(getTodayMidnight()); // per your rule
      saveAssetData(assetId, data);
      logToUI('AAP extracted & saved for', assetId, data);

      // register unload hook to clear the asset snapshot when AAP tab is closed
      try {
        window.addEventListener('beforeunload', function fiv_aap_unload() {
          try {
            gmSet(storageKeyForAsset(assetId), null);
            removeAssetFromCurrent(assetId);
          } catch (e) { log('error clearing asset on unload', e); }
        }, { once: true });
      } catch (e) {}

    } catch (e) { logToUI('Error extracting AAP', e); }
    return data;
  }

  function extractFromOptimus() {
    const cid = getCarrierUUIDFromURL();
    if (!cid) {
      logToUI('No carrier uuid in URL for Optimus extraction.');
      return null;
    }
    const data = {};
    try {
      data.carrier_name = textOf(SELECTORS.optimus.carrier_name) || '';
      data.us_dot = textOf(SELECTORS.optimus.us_dot) || '';
      // SAAC: try array of selectors
      data.saac = '';
      try {
        const selectors = Array.isArray(SELECTORS.optimus.saac) ? SELECTORS.optimus.saac : [SELECTORS.optimus.saac];
        for (let s of selectors) {
          const val = textOf(s);
          if (val && val.trim()) { data.saac = val.trim(); break; }
        }
      } catch (e) { log('saac selector loop error', e); }

      saveCarrierData(cid, data);
      logToUI('Optimus extracted & saved for', cid, data);

      // register unload hook to clear the carrier snapshot when Optimus tab is closed
      try {
        window.addEventListener('beforeunload', function fiv_opt_unload() {
          try {
            gmSet(storageKeyForCarrier(cid), null);
            removeCarrierFromCurrent(cid);
          } catch (e) { log('error clearing carrier on unload', e); }
        }, { once: true });
      } catch (e) {}

    } catch (e) { logToUI('Error extracting Optimus', e); }
    return data;
  }

  function extractFromAAPDocsList() {
    const entries = qsa(SELECTORS.aap_docs.doc_entry);
    const results = entries.map(en => {
      const desc = (qs(SELECTORS.aap_docs.doc_description_entry, en) || {}).textContent || '';
      const date = (qs(SELECTORS.aap_docs.doc_date_entry, en) || {}).textContent || '';
      return { desc: desc.trim(), date: date.trim() };
    });
    return results;
  }

  /***************************************************************************
   * 7) Populate overlay from storage (supports current snapshot fallback + doc persistence)
   ***************************************************************************/
  function populateOverlayFromStorage() {
    const aid = getAssetIdFromURL();
    const cid = getCarrierUUIDFromURL();
    let assetData = aid ? loadAssetData(aid) : null;
    let carrierData = cid ? loadCarrierData(cid) : null;

    // fallback to current snapshot if missing
    const current = loadCurrentSnapshot();
    if (!assetData && current && current.asset) assetData = current.asset;
    if (!carrierData && current && current.carrier) carrierData = current.carrier;

    // Load document field data
    const docData = loadDocData() || {};

    ASSET_ROWS.forEach(row => {
      const inpa = overlayRoot.querySelector(`.fiv-from-aap[data-key="${row.key}"]`);
      const inpdoc = overlayRoot.querySelector(`.fiv-from-doc[data-key="${row.key}"]`);
      if (inpa) inpa.value = (assetData && assetData[row.key]) || '';
      if (inpdoc) {
        // Prioritize saved doc data, then fallback to asset data
        inpdoc.value = docData[row.key] || (assetData && assetData['doc_'+row.key]) || '';
      }
      runCompareForKey(row.key);
    });

    OPERATOR_ROWS.forEach(row => {
      const inpa = overlayRoot.querySelector(`.fiv-from-opt[data-key="${row.key}"]`);
      const inpdoc = overlayRoot.querySelector(`.fiv-from-doc[data-key="${row.key}"]`);
      if (inpa) inpa.value = (carrierData && carrierData[row.key]) || '';
      if (inpdoc) {
        // Prioritize saved doc data, then fallback to carrier data
        inpdoc.value = docData[row.key] || (carrierData && carrierData['doc_'+row.key]) || '';
      }
      runCompareForKey(row.key);
    });

    updateDocsSectionUI();
  }

  function runCompareForKey(key) {
    let aEl = overlayRoot.querySelector(`.fiv-from-aap[data-key="${key}"]`);
    let oEl = overlayRoot.querySelector(`.fiv-from-opt[data-key="${key}"]`);
    let docEl = overlayRoot.querySelector(`.fiv-from-doc[data-key="${key}"]`);
    let statusEl = overlayRoot.querySelector(`#fiv-row-asset-${key} .fiv-status`) || overlayRoot.querySelector(`#fiv-row-operator-${key} .fiv-status`);
    if (!statusEl) return;

    const left = (aEl && aEl.value) ? aEl.value : (oEl && oEl.value ? oEl.value : '');
    const right = (docEl && docEl.value) ? docEl.value : '';

    if (key === 'expiry') {
      if (!right) { setStatus(statusEl, 'red'); return; }
      const docDate = parseDateFlexible(right);
      const today = getTodayMidnight();
      if (!docDate) { setStatus(statusEl, 'red'); return; }
      if (docDate.getTime() > today.getTime()) setStatus(statusEl, 'green'); else setStatus(statusEl, 'red');
      return;
    }

    if (!left || !right) { setStatus(statusEl, 'red'); return; }
    if (normalizeText(left) === normalizeText(right)) setStatus(statusEl, 'green'); else setStatus(statusEl, 'red');
  }

  function setStatus(statusSpan, state) {
    statusSpan.classList.remove('neutral','green','red');
    statusSpan.classList.add(state);
    statusSpan.textContent = (state === 'green' ? '✔' : state === 'red' ? '✖' : '◻');
    statusSpan.style.color = (state === 'green' ? 'green' : state === 'red' ? 'red' : '#333');
    updateDocsSectionUI();
  }

  function allAssetRowsGreen() {
    return ASSET_ROWS.every(r => {
      const s = overlayRoot.querySelector(`#fiv-row-asset-${r.key} .fiv-status`);
      return s && s.classList.contains('green');
    });
  }
  function allOperatorRowsGreen() {
    return OPERATOR_ROWS.every(r => {
      const s = overlayRoot.querySelector(`#fiv-row-operator-${r.key} .fiv-status`);
      return s && s.classList.contains('green');
    });
  }

  function updateDocsSectionUI() {
    const docsSection = document.getElementById('fiv-docs-section');
    const docsCheckbox = document.getElementById('fiv-docs-checkbox');
    const info = document.getElementById('fiv-docs-info');

    if (allAssetRowsGreen() && allOperatorRowsGreen()) {
      docsSection.style.opacity = '1';
      docsSection.style.pointerEvents = 'auto';
      docsCheckbox.disabled = false;
      info.textContent = 'enabled';
      info.style.color = 'green';
    } else {
      docsSection.style.opacity = '0.5';
      docsSection.style.pointerEvents = 'none';
      docsCheckbox.disabled = true;
      docsCheckbox.checked = false;
      info.textContent = 'disabled';
      info.style.color = 'red';
    }
  }

  function onDocsCheckboxChange(e) {
    const checked = e.target.checked;
    if (checked) verifyDocumentsUploaded();
    else { e.target.checked = false; e.target.disabled = true; }
  }

  /***************************************************************************
   * 8) Documents verification
   ***************************************************************************/
  function verifyDocumentsUploaded() {
    const aid = getAssetIdFromURL();
    if (!aid) {
      logToUI('Verify docs: not on AAP asset Documents page (no asset id).');
      return;
    }
    const docEntries = extractFromAAPDocsList();
    logToUI('Docs entries found', docEntries);
    const requiredKeys = ['registration','rent_lease','title'];
    const missing = [];
    const notDated = [];
    const today = getTodayMidnight();

    requiredKeys.forEach(key => {
      const kw = DOC_KEYWORDS[key] || key;
      const found = docEntries.find(ent => ent.desc && ent.desc.toLowerCase().includes(kw));
      if (!found) missing.push(key);
      else {
        const d = parseDateFlexible(found.date || textOf(SELECTORS.aap_docs.doc_date));
        if (!d) notDated.push(key);
        else {
          if (DOC_REQUIRED_DATE_CHECK_DAYS === 0) {
            if (d.getTime() <= today.getTime()) notDated.push(key);
          } else {
            const diffDays = Math.floor((d.getTime() - today.getTime()) / (1000*60*60*24));
            if (diffDays < -DOC_REQUIRED_DATE_CHECK_DAYS) notDated.push(key);
          }
        }
      }
    });

    const docsCheckbox = document.getElementById('fiv-docs-checkbox');
    const docsList = document.getElementById('fiv-docs-list');
    docsList.innerHTML = '';

    if (missing.length === 0 && notDated.length === 0) {
      docsCheckbox.checked = true;
      docsCheckbox.disabled = false;
      docsList.innerHTML = '<div style="color:green;">All required docs found & date check OK</div>';
      const existing = loadAssetData(aid) || {};
      existing.docs_verified = true;
      saveAssetData(aid, existing);
      logToUI('Documents verification passed');
    } else {
      docsCheckbox.checked = false;
      docsCheckbox.disabled = false;
      let html = '';
      if (missing.length) html += `<div style="color:red">Missing docs: ${missing.join(', ')}</div>`;
      if (notDated.length) html += `<div style="color:orange">Docs with invalid/old date: ${notDated.join(', ')}</div>`;
      docsList.innerHTML = html;
      logToUI('Documents verification failed', missing, notDated);
    }
  }

  /***************************************************************************
   * 9) New injection functions for Anduril and FIV Communication
   ***************************************************************************/
  function dispatchInputEvent(el) {
    if (!el) return;
    el.focus && el.focus();
    ['input','change'].forEach(n => {
      const ev = new Event(n, { bubbles: true });
      el.dispatchEvent(ev);
    });
  }

  function getCurrentTier() {
    const tier2Btn = overlayRoot.querySelector('#fiv-toggle-tier2');
    return tier2Btn.style.background === 'rgb(31, 142, 241)' ? 'Tier 2' : 'Tier 1';
  }

  function submitToAnduril() {
    const payload = {};
    ASSET_ROWS.forEach(r => payload[r.key] = overlayRoot.querySelector(`.fiv-from-doc[data-key="${r.key}"]`)?.value || '');
    OPERATOR_ROWS.forEach(r => payload[r.key] = overlayRoot.querySelector(`.fiv-from-doc[data-key="${r.key}"]`)?.value || '');

    try {
      const setField = (sel, val) => {
        if (!sel) return false;
        const el = qs(sel);
        if (!el) {
          logToUI(`Anduril field not found: ${sel}`);
          return false;
        }
        el.value = val || '';
        dispatchInputEvent(el);
        return true;
      };

      const setDropdown = (sel, val) => {
        if (!sel || !val) return false;
        const el = qs(sel);
        if (!el) {
          logToUI(`Anduril dropdown not found: ${sel}`);
          return false;
        }

        // For dropdowns, try to set value directly first
        if (el.tagName === 'SELECT') {
          const option = Array.from(el.options).find(opt =>
            opt.value.toLowerCase() === val.toLowerCase() ||
            opt.textContent.toLowerCase() === val.toLowerCase()
          );
          if (option) {
            el.value = option.value;
            dispatchInputEvent(el);
            return true;
          }
        } else {
          // For custom dropdowns, try clicking approach
          try {
            el.click();
            setTimeout(() => {
              const options = document.querySelectorAll('[role="option"], .dropdown-option, .select-option');
              const matchingOption = Array.from(options).find(opt =>
                opt.textContent.toLowerCase().includes(val.toLowerCase())
              );
              if (matchingOption) matchingOption.click();
            }, 100);
          } catch (e) {
            logToUI('Error with dropdown interaction', e);
          }
        }
        return false;
      };

      // Map overlay data to Anduril fields
      setField(SELECTORS.anduril.lp, payload.lp);
      setField(SELECTORS.anduril.lp_state, payload.lp_state);
      setField(SELECTORS.anduril.vin, payload.vin);

      // Asset Type dropdown mapping
      let assetTypeValue = '';
      const assetType = payload.asset_type.toLowerCase();
      if (assetType.includes('tractor')) assetTypeValue = 'Tractor';
      else if (assetType.includes('box') || assetType.includes('truck')) assetTypeValue = 'Box Truck';
      setDropdown(SELECTORS.anduril.asset_type, assetTypeValue);

      // Ownership dropdown mapping
      let ownershipValue = '';
      const ownership = payload.ownership.toLowerCase();
      if (ownership.includes('carrier') && ownership.includes('owned')) ownershipValue = 'CARRIER_OWNED';
      else if (ownership.includes('driver') && ownership.includes('owned')) ownershipValue = 'DRIVER_OWNED';
      else if (ownership.includes('lease')) ownershipValue = 'LEASED';
      else if (ownership.includes('rental')) ownershipValue = 'RENTAL';
      else ownershipValue = 'UNKNOWN';
      setDropdown(SELECTORS.anduril.ownership, ownershipValue);

      // Case Type
      const currentTier = getCurrentTier();
      setDropdown(SELECTORS.anduril.case_type, currentTier);

      // For Tier 2 logic
      if (currentTier === 'Tier 2') {
        const assetVerified = allAssetRowsGreen();
        const operatorVerified = allOperatorRowsGreen();

        const assetStatus = assetVerified ? 'Verified from Documents' : 'Need Documentation';
        const operatorStatus = operatorVerified ? 'Verified from Documents' : 'Need Documentation';

        setDropdown(SELECTORS.anduril.asset_identity_status, assetStatus);
        setDropdown(SELECTORS.anduril.operator_authority_status, operatorStatus);

        // Case Status logic
        if (assetVerified && operatorVerified) {
          setDropdown(SELECTORS.anduril.case_status, 'Resolved');
        }
      }

      logToUI('Submitted to Anduril:', payload);
      alert('Data submitted to Anduril. Check the form fields.');
    } catch (e) {
      logToUI('Error submitting to Anduril', e);
      alert('Error submitting to Anduril. Check console for details.');
    }
  }

  // *** UPDATED: Submit to FIV Communication now uses FIRST column (auto-extracted) values ***
  function submitToFivCommunication() {
    const payload = {};
    // Use auto-extracted aap fields (first column) for asset rows
    ASSET_ROWS.forEach(r => payload[r.key] = overlayRoot.querySelector(`.fiv-from-aap[data-key="${r.key}"]`)?.value || '');
    // Use auto-extracted optimus fields (first column) for operator rows
    OPERATOR_ROWS.forEach(r => payload[r.key] = overlayRoot.querySelector(`.fiv-from-opt[data-key="${r.key}"]`)?.value || '');

    try {
      const setField = (sel, val) => {
        if (!sel) return false;
        const el = qs(sel);
        if (!el) {
          logToUI(`FIV Communication field not found: ${sel}`);
          return false;
        }
        el.value = val || '';
        dispatchInputEvent(el);
        return true;
      };

      // Map overlay data to FIV Communication fields
      setField(SELECTORS.fiv_communication.company_name, payload.carrier_name);
      setField(SELECTORS.fiv_communication.scac, payload.saac);
      setField(SELECTORS.fiv_communication.lp_number, payload.lp);
      setField(SELECTORS.fiv_communication.us_dot, payload.us_dot);
      setField(SELECTORS.fiv_communication.lp_state, payload.lp_state);

      // VIN should be exactly 17 characters
      const vinValue = payload.vin ? payload.vin.substring(0, 17) : '';
      setField(SELECTORS.fiv_communication.vin, vinValue);

      logToUI('Submitted to FIV Communication:', payload);
      alert('Data submitted to FIV Communication. Check the form fields.');
    } catch (e) {
      logToUI('Error submitting to FIV Communication', e);
      alert('Error submitting to FIV Communication', e);
    }
  }

  /***************************************************************************
   * 10) SPA Mutation observer + cross-tab sync + page-leave handling
   ***************************************************************************/
  let lastWasAAP = false;
  let lastWasOptimus = false;
  function setupMutationObservers() {
    const obs = new MutationObserver((mutations) => {
      if (window._fiv_mutation_timer) clearTimeout(window._fiv_mutation_timer);
      window._fiv_mutation_timer = setTimeout(() => {
        const isAAP = location.href.includes('aap-na.corp.amazon.com/asset');
        const isOptimus = location.href.includes('optimus-internal.amazon.com/carrier-accounts/profile');

        // If we transitioned away from AAP in this tab, clear the asset snapshot for the asset we were on.
        if (lastWasAAP && !isAAP) {
          try {
            const aid = getAssetIdFromURL();
            // get previous snapshot and clear if matches
            const cur = loadCurrentSnapshot() || {};
            if (cur.assetId) {
              // If the previous asset id exists in snapshot, remove it (we left the page)
              // This is targeted to handle SPA navigation away (same-tab)
              removeAssetFromCurrent(cur.assetId);
              gmSet(storageKeyForAsset(cur.assetId), null);
              logToUI('Detected leave from AAP - cleared asset snapshot for', cur.assetId);
            }
          } catch (e) { log('error clearing asset on SPA leave', e); }
        }

        // If we transitioned away from Optimus in this tab, clear the carrier snapshot for the carrier we were on.
        if (lastWasOptimus && !isOptimus) {
          try {
            const cur = loadCurrentSnapshot() || {};
            if (cur.carrierId) {
              removeCarrierFromCurrent(cur.carrierId);
              gmSet(storageKeyForCarrier(cur.carrierId), null);
              logToUI('Detected leave from Optimus - cleared carrier snapshot for', cur.carrierId);
            }
          } catch (e) { log('error clearing carrier on SPA leave', e); }
        }

        // Normal extraction when on pages
        if (isAAP && location.href.includes('tab=Attributes')) {
          extractFromAAP(); populateOverlayFromStorage();
        } else if (isAAP && location.href.includes('asset')) {
          // still extract (if attributes page not present) so asset info is kept up to date
          extractFromAAP(); populateOverlayFromStorage();
        }
        if (isOptimus) {
          extractFromOptimus(); populateOverlayFromStorage();
        }

        lastWasAAP = isAAP;
        lastWasOptimus = isOptimus;
      }, 600);
    });
    obs.observe(document.body, { subtree:true, childList:true, attributes:false });
    window.FIV_MUTATION_OBS = obs;
  }

  // cross-tab: try to listen to GM value changes, fallback to polling
  let lastCurrentStr = null;
  function setupCrossTabSync() {
    try {
      if (typeof GM_addValueChangeListener !== 'undefined') {
        GM_addValueChangeListener('FIV:current', function(name, oldValue, newValue, remote) {
          logToUI('GM value changed', name);
          populateOverlayFromStorage();
        });
        GM_addValueChangeListener('FIV:docdata', function(name, oldValue, newValue, remote) {
          logToUI('Doc data changed', name);
          populateOverlayFromStorage();
        });
      }
    } catch (e) {
      logToUI('GM_addValueChangeListener not available or failed', e);
    }
    // fallback polling: every 1s check current snapshot string
    setInterval(() => {
      try {
        const cur = loadCurrentSnapshot();
        const doc = loadDocData();
        const s = JSON.stringify({ cur, doc });
        if (s !== lastCurrentStr) {
          lastCurrentStr = s;
          populateOverlayFromStorage();
        }
      } catch (e) {}
    }, 1000);
  }

  /***************************************************************************
   * 11) Init
   ***************************************************************************/
  function init() {
    createOverlay();
    buildRowsUI();
    setupMutationObservers();
    setupCrossTabSync();
    setTimeout(()=> populateOverlayFromStorage(), 600);
    logToUI('FIV Overlay initialized on', location.href);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();
