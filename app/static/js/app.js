// ═══════════════════════════════════════════════════════════════════════════
//  app.js  ─  API client, router, sidebar, toasts, modal core, dashboard
// ═══════════════════════════════════════════════════════════════════════════

// ── State ──────────────────────────────────────────────────────────────────
const S = {
  route: 'dashboard',
  routeParam: null,
  locations: [],   // flat list
  categories: [],
  tags: [],
  sidebarExpandedIds: new Set(),
  selectMode: false,      // bulk-select on item grids
  selected: new Set(),
  navSeq: 0,              // bumps on every navigate(); stale renders are dropped
};

// ── API helpers ────────────────────────────────────────────────────────────
const api = {
  async _fetch(method, path, body, withTotal = false) {
    const url = '/api' + path;
    const opts = { method, headers: {} };
    if (body !== undefined && !(body instanceof FormData)) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    } else if (body instanceof FormData) {
      opts.body = body;
    }
    const res = await fetch(url, opts);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(err.detail || res.statusText);
    }
    if (res.status === 204) return null;
    const data = await res.json();
    if (withTotal) return { data, total: parseInt(res.headers.get('X-Total-Count') || data.length, 10) };
    return data;
  },
  get:    (p)      => api._fetch('GET', p),
  getPage:(p)      => api._fetch('GET', p, undefined, true),  // -> {data, total}
  post:   (p, b)   => api._fetch('POST', p, b),
  put:    (p, b)   => api._fetch('PUT', p, b),
  delete: (p)      => api._fetch('DELETE', p),
  upload: (p, fd)  => api._fetch('POST', p, fd),
};

// ── Toast ──────────────────────────────────────────────────────────────────
// action: optional { label, fn } shows a button (e.g. Undo) and keeps the toast up longer
function toast(msg, type = 'info', action = null) {
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${icons[type]}</span><span>${esc(msg)}</span>`;
  const dismiss = () => {
    if (!el.isConnected) return;
    el.style.animation = 'toast-out 0.3s ease forwards';
    setTimeout(() => el.remove(), 300);
  };
  if (action) {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = action.label;
    btn.onclick = async () => { btn.disabled = true; dismiss(); await action.fn(); };
    el.appendChild(btn);
  }
  document.getElementById('toast-container').appendChild(el);
  setTimeout(dismiss, action ? 8000 : 3000);
}

// ── Modal ──────────────────────────────────────────────────────────────────
// sticky: clicking outside won't close it (use for forms, so typing isn't lost)
let _modalSticky = false;
function openModal(html, wide = false, sticky = false) {
  _modalSticky = sticky;
  const mc = document.getElementById('modal-container');
  mc.className = wide ? 'modal modal-wide' : 'modal';
  document.getElementById('modal-content').innerHTML = html;
  document.getElementById('modal-overlay').classList.remove('hidden');
}
function closeModal() {
  document.getElementById('modal-overlay').classList.add('hidden');
  document.getElementById('modal-content').innerHTML = '';
}
function handleOverlayClick(e) {
  if (e.target !== document.getElementById('modal-overlay')) return;
  if (_modalSticky) { toast('Use Cancel or × to close this form', 'info'); return; }
  closeModal();
}

// ── Sidebar ────────────────────────────────────────────────────────────────
function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebar-overlay').classList.toggle('active');
}
function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('active');
}

async function loadSidebarTree() {
  try {
    const tree = await api.get('/locations');
    const el = document.getElementById('sidebar-tree');
    el.innerHTML = renderTreeNodes(tree, 0);
    highlightSidebarLocation();
  } catch(e) {
    document.getElementById('sidebar-tree').innerHTML =
      '<div style="padding:12px;color:var(--text-3);font-size:12px">Could not load</div>';
  }
}

function renderTreeNodes(nodes, depth) {
  if (!nodes || !nodes.length) return '';
  return nodes.map(n => {
    const hasChildren = n.children && n.children.length > 0;
    const isOpen = S.sidebarExpandedIds.has(n.id);
    return `
      <div class="tree-node">
        <div class="tree-node-row" id="tree-${n.id}" onclick="onTreeNodeClick(event,${n.id},${hasChildren})">
          <button class="tree-toggle ${isOpen ? 'open' : ''}" style="visibility:${hasChildren ? 'visible' : 'hidden'}"
                  onclick="toggleTreeNode(event,${n.id})">▶</button>
          <span class="tree-icon">${n.icon || '📦'}</span>
          <span class="tree-label">${esc(n.name)}</span>
          ${n.item_count ? `<span class="tree-count">${n.item_count}</span>` : ''}
        </div>
        ${hasChildren ? `<div class="tree-children" id="tree-ch-${n.id}" style="display:${isOpen?'block':'none'}">${renderTreeNodes(n.children, depth+1)}</div>` : ''}
      </div>`;
  }).join('');
}

function toggleTreeNode(e, id) {
  e.stopPropagation();
  const ch = document.getElementById(`tree-ch-${id}`);
  const btn = e.currentTarget;
  if (!ch) return;
  const open = ch.style.display !== 'none';
  ch.style.display = open ? 'none' : 'block';
  btn.classList.toggle('open', !open);
  if (!open) S.sidebarExpandedIds.add(id);
  else S.sidebarExpandedIds.delete(id);
}

function onTreeNodeClick(e, id, hasChildren) {
  navigate('location', id);
}

function highlightSidebarLocation() {
  document.querySelectorAll('.tree-node-row').forEach(el => el.classList.remove('active'));
  if (S.route === 'location' && S.routeParam) {
    const el = document.getElementById(`tree-${S.routeParam}`);
    if (el) { el.classList.add('active'); expandToNode(S.routeParam); }
  }
}

function expandToNode(id) {
  // expand all ancestors
  const findParent = (nodes, target) => {
    for (const n of nodes) {
      if (n.id === target) return [];
      for (const c of (n.children || [])) {
        const path = findParent([c], target);
        if (path !== null) return [n.id, ...path];
      }
    }
    return null;
  };
}

// ── Router ──────────────────────────────────────────────────────────────────
function setActiveNav(route) {
  document.querySelectorAll('.nav-link').forEach(el => el.classList.remove('active'));
  const map = { dashboard:'nav-dashboard', locations:'nav-locations', items:'nav-items', search:'nav-search', settings:'nav-settings', location:'nav-locations' };
  const el = document.getElementById(map[route]);
  if (el) el.classList.add('active');
}

// Routes with a simple param are mirrored in the URL (#/location/5) so the
// back button, bookmarks and QR labels work.
function routeToHash(route, param) {
  if (route === 'location' && param) return `#/location/${param}`;
  if (route === 'search' && param) return `#/search/${encodeURIComponent(param)}`;
  if (['locations', 'items', 'search', 'settings'].includes(route)) return `#/${route}`;
  return '#/';
}
function hashToRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const r = parts[0] || 'dashboard';
  if (r === 'location' && /^\d+$/.test(parts[1] || '')) return ['location', parseInt(parts[1], 10)];
  if (r === 'search') return ['search', decodeURIComponent(parts.slice(1).join('/'))];
  if (['locations', 'items', 'settings', 'dashboard'].includes(r)) return [r, null];
  return ['dashboard', null];
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || _modalSticky) return;
  if (!document.getElementById('modal-overlay').classList.contains('hidden')) closeModal();
});

