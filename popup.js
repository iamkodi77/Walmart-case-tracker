'use strict';

/* =====================================================================
   CaseTrack — support case tracker (Manifest V3 extension window)
   Data is stored locally with chrome.storage.local.
   ===================================================================== */

const STORAGE_KEY = 'casetrack_cases';
const STATUSES = ['Open', 'In Progress', 'Resolved'];

/* Words that appear in almost every case and don't help matching. */
const STOPWORDS = new Set(
  ('a,an,the,and,or,of,to,in,on,for,with,is,are,was,were,be,been,it,its,this,that,these,those,' +
   'as,at,by,from,has,have,had,not,but,can,could,will,would,should,when,what,which,who,how,why,' +
   'there,their,they,them,then,than,so,such,into,about,after,before,over,under,between,per,via,' +
   'issue,issues,problem,problems,error,errors,case,cases,user,users,account,accounts,request,help').split(',')
);

/* ---------------- State ---------------- */
const state = {
  cases: [],
  search: '',
  statusFilter: 'All',
  tagFilter: null,
  editingId: null,
  viewingId: null,
  returnTo: 'list',
  detailFromForm: false,
};

/* ---------------- DOM refs ---------------- */
const $ = (id) => document.getElementById(id);
const els = {};
[
  'caseCount', 'btnNew', 'btnExport', 'btnImport', 'fileImport',
  'viewList', 'searchInput', 'btnClearSearch', 'statusFilters', 'tagFilters',
  'caseList', 'emptyState', 'btnEmptyNew', 'noResults', 'btnClearFilters',
  'viewForm', 'btnFormBack', 'formTitle', 'caseForm', 'fCaseNumber', 'fStatus',
  'fIssue', 'similarBox', 'similarList', 'fExternal', 'fInternal', 'fResolution',
  'fTags', 'btnFormCancel',
  'viewDetail', 'btnDetailBack', 'detailCaseNumber', 'detailStatus', 'detailBody',
  'detailSimilar', 'detailSimilarList', 'btnDelete', 'btnEdit', 'toast',
].forEach((id) => { els[id] = $(id); });

/* ---------------- Helpers ---------------- */
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function generateCaseNumber() {
  const existing = new Set(state.cases.map((c) => c.caseNumber.toLowerCase()));
  const base = 'CT-' + Date.now().toString(36).toUpperCase().slice(-6);
  let candidate = base;
  let n = 2;
  while (existing.has(candidate.toLowerCase())) candidate = `${base}-${n++}`;
  return candidate;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function truncate(s, n) {
  s = String(s || '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function parseTags(str) {
  return String(str || '').split(',').map((t) => t.trim()).filter(Boolean);
}

function badgeClass(status) {
  if (status === 'In Progress') return 'progress';
  if (status === 'Resolved') return 'resolved';
  return 'open';
}

function formatDateTime(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString(undefined, {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit',
  });
}

/* ---------------- Storage ---------------- */
async function loadCases() {
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    state.cases = normalizeList(data[STORAGE_KEY]);
  } catch (err) {
    state.cases = [];
  }
}

async function persist() {
  await chrome.storage.local.set({ [STORAGE_KEY]: state.cases });
}

function normalizeList(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((c) => c && typeof c === 'object').map((c) => normalizeCase(c));
}

function normalizeCase(raw) {
  const now = Date.now();
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => String(t).trim()).filter(Boolean)
    : parseTags(raw.tags);
  /* Only keep ids we generated ourselves; imported files are untrusted. */
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw.id) ? raw.id : uid();
  return {
    id,
    caseNumber: String(raw.caseNumber ?? '').trim(),
    status: STATUSES.includes(raw.status) ? raw.status : 'Open',
    issueDescription: String(raw.issueDescription ?? ''),
    externalArticle: String(raw.externalArticle ?? ''),
    internalArticle: String(raw.internalArticle ?? ''),
    finalResolution: String(raw.finalResolution ?? ''),
    tags,
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || now,
  };
}

