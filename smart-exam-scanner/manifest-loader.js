/* AETHERIA — Real Remote Question Bank Manifest Loader
 * Fetches question-banks/manifest.json and loads ONLY changed/new banks by version/hash.
 * Reuses existing AETHERIA_LIVE_QB.openLiveBank() when present (NO duplicate Exam Engine!).
 * Never mutates an active FERVID attempt snapshot.
 */
(function (global) {
  'use strict';
  if (global.AETHERIA_MANIFEST_LOADER) return;

  const CACHE_KEY = 'aetheria_manifest_cache_v1';
  const MANIFEST_URL = 'question-banks/manifest.json';

  let manifest = null;
  const loadedBanks = new Map();

  const loadCache = () => {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch (_) { return {}; }
  };
  const saveCache = (obj) => {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(obj)); } catch (_) {}
  };

  function validateBankSchema(bank) {
    if (!bank || typeof bank !== 'object') return false;
    return Array.isArray(bank.mcq) || Array.isArray(bank.ds) || Array.isArray(bank.sa);
  }

  async function fetchManifest() {
    if (!location.protocol.startsWith('http')) return null;
    try {
      const res = await fetch(`${MANIFEST_URL}?v=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || !Array.isArray(data.banks)) return null;
      manifest = data;
      renderBanksInHub();
      return data;
    } catch (_) {
      return null;
    }
  }

  async function loadBank(entry) {
    if (!entry || !entry.filePath) throw new Error('Thiếu filePath trong manifest.');
    const cache = loadCache();
    const cacheKey = `${entry.bankId}_${entry.version || 'v1'}_${entry.sha256 || ''}`;
    if (loadedBanks.has(cacheKey)) return loadedBanks.get(cacheKey);
    if (cache[cacheKey] && validateBankSchema(cache[cacheKey])) {
      loadedBanks.set(cacheKey, cache[cacheKey]);
      return cache[cacheKey];
    }
    const res = await fetch(entry.filePath, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status} khi tải ${entry.filePath}`);
    const bank = await res.json();
    if (!validateBankSchema(bank)) throw new Error('JSON ngân hàng đề không đúng schema.');
    cache[cacheKey] = bank;
    saveCache(cache);
    loadedBanks.set(cacheKey, bank);
    return bank;
  }

  function resolveAssetUrl(img, assetBase) {
    if (!img) return '';
    const s = String(img).trim();
    if (/^(https?:\/\/|data:image\/(png|jpeg|webp);base64,)/i.test(s)) return s;
    if (!assetBase) return s;
    const base = assetBase.endsWith('/') ? assetBase : (assetBase + '/');
    const clean = s.replace(/^(\.\/|assets\/)/i, '');
    return base + clean;
  }

  function hydrateBankAssets(bank, assetBase) {
    if (!assetBase) return bank;
    const mapQ = (q) => q && q.img ? Object.assign({}, q, { img: resolveAssetUrl(q.img, assetBase) }) : q;
    return Object.assign({}, bank, {
      mcq: Array.isArray(bank.mcq) ? bank.mcq.map(mapQ) : [],
      ds: Array.isArray(bank.ds) ? bank.ds.map(mapQ) : [],
      sa: Array.isArray(bank.sa) ? bank.sa.map(mapQ) : []
    });
  }

  async function openManifestBank(entry) {
    try {
      const rawBank = await loadBank(entry);
      const bank = hydrateBankAssets(rawBank, entry.assetBasePath || '');
      const launch = () => {
        if (global.AETHERIA_LIVE_QB && typeof global.AETHERIA_LIVE_QB.openLiveBank === 'function') {
          global.AETHERIA_LIVE_QB.openLiveBank(bank);
        } else if (typeof global.showToast === 'function') {
          global.showToast(`Đã tải đề "${bank.title || entry.bankId}" (${(bank.mcq || []).length} MCQ)`);
        }
      };
      if (typeof global.aeRunCountdown321 === 'function') {
        global.aeRunCountdown321(`Sẵn sàng: ${bank.title || entry.bankId}`, launch);
      } else {
        launch();
      }
    } catch (err) {
      if (typeof global.showToast === 'function') global.showToast('❌ ' + String(err.message || err));
    }
  }

  function buildBankCard(entry) {
    const card = document.createElement('div');
    card.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:12px 15px;border-radius:14px;background:#FFFFFF;color:#292438;border:1px solid #E3DAF0;border-left:4px solid #6D4AE8';
    card.innerHTML =
      `<div><b style="color:#4A2FA8;font-size:13.2px">📦 ${String(entry.title || entry.bankId)}</b>` +
      `<div style="font-size:11.5px;color:#5F5873">${entry.subject || 'Đề ngoài'} · ${entry.questionCount || 0} câu · ${entry.version || 'v1'}</div></div>` +
      `<button type="button" style="padding:7px 14px;border-radius:10px;border:0;background:#6D4AE8;color:#fff;font-weight:800;font-size:12px;cursor:pointer">▶ Làm ngay</button>`;
    card.querySelector('button').onclick = () => openManifestBank(entry);
    return card;
  }

  function renderBanksInPracticeHome() {
    const home = document.getElementById('mainView');
    if (!home || !manifest || !Array.isArray(manifest.banks) || !manifest.banks.length) return;
    // Show inside home/practice view ONLY (don't inject into stats/cloud/active question)
    if (document.getElementById('activeQuestionCard')) return;
    let box = document.getElementById('aeManifestPracticeBox');
    if (!box) {
      box = document.createElement('div');
      box.id = 'aeManifestPracticeBox';
      box.style.cssText = 'display:grid;gap:8px;margin-bottom:14px';
      home.insertBefore(box, home.firstChild);
    }
    box.replaceChildren();
    const hdr = document.createElement('div');
    hdr.style.cssText = 'font-size:12px;font-weight:800;opacity:0.85;letter-spacing:0.03em';
    hdr.textContent = '📚 ĐỀ MỚI CẬP NHẬT (LUYỆN TẬP & FERVID)';
    box.appendChild(hdr);
    manifest.banks.forEach(entry => {
      if (entry.publicationStatus && entry.publicationStatus !== 'published') return;
      box.appendChild(buildBankCard(entry));
    });
  }

  function injectIntoBaiHocList() {
    if (!manifest || !Array.isArray(manifest.banks) || !manifest.banks.length) return;
    // Find ALL containers showing the BÀI HỌC list (main #sidebarNav + floating BÀI HỌC dock from screenshot)
    const targets = [];
    const sbNav = document.getElementById('sidebarNav');
    if (sbNav) targets.push(sbNav);
    document.querySelectorAll('div, aside, nav').forEach(el => {
      if (el.id === 'sidebarNav' || targets.includes(el)) return;
      const firstTxt = (el.firstElementChild && el.firstElementChild.textContent || '').trim();
      if (/^B[ÀA]I\s*H[ỌO]C\b/i.test(firstTxt) && el.children.length >= 2 && el.children.length <= 40) {
        targets.push(el);
      }
    });

    targets.forEach(container => {
      manifest.banks.forEach(entry => {
        if (entry.publicationStatus && entry.publicationStatus !== 'published') return;
        const itemId = 'ae-manifest-nav-' + entry.bankId;
        if (container.querySelector('[data-ae-bank="' + entry.bankId + '"]')) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('data-ae-bank', entry.bankId);
        btn.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:9px 11px;margin-top:4px;border-radius:12px;border:1px solid rgba(109,74,232,0.28);background:rgba(109,74,232,0.08);color:inherit;font-size:12.5px;font-weight:700;cursor:pointer;line-height:1.3;';
        btn.title = `${entry.title} (${entry.questionCount || 0} câu)`;
        btn.textContent = `📘 ${String(entry.title || entry.bankId).replace(/^LỊCH SỬ 12\s*·\s*/i, 'Sử 12 · ').replace(/^HÓA 12\s*·\s*/i, 'Hóa 12 · ').slice(0, 34)}`;
        btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openManifestBank(entry); };
        container.appendChild(btn);
      });
    });
  }

  function renderBanksInHub() {
    renderBanksInPracticeHome();
    injectIntoBaiHocList();
    const body = document.getElementById('r5mBody');
    if (!body || !manifest || !Array.isArray(manifest.banks) || !manifest.banks.length) return;
    const activeTab = document.querySelector('#r5mTabs .r5m-tab.active');
    if (!activeTab || !activeTab.textContent.includes('Làm trắc nghiệm')) return;

    let box = document.getElementById('aeManifestBanksBox');
    if (!box) {
      box = document.createElement('div');
      box.id = 'aeManifestBanksBox';
      box.style.cssText = 'display:grid;gap:8px;margin-bottom:10px';
      const anchor = document.getElementById('fvSortBar');
      if (anchor && anchor.nextSibling) body.insertBefore(box, anchor.nextSibling);
      else body.insertBefore(box, body.firstChild);
    }
    box.replaceChildren();
    manifest.banks.forEach(entry => {
      if (entry.publicationStatus && entry.publicationStatus !== 'published') return;
      box.appendChild(buildBankCard(entry));
    });
  }

  global.AETHERIA_MANIFEST_LOADER = {
    MANIFEST_URL,
    fetchManifest,
    loadBank,
    openManifestBank,
    getManifest: () => manifest
  };

  if (document.body) {
    setTimeout(fetchManifest, 900);
    document.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('#r5mNavBtn, #r5mTabs .r5m-tab')) {
        setTimeout(renderBanksInHub, 100);
      } else if (e.target && e.target.closest && e.target.closest('#sidebarNav, .mobile-menu-btn')) {
        setTimeout(injectIntoBaiHocList, 180);
      }
    }, true);
  }
})(window);