window.addEventListener('hashchange', () => {
  const [r, p] = hashToRoute();
  if (!_modalSticky) closeModal();
  if (location.hash !== routeToHash(S.route, S.routeParam)) navigate(r, p);
});

async function navigate(route, param = null) {
  const sameRoute = route === S.route;
  if (!sameRoute || param !== S.routeParam) exitSelectMode(false);
  S.route = route;
  S.routeParam = param;
  S.navSeq++;
  const h = routeToHash(route, typeof param === 'object' ? null : param);
  if (location.hash !== h) history[sameRoute ? 'replaceState' : 'pushState'](null, '', h);
  setActiveNav(route);
  highlightSidebarLocation();
  closeSidebar();

  const qs = document.getElementById('quick-search');
  if (qs) {
    if (route !== 'search') {
      qs.value = '';
    } else if (param !== null) {
      qs.value = param;
    }
  }

  const main = document.getElementById('main-content');
  main.innerHTML = '<div class="loader"><div class="spinner"></div> Loading…</div>';
  try {
    switch (route) {
      case 'dashboard':  await renderDashboard(); break;
      case 'locations':  await renderLocations(); break;
      case 'location':   await renderLocationDetail(param); break;
      case 'items':      await renderItems(param || {}); break;
      case 'search':     await renderSearch(param || ''); break;
      case 'settings':   await renderSettings(); break;
      default:           await renderDashboard();
    }
  } catch(e) {
    main.innerHTML = `<div class="empty-state"><div class="empty-icon">⚠️</div><div class="empty-title">Error</div><div class="empty-text">${e.message}</div></div>`;
  }
}