/* Order-independent snapshot used to tell our own saves from another window's. */
function snapshot(list) {
  return JSON.stringify(list.map((c) => [
    c.id, c.caseNumber, c.status, c.issueDescription, c.externalArticle,
    c.internalArticle, c.finalResolution, c.tags, c.createdAt, c.updatedAt,
  ]));
}

/* Several CaseTrack windows can be open at once. When one of them saves,
   the others pick up the change instead of overwriting it later. */
function bindStorageSync() {
  if (!chrome.storage.onChanged) return;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEY]) return;
    const incoming = normalizeList(changes[STORAGE_KEY].newValue);
    if (snapshot(incoming) === snapshot(state.cases)) return; // this window's own save
    state.cases = incoming;
    renderAll();
    if (!els.viewDetail.hidden) {
      if (state.cases.some((c) => c.id === state.viewingId)) {
        openDetail(state.viewingId, state.detailFromForm);
      } else {
        showView('list');
        toast('That case was deleted in another window');
      }
    } else if (!els.viewForm.hidden && state.editingId &&
               !state.cases.some((c) => c.id === state.editingId)) {
      showView('list');
      toast('That case was deleted in another window');
    }
  });
}

/* ---------------- Similarity engine ---------------- */
function tokenize(text) {
  const tokens = new Set();
  String(text || '').toLowerCase().split(/[^a-z0-9]+/).forEach((tok) => {
    if (tok.length >= 3 && !STOPWORDS.has(tok)) tokens.add(tok);
  });
  return tokens;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}

function caseTokens(c) {
  return tokenize([c.caseNumber, c.issueDescription, (c.tags || []).join(' ')].join(' '));
}