// ── Shared data loaders ────────────────────────────────────────────────────
async function refreshShared() {
  // Use allSettled so one failing endpoint doesn't kill the rest
  const [locs, cats, tgs] = await Promise.allSettled([
    api.get('/locations/flat'),
    api.get('/categories'),
    api.get('/tags'),
  ]);
  S.locations  = locs.status  === 'fulfilled' ? locs.value  : [];
  S.categories = cats.status  === 'fulfilled' ? cats.value  : [];
  S.tags       = tgs.status   === 'fulfilled' ? tgs.value   : [];
  if (locs.status === 'rejected') console.error('locations/flat failed:', locs.reason);
  if (cats.status === 'rejected') console.error('categories failed:', cats.reason);
  if (tgs.status  === 'rejected') console.error('tags failed:', tgs.reason);
}

// ── Quick search (topbar) ─────────────────────────────────────────────────
let _qsTimer;
function onQuickSearch(val) {
  clearTimeout(_qsTimer);
  _qsTimer = setTimeout(() => {
    const si = document.getElementById('search-input-big');
    if (S.route === 'search' && si) {
      si.value = val;
      doSearch();
    } else {
      navigate('search', val);
    }
  }, 200);
}

// ── Helper: escape HTML ────────────────────────────────────────────────────
function esc(str) {
  if (!str) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function formatBytes(b) {
  if (!b) return '';
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b/1024).toFixed(1) + ' KB';
  return (b/1048576).toFixed(1) + ' MB';
}

function locationPath(locId) {
  if (!locId) return '';
  const map = {};
  S.locations.forEach(l => map[l.id] = l);
  const parts = [];
  let cur = map[locId];
  while (cur) { parts.unshift(cur.name); cur = map[cur.parent_id]; }
  return parts.join(' › ');
}

function locationPathIndented(flat) {
  // returns flat list with depth for <select> options
  const map = {}, roots = [], children = {};
  flat.forEach(l => { map[l.id] = l; children[l.id] = []; });
  flat.forEach(l => { if (l.parent_id) children[l.parent_id].push(l); else roots.push(l); });
  const result = [];
  const walk = (nodes, depth) => nodes.forEach(n => {
    result.push({ ...n, depth });
    walk(children[n.id] || [], depth + 1);
  });
  walk(roots, 0);
  return result;
}

// ── Item card HTML ─────────────────────────────────────────────────────────
function itemCardHtml(item) {
  const src = item.thumb_path || item.image_path;
  const imgHtml = src
    ? `<div class="item-card-img"><img src="/uploads/${src}" alt="${esc(item.name)}" loading="lazy" decoding="async"
         onerror="if(!this.dataset.f){this.dataset.f=1;this.src='/uploads/${item.image_path}'}" /></div>`
    : `<div class="item-card-img">📦</div>`;
  const sel = S.selected.has(item.id);
  const locPath = locationPath(item.location_id);
  const catBadge = item.category
    ? `<span class="badge badge-cat" style="background:${item.category.color||'#6366f1'}22;color:${item.category.color||'#6366f1'}">${esc(item.category.icon||'')} ${esc(item.category.name)}</span>`
    : '';
  const tagHtml = (item.tags||[]).slice(0,3).map(t => `<span class="tag">${esc(t.name)}</span>`).join('');
  const more = item.tags && item.tags.length > 3 ? `<span class="tag">+${item.tags.length-3}</span>` : '';
  return `
    <div class="item-card ${sel ? 'selected' : ''}" data-item-id="${item.id}" onclick="onItemCardClick(event, ${item.id})">
      ${S.selectMode ? `<div class="item-card-check">${sel ? '✓' : ''}</div>` : ''}
      ${imgHtml}
      <div class="item-card-body">
        <div class="item-card-name">${esc(item.name)}</div>
        ${locPath ? `<div class="item-card-location">📍 ${esc(locPath)}</div>` : ''}
        <div class="item-card-footer">
          ${catBadge}
          ${tagHtml}${more}
          <span class="badge badge-qty" style="margin-left:auto">×${item.quantity}</span>
        </div>
      </div>
    </div>`;
}

function onItemCardClick(e, id) {
  if (!S.selectMode) { openItemDetail(id); return; }
  if (S.selected.has(id)) S.selected.delete(id); else S.selected.add(id);
  const card = e.currentTarget;
  const on = S.selected.has(id);
  card.classList.toggle('selected', on);
  const chk = card.querySelector('.item-card-check');
  if (chk) chk.textContent = on ? '✓' : '';
  renderBulkBar();
}

// ── Bulk select ────────────────────────────────────────────────────────────
function enterSelectMode() {
  S.selectMode = true;
  S.selected.clear();
  navigate(S.route, S.routeParam);
}
function exitSelectMode(rerender = true) {
  if (!S.selectMode) return;
  S.selectMode = false;
  S.selected.clear();
  renderBulkBar();
  if (rerender) navigate(S.route, S.routeParam);
}
function selectAllVisible() {
  document.querySelectorAll('.item-card[data-item-id]').forEach(c => {
    S.selected.add(parseInt(c.dataset.itemId, 10));
    c.classList.add('selected');
    const chk = c.querySelector('.item-card-check'); if (chk) chk.textContent = '✓';
  });
  renderBulkBar();
}
function selectButtonHtml() {
  return S.selectMode
    ? `<button class="btn btn-ghost btn-sm" onclick="selectAllVisible()">Select all</button>
       <button class="btn btn-ghost btn-sm" onclick="exitSelectMode()">Done</button>`
    : `<button class="btn btn-ghost btn-sm" onclick="enterSelectMode()">☑️ Select</button>`;
}
function renderBulkBar() {
  let bar = document.getElementById('bulk-bar');
  if (!S.selectMode) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'bulk-bar';
    bar.className = 'bulk-bar';
    document.body.appendChild(bar);
  }
  const n = S.selected.size;
  bar.innerHTML = `
    <span class="bulk-count">${n} selected</span>
    <button class="btn btn-primary btn-sm" ${n ? '' : 'disabled'} onclick="openBulkMoveModal()">📍 Move</button>
    <button class="btn btn-ghost btn-sm" ${n ? '' : 'disabled'} onclick="openBulkCategoryModal()">🏷️ Category</button>
    <button class="btn btn-danger btn-sm" ${n ? '' : 'disabled'} onclick="bulkTrashSelected()">🗑️ Trash</button>
    <button class="btn btn-ghost btn-sm" onclick="exitSelectMode()">Cancel</button>`;
}

// ── Dashboard ──────────────────────────────────────────────────────────────
async function renderDashboard() {
  const seq = S.navSeq;  // ignore this render if the user has navigated away
  const [statsRes] = await Promise.allSettled([
    api.get('/stats'),
  ]);
  await refreshShared();

  const stats  = statsRes.status  === 'fulfilled' ? statsRes.value  : { total_items:0, total_locations:0, total_categories:0, total_tags:0 };

  const statCards = [
    { icon:'📦', value: stats.total_items },
    { icon:'📍', value: stats.total_locations },
    { icon:'🏷️', value: stats.total_categories },
    { icon:'🔖', value: stats.total_tags },
  ].map(s => `
    <div class="stat-card compact">
      <div class="stat-icon-compact">${s.icon}</div>
      <div class="stat-value-compact">${s.value}</div>
    </div>`).join('');

  const catHtml = S.categories.length
    ? `<div class="locations-grid">${S.categories.map(c => `
        <div class="location-card" onclick="navigate('items', {category_id: ${c.id}})">
          <div class="location-card-icon" style="color: ${c.color || 'inherit'}">${esc(c.icon || '🏷️')}</div>
          <div class="location-card-name">${esc(c.name)}</div>
        </div>`).join('')}</div>`
    : `<div class="empty-state"><div class="empty-icon">🏷️</div><div class="empty-title">No categories found</div><div class="empty-text">Add your first category in settings.</div></div>`;

  const trashNote = stats.trash_count
    ? `<div class="trash-note" onclick="window._settingsSection='trash';navigate('settings')">🗑️ ${stats.trash_count} item${stats.trash_count!==1?'s':''} in the Trash — tap to review</div>`
    : '';

  if (seq !== S.navSeq) return;
  document.getElementById('main-content').innerHTML = `
    <div class="stats-row">${statCards}</div>
    ${trashNote}
    <div class="section" style="margin-top:24px">
      <div class="section-header">
        <div class="section-title">Categories</div>
        <button class="btn btn-ghost btn-sm" onclick="navigate('items')">View All Items →</button>
      </div>
      ${catHtml}
    </div>`;
}

// ── Theme ──────────────────────────────────────────────────────────────────
function currentTheme() {
  try { return localStorage.getItem('homeasset_theme') || 'indigo'; } catch { return 'indigo'; }
}
function changeTheme(themeName) {
  if (themeName === 'indigo') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', themeName);
  try { localStorage.setItem('homeasset_theme', themeName); } catch {}
}
function loadTheme() { changeTheme(currentTheme()); }

// ── Init ───────────────────────────────────────────────────────────────────
async function init() {
  loadTheme();
  await refreshShared();
  loadSidebarTree();
  const [r, p] = hashToRoute();
  navigate(r, p);
}

window.addEventListener('DOMContentLoaded', init);