function findSimilar(queryText, excludeId, limit = 3) {
  const q = tokenize(queryText);
  if (!q.size) return [];
  return state.cases
    .filter((c) => c.id !== excludeId)
    .map((c) => ({ c, score: jaccard(q, caseTokens(c)) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || b.c.updatedAt - a.c.updatedAt)
    .slice(0, limit);
}

/* ---------------- Search & filtering ---------------- */
function matchesSearch(c, q) {
  if (!q) return true;
  const hay = [
    c.caseNumber, c.status, c.issueDescription,
    c.externalArticle, c.internalArticle, c.finalResolution,
    (c.tags || []).join(' '),
  ].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((term) => hay.includes(term));
}

function getFiltered() {
  return state.cases
    .filter((c) => state.statusFilter === 'All' || c.status === state.statusFilter)
    .filter((c) => !state.tagFilter || (c.tags || []).includes(state.tagFilter))
    .filter((c) => matchesSearch(c, state.search))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/* ---------------- Rendering ---------------- */
function renderAll() {
  renderStatusFilters();
  renderTagFilters();
  renderList();
}

function renderStatusFilters() {
  const counts = { All: state.cases.length, Open: 0, 'In Progress': 0, Resolved: 0 };
  state.cases.forEach((c) => { counts[c.status] = (counts[c.status] || 0) + 1; });
  els.statusFilters.innerHTML = ['All', ...STATUSES].map((s) =>
    `<button type="button" class="pill ${state.statusFilter === s ? 'active' : ''}" data-status="${escapeHtml(s)}">${escapeHtml(s)}<span class="n">${counts[s]}</span></button>`
  ).join('');
}

function renderTagFilters() {
  const map = new Map();
  state.cases.forEach((c) => (c.tags || []).forEach((t) => map.set(t, (map.get(t) || 0) + 1)));
  const tags = [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  els.tagFilters.innerHTML = tags.map(([t, n]) =>
    `<button type="button" class="chip ${state.tagFilter === t ? 'active' : ''}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}<span class="n">${n}</span></button>`
  ).join('');
}

function cardHtml(c) {
  const tags = (c.tags || []).map((t) =>
    `<button type="button" class="chip" data-tag="${escapeHtml(t)}" title="Filter by tag">${escapeHtml(t)}</button>`
  ).join('');
  return `
    <article class="case-card" data-id="${escapeHtml(c.id)}" tabindex="0" role="button" aria-label="View case ${escapeHtml(c.caseNumber)}">
      <div class="card-top">
        <span class="card-number">${escapeHtml(c.caseNumber)}</span>
        <span class="badge badge-${badgeClass(c.status)}">${escapeHtml(c.status)}</span>
      </div>
      <p class="card-issue">${escapeHtml(c.issueDescription) || '<em>No description</em>'}</p>
      ${tags ? `<div class="card-tags">${tags}</div>` : ''}
      <p class="card-meta">Updated ${formatDateTime(c.updatedAt)}</p>
    </article>`;
}

function renderList() {
  const filtered = getFiltered();
  const hasCases = state.cases.length > 0;
  els.emptyState.hidden = hasCases;
  els.noResults.hidden = !hasCases || filtered.length > 0;
  els.caseList.hidden = !hasCases || filtered.length === 0;
  els.caseList.innerHTML = filtered.map(cardHtml).join('');
  els.caseCount.textContent = `${state.cases.length} case${state.cases.length === 1 ? '' : 's'}`;
}

function similarItemHtml({ c, score }) {
  const pct = Math.round(score * 100);
  return `
    <button type="button" class="similar-item" data-id="${escapeHtml(c.id)}" title="View case ${escapeHtml(c.caseNumber)}">
      <span class="similar-num">${escapeHtml(c.caseNumber)}</span>
      <span class="similar-snippet">${escapeHtml(truncate(c.issueDescription, 64)) || '<em>No description</em>'}</span>
      <span class="similar-score">${pct}% match</span>
    </button>`;
}

function linkify(text) {
  const esc = escapeHtml(text);
  return /^https?:\/\//i.test(text)
    ? `<a href="${esc}" target="_blank" rel="noopener noreferrer">${esc}</a>`
    : esc;
}

function detailRows(c) {
  const rows = [
    ['Issue Description', c.issueDescription, false],
    ['External Article', c.externalArticle, true],
    ['Internal Article', c.internalArticle, true],
    ['Final Resolution', c.finalResolution, false],
  ];
  let html = rows.map(([label, val, isLink]) => `
    <div class="detail-row">
      <div class="detail-label">${label}</div>
      <div class="detail-value ${val ? '' : 'empty'}">${val ? (isLink ? linkify(val) : escapeHtml(val)) : '—'}</div>
    </div>`).join('');
  html += `
    <div class="detail-row">
      <div class="detail-label">Tags</div>
      <div class="detail-value">${(c.tags || []).length
        ? (c.tags || []).map((t) => `<button type="button" class="chip" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join(' ')
        : '<span class="empty">—</span>'}</div>
    </div>
    <div class="detail-row">
      <div class="detail-label">Last Updated</div>
      <div class="detail-value">${formatDateTime(c.updatedAt)}</div>
    </div>`;
  return html;
}

/* ---------------- Views ---------------- */
function showView(name) {
  els.viewList.hidden = name !== 'list';
  els.viewForm.hidden = name !== 'form';
  els.viewDetail.hidden = name !== 'detail';
}

function openDetail(id, fromForm = false) {
  const c = state.cases.find((x) => x.id === id);
  if (!c) return;
  state.viewingId = id;
  state.detailFromForm = fromForm;
  els.detailCaseNumber.textContent = c.caseNumber;
  els.detailStatus.className = 'badge badge-' + badgeClass(c.status);
  els.detailStatus.textContent = c.status;
  els.detailBody.innerHTML = detailRows(c);
  const sims = findSimilar(
    [c.caseNumber, c.issueDescription, (c.tags || []).join(' ')].join(' '), c.id
  );
  if (sims.length) {
    els.detailSimilarList.innerHTML = sims.map(similarItemHtml).join('');
    els.detailSimilar.hidden = false;
  } else {
    els.detailSimilar.hidden = true;
  }
  showView('detail');
}

function openForm(caseId, fromDetail = false) {
  const c = caseId ? state.cases.find((x) => x.id === caseId) : null;
  state.editingId = c ? c.id : null;
  state.returnTo = fromDetail ? 'detail' : 'list';
  els.formTitle.textContent = c ? 'Edit Case' : 'New Case';
  els.fCaseNumber.value = c ? c.caseNumber : '';
  els.fStatus.value = c ? c.status : 'Open';
  els.fIssue.value = c ? c.issueDescription : '';
  els.fExternal.value = c ? c.externalArticle : '';
  els.fInternal.value = c ? c.internalArticle : '';
  els.fResolution.value = c ? c.finalResolution : '';
  els.fTags.value = c ? (c.tags || []).join(', ') : '';
  updateSimilarBox();
  showView('form');
  els.fCaseNumber.focus();
}

function closeForm() {
  if (state.returnTo === 'detail' && state.viewingId) openDetail(state.viewingId, false);
  else showView('list');
}

/* Live similar-case detection while typing a new issue (also looks at number + tags). */
let similarTimer = null;
function formQuery() {
  return [els.fCaseNumber.value, els.fIssue.value, els.fTags.value].join(' ');
}
function updateSimilarBox() {
  const sims = findSimilar(formQuery(), state.editingId);
  if (!sims.length) {
    els.similarBox.hidden = true;
    return;
  }
  els.similarList.innerHTML = sims.map(similarItemHtml).join('');
  els.similarBox.hidden = false;
}

/* ---------------- Toast ---------------- */
let toastTimer = null;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2200);
}

/* ---------------- Export / Import ---------------- */
async function exportCases() {
  if (!state.cases.length) { toast('Nothing to export'); return; }
  const payload = JSON.stringify(state.cases, null, 2);
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const filename = `casetrack-export-${new Date().toISOString().slice(0, 10)}.json`;
  try {
    if (chrome.downloads && chrome.downloads.download) {
      await chrome.downloads.download({ url, filename, saveAs: false });
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    toast(`Exported ${state.cases.length} case(s)`);
  } catch (err) {
    toast('Export failed');
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

async function importCases(file) {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : parsed.cases;
    if (!Array.isArray(list)) throw new Error('Expected a JSON array of cases');
    let added = 0, updated = 0, skipped = 0;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') { skipped++; continue; }
      const incoming = normalizeCase(raw);
      if (!incoming.caseNumber) { skipped++; continue; }
      const idx = state.cases.findIndex(
        (c) => c.caseNumber.toLowerCase() === incoming.caseNumber.toLowerCase()
      );
      if (idx >= 0) {
        state.cases[idx] = {
          ...state.cases[idx], ...incoming,
          id: state.cases[idx].id, createdAt: state.cases[idx].createdAt,
        };
        updated++;
      } else {
        state.cases.push(incoming);
        added++;
      }
    }
    await persist();
    renderAll();
    toast(`Imported ${added} new, updated ${updated}${skipped ? `, skipped ${skipped}` : ''}`);
  } catch (err) {
    toast('Import failed — invalid JSON file');
  }
}

/* ---------------- Events ---------------- */
function bindEvents() {
  /* Header */
  els.btnNew.addEventListener('click', () => openForm(null));
  els.btnExport.addEventListener('click', exportCases);
  els.btnImport.addEventListener('click', () => els.fileImport.click());
  els.fileImport.addEventListener('change', () => {
    const file = els.fileImport.files && els.fileImport.files[0];
    els.fileImport.value = '';
    if (file) importCases(file);
  });

  /* Search (instant) */
  els.searchInput.addEventListener('input', () => {
    state.search = els.searchInput.value.trim();
    els.btnClearSearch.hidden = !state.search;
    renderList();
  });
  els.btnClearSearch.addEventListener('click', () => {
    els.searchInput.value = '';
    state.search = '';
    els.btnClearSearch.hidden = true;
    renderList();
    els.searchInput.focus();
  });

  /* Status filter pills */
  els.statusFilters.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-status]');
    if (!pill) return;
    state.statusFilter = pill.dataset.status;
    renderStatusFilters();
    renderList();
  });

  /* Tag filter chips (filter bar) */
  els.tagFilters.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-tag]');
    if (!chip) return;
    state.tagFilter = state.tagFilter === chip.dataset.tag ? null : chip.dataset.tag;
    renderTagFilters();
    renderList();
  });

  /* Case list: open detail / tag filter from card */
  els.caseList.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-tag]');
    if (chip) {
      state.tagFilter = chip.dataset.tag;
      renderTagFilters();
      renderList();
      return;
    }
    const card = e.target.closest('.case-card');
    if (card) openDetail(card.dataset.id);
  });
  els.caseList.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const card = e.target.closest('.case-card');
    if (card) openDetail(card.dataset.id);
  });

  /* Empty states */
  els.btnEmptyNew.addEventListener('click', () => openForm(null));
  els.btnClearFilters.addEventListener('click', () => {
    state.search = '';
    state.statusFilter = 'All';
    state.tagFilter = null;
    els.searchInput.value = '';
    els.btnClearSearch.hidden = true;
    renderAll();
  });

  /* Form */
  els.btnFormBack.addEventListener('click', closeForm);
  els.btnFormCancel.addEventListener('click', closeForm);
  const onFormInput = () => {
    clearTimeout(similarTimer);
    similarTimer = setTimeout(updateSimilarBox, 200);
  };
  els.fIssue.addEventListener('input', onFormInput);
  els.fTags.addEventListener('input', onFormInput);
  els.fCaseNumber.addEventListener('input', onFormInput);
  els.caseForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const now = Date.now();
    const data = {
      caseNumber: els.fCaseNumber.value.trim() || generateCaseNumber(),
      status: els.fStatus.value,
      issueDescription: els.fIssue.value.trim(),
      externalArticle: els.fExternal.value.trim(),
      internalArticle: els.fInternal.value.trim(),
      finalResolution: els.fResolution.value.trim(),
      tags: parseTags(els.fTags.value),
      updatedAt: now,
    };
    if (state.editingId) {
      const idx = state.cases.findIndex((c) => c.id === state.editingId);
      if (idx >= 0) state.cases[idx] = { ...state.cases[idx], ...data };
      await persist();
      renderAll();
      toast('Case updated');
      openDetail(state.editingId);
    } else {
      state.cases.push({ id: uid(), createdAt: now, ...data });
      await persist();
      renderAll();
      toast('Case saved');
      showView('list');
    }
  });

  /* Similar-case items. Opening one from the form keeps the draft intact. */
  els.similarList.addEventListener('click', (e) => {
    const item = e.target.closest('.similar-item');
    if (item) openDetail(item.dataset.id, true);
  });
  els.detailSimilarList.addEventListener('click', (e) => {
    const item = e.target.closest('.similar-item');
    if (item) openDetail(item.dataset.id, false);
  });

  /* Detail */
  const leaveDetail = () => {
    if (state.detailFromForm) {
      state.detailFromForm = false;
      showView('form'); // draft fields are still filled in
    } else {
      showView('list');
    }
  };
  els.btnDetailBack.addEventListener('click', leaveDetail);
  els.btnEdit.addEventListener('click', () => openForm(state.viewingId, true));
  els.btnDelete.addEventListener('click', async () => {
    const c = state.cases.find((x) => x.id === state.viewingId);
    if (!c) return;
    if (!confirm(`Delete case ${c.caseNumber}? This cannot be undone.`)) return;
    state.cases = state.cases.filter((x) => x.id !== state.viewingId);
    await persist();
    renderAll();
    showView('list');
    toast('Case deleted');
  });
  els.detailBody.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-tag]');
    if (!chip) return;
    state.tagFilter = chip.dataset.tag;
    renderTagFilters();
    renderList();
    showView('list');
  });

  /* Keyboard: Escape goes back; "/" focuses search from the list */
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.viewForm.hidden) closeForm();
      else if (!els.viewDetail.hidden) leaveDetail();
    } else if (e.key === '/' && !els.viewList.hidden && document.activeElement !== els.searchInput) {
      e.preventDefault();
      els.searchInput.focus();
    }
  });
}

/* ---------------- Init ---------------- */
document.addEventListener('DOMContentLoaded', async () => {
  bindEvents();
  bindStorageSync();
  await loadCases();
  renderAll();
});
