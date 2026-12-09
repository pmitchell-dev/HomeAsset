// ═══════════════════════════════════════════════════════════════════════════
//  views.js  ─  Locations, Items, Search, Settings, Item Detail, Add/Edit modals
// ═══════════════════════════════════════════════════════════════════════════

// ── Locations browser ──────────────────────────────────────────────────────
async function renderLocations() {
  const seq = S.navSeq;  // ignore this render if the user has navigated away
  const tree = await api.get('/locations');
  await refreshShared();

  const locCards = (nodes, parentName) => nodes.map(n => `
    <div class="location-card" onclick="navigate('location',${n.id})">
      <div class="location-card-icon">${n.icon||'📦'}</div>
      <div class="location-card-name">${esc(n.name)}</div>
      <div class="location-card-count">${n.item_count} item${n.item_count!==1?'s':''} · ${n.children.length} sub-location${n.children.length!==1?'s':''}</div>
    </div>`).join('');

  const html = tree.length
    ? `<div class="locations-grid">${locCards(tree)}</div>`
    : `<div class="empty-state"><div class="empty-icon">📍</div><div class="empty-title">No locations yet</div><div class="empty-text">Add your first location to start organizing.</div></div>`;

  if (seq !== S.navSeq) return;
  document.getElementById('main-content').innerHTML = `
    <div class="page-header">
      <div><div class="page-title">📍 Locations</div></div>
      <div class="page-header-actions">
        <button class="btn btn-primary" onclick="openLocationModal()">+ Add Location</button>
      </div>
    </div>
    ${html}`;
}

async function renderLocationDetail(id) {
  const seq = S.navSeq;  // ignore this render if the user has navigated away
  const [loc, items] = await Promise.all([
    api.get(`/locations/${id}`),
    api.get(`/items?location_id=${id}`),
  ]);
  await refreshShared();

  // Build breadcrumb
  const crumbs = await buildBreadcrumb(id);
  const breadcrumbHtml = crumbs.map((c,i) =>
    i < crumbs.length-1
      ? `<span class="breadcrumb-item" onclick="navigate('location',${c.id})">${esc(c.name)}</span><span class="breadcrumb-sep">›</span>`
      : `<span class="breadcrumb-current">${esc(c.name)}</span>`
  ).join('');

  const subLocHtml = loc.children.length
    ? `<div class="section">
        <div class="section-header"><div class="section-title">Sub-Locations</div></div>
        <div class="locations-grid">
          ${loc.children.map(c=>`
            <div class="location-card" onclick="navigate('location',${c.id})">
              <div class="location-card-icon">${c.icon||'📦'}</div>
              <div class="location-card-name">${esc(c.name)}</div>
              <div class="location-card-count">${c.item_count} item${c.item_count!==1?'s':''}</div>
            </div>`).join('')}
        </div></div>`
    : '';

  const itemsHtml = items.length
    ? `<div class="items-grid">${items.map(itemCardHtml).join('')}</div>`
    : `<div class="empty-state"><div class="empty-icon">📦</div><div class="empty-title">No items here</div><div class="empty-text">Add an item to this location.</div></div>`;

  if (seq !== S.navSeq) return;
  document.getElementById('main-content').innerHTML = `
    <div class="breadcrumb">
      <span class="breadcrumb-item" onclick="navigate('locations')">📍 Locations</span>
      <span class="breadcrumb-sep">›</span>
      ${breadcrumbHtml}
    </div>
    <div class="page-header">
      <div>
        <div class="page-title">${loc.icon||'📦'} ${esc(loc.name)}</div>
        ${loc.description ? `<div class="page-subtitle">${esc(loc.description)}</div>` : ''}
      </div>
      <div class="page-header-actions">
        ${items.length ? selectButtonHtml() : ''}
        <button class="btn btn-ghost btn-sm" onclick="openQrLabels(${id})">🏷️ QR Labels</button>
        <button class="btn btn-ghost btn-sm" onclick="openLocationModal(${id})">✏️ Edit</button>
        <button class="btn btn-ghost btn-sm" onclick="openLocationModal(null,${id})">+ Sub-Location</button>
        <button class="btn btn-primary btn-sm" onclick="openAddItemModal(${id})">+ Add Item</button>
      </div>
    </div>
    ${subLocHtml}
    <div class="section">
      <div class="section-header">
        <div class="section-title">Items (${items.length})</div>
      </div>
      ${itemsHtml}
    </div>`;
  renderBulkBar();
}

async function buildBreadcrumb(id) {
  const flat = S.locations;
  const map = {};
  flat.forEach(l => map[l.id] = l);
  const parts = [];
  let cur = map[id];
  while (cur) { parts.unshift(cur); cur = map[cur.parent_id]; }
  return parts;
}

// ── Items list ─────────────────────────────────────────────────────────────
const ITEMS_PAGE = 60;

function _itemsQuery(filters, offset) {
  const qs = [`limit=${ITEMS_PAGE}`, `offset=${offset}`];
  if (filters.location_id) qs.push(`location_id=${filters.location_id}`);
  if (filters.category_id) qs.push(`category_id=${filters.category_id}`);
  if (filters.tag_ids) qs.push(`tag_ids=${filters.tag_ids}`);
  return '/items?' + qs.join('&');
}

async function renderItems(filters = {}) {
  const seq = S.navSeq;  // ignore this render if the user has navigated away
  await refreshShared();
  const { data: items, total } = await api.getPage(_itemsQuery(filters, 0));
  window._itemsLoaded = items.length;

  const locOptions = `<option value="">All Locations</option>` +
    locationPathIndented(S.locations).map(l => `<option value="${l.id}" ${filters.location_id==l.id?'selected':''}>${'—'.repeat(l.depth)} ${esc(l.name)}</option>`).join('');
  const catOptions = `<option value="">All Categories</option>` +
    S.categories.map(c => `<option value="${c.id}" ${filters.category_id==c.id?'selected':''}>${esc(c.icon||'')} ${esc(c.name)}</option>`).join('');

  const itemsHtml = items.length
    ? `<div class="items-grid" id="items-grid">${items.map(itemCardHtml).join('')}</div>
       ${_loadMoreHtml(items.length, total, 'loadMoreItems()')}`
    : `<div class="empty-state"><div class="empty-icon">📦</div><div class="empty-title">No items found</div><div class="empty-text">Try adjusting filters or add a new item.</div></div>`;

  if (seq !== S.navSeq) return;
  document.getElementById('main-content').innerHTML = `
    <div class="page-header">
      <div><div class="page-title">📦 All Items</div><div class="page-subtitle">${total} item${total!==1?'s':''}</div></div>
      <div class="page-header-actions">
        ${items.length ? selectButtonHtml() : ''}
        <button class="btn btn-primary" onclick="openAddItemModal()">+ Add Item</button>
      </div>
    </div>
    <div class="filter-bar">
      <span class="filter-label">Filter:</span>
      <select onchange="renderItems({...currentFilters(), location_id:this.value||null})">${locOptions}</select>
      <select onchange="renderItems({...currentFilters(), category_id:this.value||null})">${catOptions}</select>
    </div>
    ${itemsHtml}`;

  window._currentFilters = filters;
  renderBulkBar();
}

function _loadMoreHtml(shown, total, onclick) {
  if (shown >= total) return '';
  return `<div class="load-more" id="load-more">
    <span>Showing ${shown} of ${total}</span>
    <button class="btn btn-ghost btn-sm" onclick="${onclick}">Load more</button>
  </div>`;
}

async function loadMoreItems() {
  const btn = document.querySelector('#load-more button'); if (btn) btn.disabled = true;
  try {
    const { data, total } = await api.getPage(_itemsQuery(currentFilters(), window._itemsLoaded || 0));
    window._itemsLoaded = (window._itemsLoaded || 0) + data.length;
    document.getElementById('items-grid').insertAdjacentHTML('beforeend', data.map(itemCardHtml).join(''));
    const lm = document.getElementById('load-more');
    lm.outerHTML = _loadMoreHtml(window._itemsLoaded, total, 'loadMoreItems()') || '<div id="load-more"></div>';
  } catch (e) { toast(e.message, 'error'); if (btn) btn.disabled = false; }
}

function currentFilters() { return window._currentFilters || {}; }

// ── Search ─────────────────────────────────────────────────────────────────
async function renderSearch(prefill = '') {
  const seq = S.navSeq;  // ignore this render if the user has navigated away
  await refreshShared();

  const catChips = S.categories.map(c => `
    <span class="tag-chip" id="cc-${c.id}" onclick="toggleSearchCategory(${c.id})">${esc(c.icon||'')} ${esc(c.name)}</span>`
  ).join('');

  if (seq !== S.navSeq) return;
  document.getElementById('main-content').innerHTML = `
    <div class="page-header"><div class="page-title">🔍 Search</div></div>
    <div class="search-hero">
      <div class="search-input-wrap">
        <span class="search-icon-big">🔍</span>
        <input id="search-input-big" class="search-input-big" type="text" placeholder="Search name, tag, location, serial, notes…" autocomplete="off" value="${esc(prefill)}" oninput="doSearch()" />
      </div>
      <div class="tag-filter-chips">
        <span class="tag-filter-label">Filter by category:</span>
        ${catChips || '<span style="color:var(--text-3);font-size:12px">No categories yet</span>'}
      </div>
    </div>
    <div id="search-results"></div>`;

  window._searchSelectedCategory = null;
  if (prefill) doSearch();
}

function toggleSearchCategory(id) {
  const isSelected = window._searchSelectedCategory === id;
  document.querySelectorAll('.tag-filter-chips .tag-chip').forEach(el => el.classList.remove('selected'));
  if (isSelected) {
    window._searchSelectedCategory = null;
  } else {
    window._searchSelectedCategory = id;
    document.getElementById(`cc-${id}`).classList.add('selected');
  }
  doSearch();
}

let _searchTimer;
function doSearch() {
  clearTimeout(_searchTimer);
  _searchTimer = setTimeout(async () => {
    const q = document.getElementById('search-input-big')?.value?.trim() || '';
    
    // Keep top search box in sync
    const qs = document.getElementById('quick-search');
    if (qs) qs.value = q;

    const catId = window._searchSelectedCategory;
    if (!q && !catId) {
      document.getElementById('search-results').innerHTML = '';
      return;
    }
    let qsParams = [];
    if (q) qsParams.push(`q=${encodeURIComponent(q)}`);
    if (catId) qsParams.push(`category_id=${catId}`);
    window._searchParams = qsParams;
    const { data: items, total } = await api.getPage('/search?' + qsParams.join('&') + '&limit=60');
    window._searchLoaded = items.length;
    const el = document.getElementById('search-results');
    if (!el) return;
    el.innerHTML = items.length
      ? `<div class="section-header"><div class="section-title">${total} result${total!==1?'s':''}</div></div>
         <div class="items-grid" id="search-grid">${items.map(itemCardHtml).join('')}</div>
         ${_loadMoreHtml(items.length, total, 'loadMoreSearch()')}`
      : `<div class="empty-state"><div class="empty-icon">🔍</div><div class="empty-title">No results</div><div class="empty-text">Try different keywords or categories.</div></div>`;
  }, 250);
}

async function loadMoreSearch() {
  const btn = document.querySelector('#load-more button'); if (btn) btn.disabled = true;
  try {
    const { data, total } = await api.getPage('/search?' + (window._searchParams || []).join('&') + `&limit=60&offset=${window._searchLoaded || 0}`);
    window._searchLoaded = (window._searchLoaded || 0) + data.length;
    document.getElementById('search-grid').insertAdjacentHTML('beforeend', data.map(itemCardHtml).join(''));
    document.getElementById('load-more').outerHTML = _loadMoreHtml(window._searchLoaded, total, 'loadMoreSearch()') || '<div id="load-more"></div>';
  } catch (e) { toast(e.message, 'error'); if (btn) btn.disabled = false; }
}

// ── Settings ───────────────────────────────────────────────────────────────
async function renderSettings() {
  const seq = S.navSeq;  // ignore this render if the user has navigated away
  await refreshShared();
  if (!window._settingsSection) window._settingsSection = 'categories';

  const navItems = [
    { id: 'categories', icon: '🏷️', label: 'Categories' },
    { id: 'tags',       icon: '🔖', label: 'Tags' },
    { id: 'data',       icon: '💾', label: 'Data Management' },
    { id: 'trash',      icon: '🗑️', label: 'Trash' },
    { id: 'appearance', icon: '🎨', label: 'Appearance' },
  ];

  const navHtml = navItems.map(s => `
    <div class="settings-nav-item ${window._settingsSection === s.id ? 'active' : ''}"
         onclick="selectSettingsSection('${s.id}')">
      <span class="settings-nav-icon">${s.icon}</span>
      <span>${s.label}</span>
    </div>`).join('');

  if (seq !== S.navSeq) return;
  document.getElementById('main-content').innerHTML = `
    <div class="page-header"><div class="page-title">⚙️ Settings</div></div>
    <div class="settings-layout">
      <div class="settings-nav-panel">
        <div class="settings-nav-group">Manage</div>
        ${navHtml}
      </div>
      <div class="settings-content-panel" id="settings-content">
        ${_renderSettingsContent()}
      </div>
    </div>`;
  if (window._settingsSection === 'trash') loadTrash();
  if (window._settingsSection === 'data') loadSnapshots();
}

function selectSettingsSection(id) {
  window._settingsSection = id;
  document.querySelectorAll('.settings-nav-item').forEach(el => {
    const elId = el.getAttribute('onclick')?.match(/'(\w+)'/)?.[1];
    el.classList.toggle('active', elId === id);
  });
  const panel = document.getElementById('settings-content');
  if (panel) panel.innerHTML = _renderSettingsContent();
  if (id === 'trash') loadTrash();
  if (id === 'data') loadSnapshots();
}

function _renderSettingsContent() {
  const section = window._settingsSection || 'categories';

  if (section === 'categories') {
    const catList = S.categories.map(c => `
      <div class="settings-item">
        <span class="settings-item-icon">${c.icon||'🏷️'}</span>
        <span class="color-dot" style="background:${c.color}"></span>
        <span class="settings-item-name">${esc(c.name)}</span>
        <div class="settings-item-actions">
          <button class="btn btn-primary btn-sm" onclick="openAssociateCategoryModal(${c.id}, '${esc(c.name).replace(/'/g, "\\'")}')">Associate to Items</button>
          <button class="btn btn-ghost btn-sm btn-icon" onclick="editCategory(${c.id})">✏️</button>
          <button class="btn btn-danger btn-sm btn-icon" onclick="deleteCategory(${c.id})">🗑️</button>
        </div>
      </div>`).join('') || `<div style="padding:20px;color:var(--text-3);font-size:13px;text-align:center">No categories yet. Add one to get started.</div>`;

    return `
      <div class="settings-content-title">
        <span>🏷️ Categories</span>
        <button class="btn btn-primary btn-sm" onclick="openCategoryModal()">+ Add Category</button>
      </div>
      <div class="settings-list">${catList}</div>`;
  }

  if (section === 'tags') {
    const tagList = S.tags.map(t => `
      <div class="settings-item">
        <input type="checkbox" class="tag-checkbox" value="${t.id}" onchange="updateTagBulkActions()" style="margin-right: 12px; cursor: pointer;">
        <span class="settings-item-icon" style="color:var(--primary-h);font-size:14px">#</span>
        <span class="settings-item-name">${esc(t.name)}</span>
        <div class="settings-item-actions">
          <button class="btn btn-danger btn-sm btn-icon" onclick="deleteTag(${t.id})">🗑️</button>
        </div>
      </div>`).join('') || `<div style="padding:20px;color:var(--text-3);font-size:13px;text-align:center">No tags yet. Add tags to organize your items.</div>`;

    return `
      <div class="settings-content-title">
        <span>🔖 Tags</span>
      </div>
      
      <div style="margin-bottom: 24px; padding: 16px; background: var(--bg-elevated); border: 1px solid var(--border); border-radius: var(--radius);">
        <div style="font-weight: 600; margin-bottom: 8px;">Quick Add Tags</div>
        <div style="display: flex; gap: 8px;">
          <input type="text" id="bulk-add-tags-input" class="form-input" placeholder="e.g. fragile, living-room, electronics" onkeydown="if(event.key==='Enter') bulkAddTags()" style="flex: 1;">
          <button class="btn btn-primary" onclick="bulkAddTags()">Add Tags</button>
        </div>
        <div style="font-size: 12px; color: var(--text-3); margin-top: 6px;">Separate multiple tags with spaces or commas.</div>
      </div>

      <div id="tag-bulk-actions" style="margin-bottom: 16px; padding: 12px; background: var(--bg-elevated); border: 1px solid var(--border); border-radius: var(--radius); display: none; align-items: center; justify-content: space-between;">
        <div style="font-weight: 500; font-size: 14px;"><span id="tag-bulk-count">0</span> selected</div>
        <div style="display: flex; gap: 8px;">
          <button class="btn btn-primary btn-sm" onclick="openAssociateTagsModal()">Associate to Items</button>
          <button class="btn btn-danger btn-sm" onclick="bulkDeleteSelectedTags()">Delete Selected</button>
        </div>
      </div>

      <div class="settings-list">
        ${S.tags.length ? `<div style="padding: 8px 16px; border-bottom: 1px solid var(--border); display: flex; align-items: center;">
          <input type="checkbox" id="tag-select-all" onchange="toggleAllTags(this.checked)" style="margin-right: 12px; cursor: pointer;">
          <label for="tag-select-all" style="font-size: 13px; color: var(--text-2); cursor: pointer;">Select All</label>
        </div>` : ''}
        ${tagList}
      </div>`;
  }

  if (section === 'trash') {
    return `
      <div class="settings-content-title">
        <span>🗑️ Trash</span>
        <button class="btn btn-danger btn-sm" id="btn-empty-trash" onclick="emptyTrash()" style="display:none">Empty Trash</button>
      </div>
      <div id="trash-content"><div class="loader"><div class="spinner"></div></div></div>`;
  }

  if (section === 'appearance') {
    const themes = [['indigo','Indigo (Default)'],['emerald','Emerald'],['rose','Rose'],['amber','Amber'],['ocean','Ocean']];
    const cur = currentTheme();
    return `
      <div class="settings-content-title"><span>🎨 Appearance</span></div>
      <div class="settings-list">
        ${themes.map(([v,l]) => `
          <label class="settings-item" style="cursor:pointer">
            <input type="radio" name="theme" value="${v}" ${cur===v?'checked':''} onchange="changeTheme('${v}')" style="margin-right:12px">
            <span class="settings-item-name">${l}</span>
          </label>`).join('')}
      </div>`;
  }

  if (section === 'data') {
    return `
      <div class="settings-content-title"><span>💾 Data Management</span></div>
      
      <div style="background:var(--bg-elevated);border:1px solid var(--border);border-radius:var(--radius);padding:24px;display:flex;align-items:flex-start;gap:20px;flex-wrap:wrap;margin-bottom:16px;">
        <div style="font-size:36px">⬇️</div>
        <div style="flex:1;min-width:200px">
          <div style="font-size:15px;font-weight:600;color:var(--text-1);margin-bottom:6px">Export All Items to CSV</div>
          <div style="font-size:13px;color:var(--text-2);line-height:1.7;margin-bottom:16px">
            Downloads a timestamped CSV file containing all your inventory items.<br>
            <span style="color:var(--text-3);font-size:12px">Columns: ID, Name, Description, Location path, Category, Tags, Quantity, Price, Purchase Date, Serial #, Model #, Notes, Custom Fields, Image Path, Documents</span>
          </div>
          <a href="/api/items/export" download class="btn btn-primary" style="text-decoration:none">
            ⬇️ Download CSV
          </a>
        </div>
      </div>

      <div style="background:var(--bg-elevated);border:1px solid var(--border);border-radius:var(--radius);padding:24px;display:flex;align-items:flex-start;gap:20px;flex-wrap:wrap;margin-bottom:16px;">
        <div style="font-size:36px">⬆️</div>
        <div style="flex:1;min-width:200px">
          <div style="font-size:15px;font-weight:600;color:var(--text-1);margin-bottom:6px">Import Items from CSV</div>
          <div style="font-size:13px;color:var(--text-2);line-height:1.7;margin-bottom:16px">
            Upload a CSV file to add items to your inventory.
          </div>
          <label class="btn btn-primary" style="cursor:pointer; display:inline-block">
            ⬆️ Select & Import CSV
            <input type="file" accept=".csv" style="display:none" onchange="importCsvData(this)" />
          </label>
        </div>
      </div>

      <div class="settings-card" style="margin-bottom:16px">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px">
          <div style="font-size:15px;font-weight:600;color:var(--text-1);flex:1">🕒 Snapshots</div>
          <button class="btn btn-ghost btn-sm" onclick="takeSnapshotNow()">Take snapshot now</button>
        </div>
        <div style="font-size:13px;color:var(--text-2);line-height:1.6;margin-bottom:12px">
          Copies of the database saved daily, on every restart, and automatically before a wipe, import or restore. Restoring replaces all items, locations, categories and tags with the copy (a snapshot of the current state is saved first).
        </div>
        <div id="snapshot-list"><div class="loader"><div class="spinner"></div></div></div>
      </div>

      <div style="background:var(--bg-elevated);border:1px solid var(--border);border-color:var(--danger);border-radius:var(--radius);padding:24px;display:flex;align-items:flex-start;gap:20px;flex-wrap:wrap">
        <div style="font-size:36px">⚠️</div>
        <div style="flex:1;min-width:200px">
          <div style="font-size:15px;font-weight:600;color:var(--danger);margin-bottom:6px">Wipe Data</div>
          <div style="font-size:13px;color:var(--text-2);line-height:1.7;margin-bottom:16px">
            Deletes all Items and Tags. Locations and Categories are kept. A snapshot is saved first, so you can undo this from the list above.
          </div>
          <button class="btn btn-danger" onclick="openWipeConfirmation()">
            🗑️ Wipe All Items
          </button>
        </div>
      </div>`;
  }

  return '';
}



// ── Item Detail ────────────────────────────────────────────────────────────

async function openItemDetail(id) {
  const item = await api.get(`/items/${id}`);
  const locPath = locationPath(item.location_id);

  const imgHtml = item.image_path
    ? `<div class="detail-image"><img src="/uploads/${item.image_path}" alt="${esc(item.name)}" /></div>`
    : `<div class="detail-image">📦</div>`;

  const tagsHtml = item.tags.length
    ? item.tags.map(t => `<span class="tag">#${esc(t.name)}</span>`).join('')
    : '<span style="color:var(--text-3);font-size:12px">None</span>';

  const cfHtml = item.custom_fields.length
    ? `<table style="width:100%;font-size:13px;border-collapse:collapse">${item.custom_fields.map(cf=>`
        <tr style="border-bottom:1px solid var(--border)">
          <td style="padding:8px 12px 8px 0;color:var(--text-3);font-weight:600;width:40%">${esc(cf.key)}</td>
          <td style="padding:8px 0">${esc(cf.value||'')}</td>
        </tr>`).join('')}</table>`
    : '<div style="color:var(--text-3);font-size:13px">No custom fields.</div>';

  const docsHtml = item.documents.length
    ? `<div class="doc-list">${item.documents.map(d=>`
        <div class="doc-item">
          <span class="doc-icon">📄</span>
          <span class="doc-name">${esc(d.original_filename)}</span>
          <span class="doc-size">${formatBytes(d.size)}</span>
          <a href="/api/items/${id}/documents/${d.id}/download" class="btn btn-ghost btn-sm" target="_blank">↓</a>
          <button class="btn btn-danger btn-sm" onclick="deleteDoc(${id},${d.id})">🗑️</button>
        </div>`).join('')}</div>`
    : '<div style="color:var(--text-3);font-size:13px">No documents.</div>';

  const rows = (label, val) => val
    ? `<div class="detail-row"><div class="detail-row-label">${label}</div><div class="detail-row-value">${esc(String(val))}</div></div>` : '';

  openModal(`
    <div class="modal-header">
      <div class="modal-title">${esc(item.name)}</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <div class="detail-layout">
        <div>
          ${imgHtml}
          <div style="margin-top:10px;display:flex;gap:8px;justify-content:center">
            <label class="btn btn-ghost btn-sm" style="cursor:pointer">
              📷 ${item.image_path ? 'Change' : 'Upload'} Photo
              <input type="file" accept="image/*" style="display:none" onchange="uploadItemImage(${id},this)" />
            </label>
            ${item.image_path ? `<button class="btn btn-danger btn-sm" onclick="deleteItemImage(${id})">🗑️</button>` : ''}
          </div>
        </div>
        <div class="detail-meta">
          <div class="detail-name">${esc(item.name)}</div>
          ${item.description ? `<div style="color:var(--text-2);font-size:14px">${esc(item.description)}</div>` : ''}
          ${rows('Location', locPath)}
          ${rows('Category', item.category ? `${item.category.icon||''} ${item.category.name}` : null)}
          ${rows('Quantity', item.quantity)}
          ${rows('Price', item.purchase_price ? `$${item.purchase_price.toFixed(2)}` : null)}
          ${rows('Purchase Date', item.purchase_date)}
          ${rows('Serial #', item.serial_number)}
          ${rows('Model #', item.model_number)}
          <div class="detail-row">
            <div class="detail-row-label">Tags</div>
            <div class="detail-tags">${tagsHtml}</div>
          </div>
        </div>
      </div>

      <div style="margin-top:24px">
        <div class="detail-tabs">
          <button class="detail-tab active" onclick="switchDetailTab(event,'tab-notes')">Notes</button>
          <button class="detail-tab" onclick="switchDetailTab(event,'tab-custom')">Custom Fields</button>
          <button class="detail-tab" onclick="switchDetailTab(event,'tab-docs')">Documents</button>
        </div>
        <div id="tab-notes" class="detail-tab-panel active">
          ${item.notes ? `<div style="font-size:14px;color:var(--text-2);white-space:pre-wrap">${esc(item.notes)}</div>` : '<div style="color:var(--text-3);font-size:13px">No notes.</div>'}
        </div>
        <div id="tab-custom" class="detail-tab-panel">${cfHtml}</div>
        <div id="tab-docs" class="detail-tab-panel">
          ${docsHtml}
          <div style="margin-top:12px">
            <label class="btn btn-ghost btn-sm" style="cursor:pointer">
              + Upload Document
              <input type="file" style="display:none" onchange="uploadItemDoc(${id},this)" />
            </label>
          </div>
        </div>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-danger" onclick="confirmDeleteItem(${id})">Delete</button>
      <button class="btn btn-ghost" onclick="closeModal()">Close</button>
      <button class="btn btn-primary" onclick="closeModal();openEditItemModal(${id})">✏️ Edit</button>
    </div>`, true);
}

function switchDetailTab(e, id) {
  document.querySelectorAll('.detail-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.detail-tab-panel').forEach(p => p.classList.remove('active'));
  e.currentTarget.classList.add('active');
  document.getElementById(id).classList.add('active');
}

async function uploadItemImage(id, input) {
  const file = input.files[0]; if (!file) return;
  const fd = new FormData(); fd.append('file', file);
  try {
    await api.upload(`/items/${id}/image`, fd);
    toast('Image uploaded!', 'success');
    await openItemDetail(id);
    await loadSidebarTree();
  } catch(e) { toast(e.message, 'error'); }
}

async function deleteItemImage(id) {
  if (!confirm('Remove this photo? The photo file will be deleted.')) return;
  try {
    await api.delete(`/items/${id}/image`);
    toast('Image removed', 'success');
    await openItemDetail(id);
  } catch(e) { toast(e.message, 'error'); }
}

async function uploadItemDoc(id, input) {
  const file = input.files[0]; if (!file) return;
  const fd = new FormData(); fd.append('file', file);
  try {
    await api.upload(`/items/${id}/documents`, fd);
    toast('Document uploaded!', 'success');
    await openItemDetail(id);
  } catch(e) { toast(e.message, 'error'); }
}

async function deleteDoc(itemId, docId) {
  try {
    await api.delete(`/items/${itemId}/documents/${docId}`);
    toast('Document moved to Trash', 'success', { label: 'Undo', fn: async () => {
      await api.post(`/items/${itemId}/documents/${docId}/restore`);
      toast('Document restored', 'success');
      if (!document.getElementById('modal-overlay').classList.contains('hidden')) await openItemDetail(itemId);
    }});
    await openItemDetail(itemId);
  } catch(e) { toast(e.message, 'error'); }
}

async function confirmDeleteItem(id) {
  try {
    await api.delete(`/items/${id}`);
    closeModal();
    toast('Item moved to Trash', 'success', { label: 'Undo', fn: () => restoreItems([id]) });
    await loadSidebarTree();
    navigate(S.route, S.routeParam);
  } catch(e) { toast(e.message, 'error'); }
}

async function restoreItems(ids) {
  try {
    await api.post('/items/bulk-restore', { item_ids: ids });
    toast(ids.length === 1 ? 'Item restored' : `${ids.length} items restored`, 'success');
    await loadSidebarTree();
    navigate(S.route, S.routeParam);
  } catch (e) { toast(e.message, 'error'); }
}

// ── Add / Edit Item Modal ──────────────────────────────────────────────────
async function openAddItemModal(prefillLocationId = null) {
  await refreshShared();
  _showItemForm(null, prefillLocationId);
}

async function openEditItemModal(id) {
  await refreshShared();
  const item = await api.get(`/items/${id}`);
  _showItemForm(item, null);
}

function _showItemForm(item, prefillLocId) {
  const editing = !!item;
  const locOptions = `<option value="">— None —</option>` +
    locationPathIndented(S.locations).map(l =>
      `<option value="${l.id}" ${((editing?item.location_id:prefillLocId)==l.id)?'selected':''}>${'—'.repeat(l.depth)} ${esc(l.name)}</option>`
    ).join('');
  const catOptions = `<option value="">— None —</option>` +
    S.categories.map(c =>
      `<option value="${c.id}" ${(editing&&item.category_id==c.id)?'selected':''}>${esc(c.icon||'')} ${esc(c.name)}</option>`
    ).join('');

  const existingTags = editing ? item.tags : [];
  window._itemFormTags = [...existingTags];
  window._pendingItemImage = null;

  const cfRows = (editing && item.custom_fields.length)
    ? item.custom_fields.map((_,i) => cfRowHtml(i)).join('')
    : '';

  openModal(`
    <div class="modal-header">
      <div class="modal-title">${editing ? '✏️ Edit Item' : '+ New Item'}</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <div class="form-row">
        <div class="form-group" style="grid-column:1/-1">
          <label class="form-label">Name *</label>
          <input id="if-name" class="form-input" placeholder="Item name" value="${esc(item?.name||'')}" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Description</label>
        <textarea id="if-desc" class="form-textarea" placeholder="Optional description">${esc(item?.description||'')}</textarea>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Location</label>
          <select id="if-loc" class="form-select">${locOptions}</select>
        </div>
        <div class="form-group">
          <label class="form-label">Category</label>
          <select id="if-cat" class="form-select">${catOptions}</select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Quantity</label>
          <input id="if-qty" class="form-input" type="number" min="0" value="${item?.quantity||1}" />
        </div>
        <div class="form-group">
          <label class="form-label">Purchase Price ($)</label>
          <input id="if-price" class="form-input" type="number" step="0.01" min="0" placeholder="0.00" value="${item?.purchase_price||''}" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Serial Number</label>
          <input id="if-serial" class="form-input" placeholder="S/N" value="${esc(item?.serial_number||'')}" />
        </div>
        <div class="form-group">
          <label class="form-label">Model Number</label>
          <input id="if-model" class="form-input" placeholder="Model" value="${esc(item?.model_number||'')}" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Photo</label>
        <div id="item-form-img-area" onclick="document.getElementById('item-form-img-input').click()"
          style="border:2px dashed var(--border);border-radius:8px;cursor:pointer;overflow:hidden;transition:border-color .2s;min-height:110px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px;position:relative">
          <img id="item-form-img-preview" ${item?.image_path ? `src="/uploads/${item.image_path}"` : ''}
            style="width:100%;max-height:200px;object-fit:cover;border-radius:6px;display:${item?.image_path?'block':'none'}" />
          <div id="item-form-img-placeholder" style="text-align:center;${item?.image_path?'display:none':''}">
            <div style="font-size:28px;margin-bottom:6px">📷</div>
            <div style="color:var(--text-2);font-size:13px">Click to upload a photo</div>
            <div style="color:var(--text-3);font-size:11px;margin-top:3px">JPG, PNG, WebP · on a phone you can take a photo</div>
          </div>
          <input type="file" id="item-form-img-input" accept="image/*" style="display:none" onchange="previewItemFormImage(this)" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">Tags</label>
        <div id="tag-input-wrap" style="position:relative">
          <div class="tag-input-container" id="tag-input-container" onclick="document.getElementById('tag-field').focus()">
            ${existingTags.map(t=>`<span class="tag removable" data-id="${t.id}" onclick="removeItemFormTag(${t.id})"><span>#${esc(t.name)}</span><span class="tag-remove">×</span></span>`).join('')}
            <input id="tag-field" class="tag-input-field" placeholder="${existingTags.length?'':'Type tags, separate with spaces…'}" autocomplete="off"
              oninput="onTagFieldInput(this.value)" onkeydown="onTagFieldKey(event)" />
          </div>
          <div class="tag-suggestions hidden" id="tag-suggestions"></div>
        </div>
        <div class="form-hint">Separate multiple tags with spaces or commas — press Space or Enter to add all at once</div>
      </div>
      <div class="form-group">
        <label class="form-label">Notes</label>
        <textarea id="if-notes" class="form-textarea" placeholder="Any notes…">${esc(item?.notes||'')}</textarea>
      </div>
      <div class="form-group">
        <label class="form-label">Custom Fields</label>
        <div class="custom-fields-list" id="cf-list">
          ${editing ? (item.custom_fields||[]).map((cf,i)=>cfRowHtml(i,cf.key,cf.value)).join('') : ''}
        </div>
        <button class="btn btn-ghost btn-sm" onclick="addCfRow()">+ Add Field</button>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-ai" id="btn-finish-ai" onclick="finishWithAI(${editing?item.id:'null'})">
        ✨ Finish with AI
      </button>
      <button class="btn btn-primary" onclick="saveItem(${editing?item.id:'null'})">
        ${editing ? 'Save Changes' : 'Create Item'}
      </button>
    </div>`, true, true);

  // Restore existing custom field values after render
  if (editing && item.custom_fields) {
    item.custom_fields.forEach((cf, i) => {
      const k = document.getElementById(`cf-key-${i}`);
      const v = document.getElementById(`cf-val-${i}`);
      if (k) k.value = cf.key;
      if (v) v.value = cf.value || '';
    });
  }
}

let _cfCount = 0;
function cfRowHtml(i, key='', val='') {
  _cfCount = Math.max(_cfCount, i+1);
  return `<div class="custom-field-row" id="cf-row-${i}">
    <input id="cf-key-${i}" class="form-input" placeholder="Field name" value="${esc(key)}" style="max-width:180px" />
    <input id="cf-val-${i}" class="form-input" placeholder="Value" value="${esc(val)}" />
    <button class="cf-remove" onclick="document.getElementById('cf-row-${i}').remove()">×</button>
  </div>`;
}

function addCfRow() {
  const list = document.getElementById('cf-list');
  const div = document.createElement('div');
  div.innerHTML = cfRowHtml(_cfCount++);
  list.appendChild(div.firstElementChild);
}

// Tag input in item form
function onTagFieldInput(val) {
  // Show suggestions for the LAST word being typed
  const parts = val.split(/[\s,]+/);
  const lastWord = parts[parts.length - 1].trim().toLowerCase();
  const sugg = document.getElementById('tag-suggestions');
  const existing = new Set(window._itemFormTags.map(t=>t.id));
  if (!lastWord) { sugg.classList.add('hidden'); return; }
  const matches = S.tags.filter(t => t.name.toLowerCase().includes(lastWord) && !existing.has(t.id));
  sugg.classList.remove('hidden');
  const wordCount = parts.filter(p=>p.trim().length>0).length;
  sugg.innerHTML = matches.slice(0,5).map(t =>
    `<div class="tag-suggestion-item" onclick="selectSuggestionTag(${t.id},'${esc(t.name)}')">#${esc(t.name)}</div>`
  ).join('') + `<div class="tag-suggestion-item" onclick="createTagsFromInput()">+ Add ${wordCount>1?wordCount+' tags':'"#'+esc(lastWord)+'"'}</div>`;
}

function onTagFieldKey(e) {
  if (e.key === ' ' || e.key === 'Enter' || e.key === ',') {
    e.preventDefault();
    createTagsFromInput();
  } else if (e.key === 'Escape') {
    document.getElementById('tag-suggestions').classList.add('hidden');
  }
}

async function createTagsFromInput() {
  const field = document.getElementById('tag-field');
  const val = field.value.trim();
  if (!val) return;
  const words = val.split(/[\s,]+/).filter(w => w.length > 0);
  for (const word of words) {
    await createAndAddTag(word);
  }
  field.value = '';
  document.getElementById('tag-suggestions').classList.add('hidden');
}

function selectSuggestionTag(id, name) {
  // Replace only the last partial word in the field, then add the tag
  const field = document.getElementById('tag-field');
  const parts = (field.value || '').split(/[\s,]+/);
  parts.pop();
  field.value = parts.filter(p=>p).join(' ');
  if (field.value) field.value += ' ';
  addItemFormTag(id, name);
  document.getElementById('tag-suggestions').classList.add('hidden');
  field.focus();
}

function addItemFormTag(id, name) {
  if (window._itemFormTags.find(t=>t.id===id)) return;
  window._itemFormTags.push({id, name});
  _renderItemFormTags();
  const field = document.getElementById('tag-field');
  if (field && !field.value.trim()) field.value = '';
  document.getElementById('tag-suggestions').classList.add('hidden');
}

async function createAndAddTag(name) {
  try {
    const tag = await api.post('/tags', {name});
    if (!S.tags.find(t=>t.id===tag.id)) S.tags.push(tag);
    addItemFormTag(tag.id, tag.name);
  } catch(e) { toast(e.message,'error'); }
}

function previewItemFormImage(input) {
  const file = input.files[0];
  if (!file) return;
  window._pendingItemImage = file;
  const reader = new FileReader();
  reader.onload = (e) => {
    const preview = document.getElementById('item-form-img-preview');
    const placeholder = document.getElementById('item-form-img-placeholder');
    preview.src = e.target.result;
    preview.style.display = 'block';
    if (placeholder) placeholder.style.display = 'none';
    document.getElementById('item-form-img-area').style.padding = '0';
  };
  reader.readAsDataURL(file);
}

function removeItemFormTag(id) {
  window._itemFormTags = window._itemFormTags.filter(t=>t.id!==id);
  _renderItemFormTags();
}

function _renderItemFormTags() {
  const container = document.getElementById('tag-input-container');
  const field = document.getElementById('tag-field');
  // Remove existing tag spans
  container.querySelectorAll('.tag').forEach(el=>el.remove());
  const tags = window._itemFormTags;
  tags.forEach(t => {
    const span = document.createElement('span');
    span.className = 'tag removable';
    span.dataset.id = t.id;
    span.innerHTML = `<span>#${esc(t.name)}</span><span class="tag-remove">×</span>`;
    span.onclick = () => removeItemFormTag(t.id);
    container.insertBefore(span, field);
  });
}

async function saveItem(id) {
  const name = document.getElementById('if-name').value.trim();
  if (!name) { toast('Name is required', 'error'); return; }

  // Collect custom fields
  const cfs = [];
  document.querySelectorAll('.custom-field-row').forEach((row, i) => {
    const k = row.querySelector('[id^="cf-key-"]')?.value?.trim();
    const v = row.querySelector('[id^="cf-val-"]')?.value?.trim();
    if (k) cfs.push({key:k, value:v||null});
  });

  const payload = {
    name,
    description: document.getElementById('if-desc').value.trim() || null,
    location_id: parseInt(document.getElementById('if-loc').value)||null,
    category_id: parseInt(document.getElementById('if-cat').value)||null,
    quantity: parseInt(document.getElementById('if-qty').value)||1,
    purchase_price: parseFloat(document.getElementById('if-price').value)||null,
    serial_number: document.getElementById('if-serial').value.trim()||null,
    model_number: document.getElementById('if-model').value.trim()||null,
    notes: document.getElementById('if-notes').value.trim()||null,
    tag_ids: window._itemFormTags.map(t=>t.id),
    custom_fields: cfs,
  };

  try {
    let savedItem;
    if (id) savedItem = await api.put(`/items/${id}`, payload);
    else savedItem = await api.post('/items', payload);

    // Upload photo if one was selected in the form
    if (window._pendingItemImage) {
      const fd = new FormData();
      fd.append('file', window._pendingItemImage);
      await api.upload(`/items/${savedItem.id}/image`, fd);
      window._pendingItemImage = null;
    }

    toast(id ? 'Item updated!' : 'Item created!', 'success');
    closeModal();
    await loadSidebarTree();
    navigate(S.route, S.routeParam);
  } catch(e) { toast(e.message, 'error'); }
}

async function imageSrcToBase64(url) {
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch (e) {
    console.error('Failed to convert image URL to base64:', e);
    return null;
  }
}

async function downscaleToDataUrl(src, maxEdge = 1280) {
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = src;
    await img.decode();
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch (e) {
    console.warn('downscale failed', e);
    return null;
  }
}

async function finishWithAI(editingItemId = null) {
  const btn = document.getElementById('btn-finish-ai');
  if (!btn) return;

  const originalText = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `✨ Analyzing...`;

  try {
    // Send a downsized copy: a 1280px JPEG is plenty for the AI and is
    // ~20x smaller than a phone photo.
    let imageBase64 = null;
    if (window._pendingItemImage) {
      imageBase64 = await downscaleToDataUrl(URL.createObjectURL(window._pendingItemImage));
    } else {
      const previewImg = document.getElementById('item-form-img-preview');
      if (previewImg && previewImg.src && previewImg.style.display !== 'none') {
        imageBase64 = await downscaleToDataUrl(previewImg.src);
        if (!imageBase64 && previewImg.src.includes('/uploads/')) imageBase64 = await imageSrcToBase64(previewImg.src);
      }
    }

    const nameEl = document.getElementById('if-name');
    const descEl = document.getElementById('if-desc');
    const locEl = document.getElementById('if-loc');
    const catEl = document.getElementById('if-cat');
    const serialEl = document.getElementById('if-serial');
    const modelEl = document.getElementById('if-model');
    const notesEl = document.getElementById('if-notes');

    const cfs = [];
    document.querySelectorAll('.custom-field-row').forEach((row) => {
      const k = row.querySelector('[id^="cf-key-"]')?.value?.trim();
      const v = row.querySelector('[id^="cf-val-"]')?.value?.trim();
      if (k) cfs.push({ key: k, value: v || null });
    });

    const payload = {
      name: nameEl?.value?.trim() || null,
      description: descEl?.value?.trim() || null,
      location_id: parseInt(locEl?.value) || null,
      category_id: parseInt(catEl?.value) || null,
      serial_number: serialEl?.value?.trim() || null,
      model_number: modelEl?.value?.trim() || null,
      notes: notesEl?.value?.trim() || null,
      tags: (window._itemFormTags || []).map(t => t.name),
      custom_fields: cfs,
      image_base64: imageBase64,
    };

    const result = await api.post('/items/ai-autofill', payload);

    if (result.name && (!nameEl.value.trim() || nameEl.value.trim() !== result.name)) {
      nameEl.value = result.name;
    }
    if (result.description && (!descEl.value.trim() || descEl.value.trim().length < (result.description || '').length)) {
      descEl.value = result.description;
    }
    if (result.category_id && !catEl.value) {
      catEl.value = result.category_id;
    }
    if (result.location_id && !locEl.value) {
      locEl.value = result.location_id;
    }
    if (result.serial_number && !serialEl.value.trim()) {
      serialEl.value = result.serial_number;
    }
    if (result.model_number && !modelEl.value.trim()) {
      modelEl.value = result.model_number;
    }
    if (result.notes && (!notesEl.value.trim() || notesEl.value.trim().length < (result.notes || '').length)) {
      notesEl.value = result.notes;
    }

    if (result.suggested_tags && Array.isArray(result.suggested_tags)) {
      for (const tagName of result.suggested_tags) {
        const cleanTag = tagName.trim().toLowerCase();
        if (!cleanTag) continue;
        const match = S.tags.find(t => t.name.toLowerCase() === cleanTag);
        if (match) {
          addItemFormTag(match.id, match.name);
        } else {
          await createAndAddTag(cleanTag);
        }
      }
    }

    if (result.suggested_custom_fields && Array.isArray(result.suggested_custom_fields)) {
      const existingKeys = new Set(
        Array.from(document.querySelectorAll('.custom-field-row'))
          .map(r => r.querySelector('[id^="cf-key-"]')?.value?.trim().toLowerCase())
          .filter(Boolean)
      );

      result.suggested_custom_fields.forEach((scf) => {
        if (scf.key && !existingKeys.has(scf.key.toLowerCase())) {
          addCfRow();
          const rows = document.querySelectorAll('.custom-field-row');
          const lastRow = rows[rows.length - 1];
          if (lastRow) {
            const kInput = lastRow.querySelector('[id^="cf-key-"]');
            const vInput = lastRow.querySelector('[id^="cf-val-"]');
            if (kInput) kInput.value = scf.key;
            if (vInput) vInput.value = scf.value || '';
          }
        }
      });
    }

    toast('✨ AI finished filling item details! Review and click Create Item.', 'success');
  } catch (e) {
    toast(`AI Autofill: ${e.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalText;
  }
}

// ── Location Modal ─────────────────────────────────────────────────────────
async function openLocationModal(editId = null, prefillParentId = null) {
  await refreshShared();
  let loc = null;
  if (editId) loc = await api.get(`/locations/${editId}`);

  const locOptions = `<option value="">— Root (no parent) —</option>` +
    locationPathIndented(S.locations)
      .filter(l => !editId || l.id !== editId)
      .map(l => `<option value="${l.id}" ${((loc?.parent_id||prefillParentId)==l.id)?'selected':''}>${'—'.repeat(l.depth)} ${esc(l.name)}</option>`)
      .join('');

  const icons = [
    // Home & Rooms
    '🏠','🏡','🏘️','🏗️','🚪','🪟','🏰','🛖','⛺',
    // Sleeping & Bedroom
    '🛏️','🛋️','🪑','🪞','🧸','🌙','😴',
    // Bathroom
    '🛁','🚿','🪥','🧼','🧻','🪟','🧴',
    // Kitchen & Dining
    '🍳','🍽️','🥄','🍴','🔪','🫕','🥘','🫖','☕','🧊','🧂','🫙','🥂','🍷','🍺',
    // Living Room
    '📺','📻','🖥️','🎵','🎶','🕯️','🪴','🖼️','🏺','🎭',
    // Storage
    '📦','📁','🗄️','🗃️','🗂️','📋','🧳','👜','🎒','🪣','🧺','🛒',
    // Tools & Hardware
    '🔧','🔨','🪛','🪚','⛏️','🔩','🪤','🧰','🔑','🪝','🔌','💡','🔦','🕯️',
    // Electronics & Tech
    '💻','🖨️','📱','⌨️','🖱️','📷','🎙️','🎚️','🎛️','🔋','📡','🔭','🔬',
    // Clothing & Laundry
    '👕','👔','👗','🧥','👟','👠','🧣','🧤','🧦','👒','🎩','🪡','🧵','🪢',
    // Sports & Fitness
    '🏋️','⚽','🏀','🎾','🏊','🚴','🎿','🏄','🎯','🏹','🥊','🏒','⛷️','🤸',
    // Hobbies & Arts
    '🎨','🖌️','✏️','📸','🎸','🎹','🎻','🎺','🎲','🎭','🎬','🧩','♟️','🎣',
    // Garden & Outdoor
    '🌿','🌱','🌻','🌳','🪴','🌾','🍀','🌵','🪨','💐','🌹','🍃','🍂','🪷',
    // Vehicles & Garage
    '🚗','🚙','🛻','🏍️','🚲','🛵','🚌','✈️','🚢','⛵','🏎️','🔧','⛽','🛞',
    // Office & Study
    '📚','📖','📝','📌','✂️','🖊️','📏','📐','🗓️','🗒️','📎','📌','🔖','🧮',
    // Medical & Health
    '💊','🩹','🩺','🧬','💉','🩻','🏥','🧪','🫁','❤️‍🩹',
    // Misc & Fun
    '⚙️','🏷️','🔖','🌟','💎','🎁','🎀','🪆','🗝️','🪄','🎉','🧿','📿','♻️',
  ];

  openModal(`
    <div class="modal-header">
      <div class="modal-title">${editId ? '✏️ Edit Location' : '+ New Location'}</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label class="form-label">Name *</label>
        <input id="lf-name" class="form-input" placeholder="e.g. Garage, Shelf A, Tub 3" value="${esc(loc?.name||'')}" />
      </div>
      <div class="form-group">
        <label class="form-label">Description</label>
        <input id="lf-desc" class="form-input" placeholder="Optional description" value="${esc(loc?.description||'')}" />
      </div>
      <div class="form-group">
        <label class="form-label">Parent Location</label>
        <select id="lf-parent" class="form-select">${locOptions}</select>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Icon</label>
          <select id="lf-icon" class="form-select">
            ${icons.map(ic=>`<option value="${ic}" ${(loc?.icon||'📦')===ic?'selected':''}>${ic} ${ic}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Color</label>
          <input id="lf-color" type="color" class="form-input" style="height:40px;padding:4px" value="${loc?.color||'#6366f1'}" />
        </div>
      </div>
    </div>
    <div class="modal-footer">
      ${editId ? `<button class="btn btn-danger" onclick="confirmDeleteLocation(${editId})">Delete</button>` : ''}
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveLocation(${editId||'null'})">${editId ? 'Save' : 'Create'}</button>
    </div>`);
}

async function saveLocation(id) {
  const name = document.getElementById('lf-name').value.trim();
  if (!name) { toast('Name is required', 'error'); return; }
  const payload = {
    name,
    description: document.getElementById('lf-desc').value.trim()||null,
    parent_id: parseInt(document.getElementById('lf-parent').value)||null,
    icon: document.getElementById('lf-icon').value,
    color: document.getElementById('lf-color').value,
  };
  try {
    if (id) await api.put(`/locations/${id}`, payload);
    else await api.post('/locations', payload);
    toast(id ? 'Location updated!' : 'Location created!', 'success');
    closeModal();
    await refreshShared();
    await loadSidebarTree();
    navigate(S.route, S.routeParam);
  } catch(e) { toast(e.message, 'error'); }
}

async function confirmDeleteLocation(id) {
  let loc;
  try { loc = await api.get(`/locations/${id}`); } catch (e) { toast(e.message, 'error'); return; }
  if (loc.children.length) {
    toast(`“${loc.name}” has ${loc.children.length} sub-location(s). Move or delete those first.`, 'error');
    return;
  }
  const parent = S.locations.find(l => l.id === loc.parent_id);
  const where = parent ? `moved to “${parent.name}”` : 'left with no location';
  const msg = loc.item_count
    ? `Delete “${loc.name}”? Its ${loc.item_count} item(s) will be ${where}.`
    : `Delete “${loc.name}”?`;
  if (!confirm(msg)) return;
  try {
    await api.delete(`/locations/${id}`);
    toast('Location deleted', 'success');
    closeModal();
    await refreshShared();
    await loadSidebarTree();
    navigate('locations');
  } catch(e) { toast(e.message, 'error'); }
}

// ── Category Modal ─────────────────────────────────────────────────────────
function openCategoryModal(cat = null) {
  const icons = [
    // General
    '🏷️','📦','📁','🗂️','🗃️','🔖','📋','🧳','⭐','💎','🎁',
    // Home & Rooms
    '🏠','🛋️','🛏️','🛁','🍳','🚪','🪟','🏡','🛖',
    // Tools & Hardware
    '🔧','🔨','🪛','🪚','⛏️','🔩','🧰','🔌','💡','🔦','🪤','🔑','🪝',
    // Electronics & Tech
    '💻','📱','📺','🖥️','⌨️','📷','🎙️','🔋','🎛️','📡','🔭','🔬','⚡','🎮',
    // Clothing & Fashion
    '👕','👔','👗','🧥','👟','👠','🧣','🧤','🧦','🎩','🪡','🧵','👜',
    // Food & Kitchen
    '🍳','🥘','🫕','🍽️','🥄','🍴','☕','🫖','🍷','🍺','🧂','🥂','🧊',
    // Garden & Outdoor
    '🌿','🌱','🌻','🌳','🪴','🍀','🌵','🪨','🌹','🍃','🌾','🪷','💐',
    // Vehicles
    '🚗','🚙','🛻','🏍️','🚲','🛵','✈️','⛵','🛞','⛽',
    // Sports & Fitness
    '🏋️','⚽','🏀','🎾','🎿','🏄','🎯','🥊','🏹','🚴','🤸','🏒',
    // Hobbies & Arts
    '🎨','🖌️','✏️','📸','🎸','🎹','🎻','🎲','🎭','🧩','♟️','🎣','🎬',
    // Health & Medical
    '💊','🩹','🩺','🧬','🧪','🩻',
    // Office & Study
    '📚','📖','📝','📌','✂️','📏','📐','🗓️','📎','🧮','🖊️',
    // Misc
    '⚙️','🌟','🔮','🪆','🎉','🧿','🪄','♻️','🗝️',
  ];
  openModal(`
    <div class="modal-header">
      <div class="modal-title">${cat ? '✏️ Edit Category' : '+ New Category'}</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label class="form-label">Name *</label>
        <input id="catf-name" class="form-input" value="${esc(cat?.name||'')}" placeholder="Category name" />
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">Icon</label>
          <select id="catf-icon" class="form-select">
            ${icons.map(ic=>`<option value="${ic}" ${(cat?.icon||'🏷️')===ic?'selected':''}>${ic} ${ic}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Color</label>
          <input id="catf-color" type="color" class="form-input" style="height:40px;padding:4px" value="${cat?.color||'#22d3ee'}" />
        </div>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveCategory(${cat?.id||'null'})">${cat?'Save':'Create'}</button>
    </div>`);
}

async function editCategory(id) {
  const cat = S.categories.find(c=>c.id===id);
  openCategoryModal(cat);
}

async function saveCategory(id) {
  const name = document.getElementById('catf-name').value.trim();
  if (!name) { toast('Name required','error'); return; }
  const payload = { name, icon: document.getElementById('catf-icon').value, color: document.getElementById('catf-color').value };
  try {
    if (id) await api.put(`/categories/${id}`, payload);
    else await api.post('/categories', payload);
    toast(id?'Category updated!':'Category created!','success');
    closeModal();
    await refreshShared();
    navigate('settings');
  } catch(e) { toast(e.message,'error'); }
}

async function deleteCategory(id) {
  if (!confirm('Delete this category?')) return;
  try {
    await api.delete(`/categories/${id}`);
    toast('Category deleted','success');
    await refreshShared();
    navigate('settings');
  } catch(e) { toast(e.message,'error'); }
}

// ── Tag Modal ──────────────────────────────────────────────────────────────
function openTagModal() {
  openModal(`
    <div class="modal-header">
      <div class="modal-title">+ New Tag</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label class="form-label">Tag Name *</label>
        <input id="tf-name" class="form-input" placeholder="e.g. fragile, seasonal, tools" />
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveTag()">Create</button>
    </div>`);
}

async function saveTag() {
  const name = document.getElementById('tf-name').value.trim();
  if (!name) { toast('Name required','error'); return; }
  try {
    await api.post('/tags', {name});
    toast('Tag created!','success');
    closeModal();
    await refreshShared();
    navigate('settings');
  } catch(e) { toast(e.message,'error'); }
}

async function deleteTag(id) {
  if (!confirm('Delete this tag? It will be removed from all items.')) return;
  try {
    await api.delete(`/tags/${id}`);
    toast('Tag deleted','success');
    await refreshShared();
    navigate('settings');
  } catch(e) { toast(e.message,'error'); }
}

// ── Tags Bulk Operations ──────────────────────────────────────────────────
function getSelectedTagIds() {
  return Array.from(document.querySelectorAll('.tag-checkbox:checked')).map(cb => parseInt(cb.value));
}

function updateTagBulkActions() {
  const ids = getSelectedTagIds();
  const bar = document.getElementById('tag-bulk-actions');
  const count = document.getElementById('tag-bulk-count');
  const selectAll = document.getElementById('tag-select-all');
  
  if (ids.length > 0) {
    bar.style.display = 'flex';
    count.textContent = ids.length;
  } else {
    bar.style.display = 'none';
  }
  
  if (selectAll) {
    selectAll.checked = (ids.length > 0 && ids.length === document.querySelectorAll('.tag-checkbox').length);
  }
}

function toggleAllTags(checked) {
  document.querySelectorAll('.tag-checkbox').forEach(cb => cb.checked = checked);
  updateTagBulkActions();
}

async function bulkAddTags() {
  const input = document.getElementById('bulk-add-tags-input');
  if (!input) return;
  const val = input.value.trim();
  if (!val) return;
  const parts = val.split(/[\s,]+/).filter(w => w.length > 0);
  if (!parts.length) return;
  
  try {
    const newTags = await api.post('/tags/bulk', { names: parts });
    for (const t of newTags) {
      if (!S.tags.find(existing => existing.id === t.id)) {
        S.tags.push(t);
      }
    }
    toast(`Added ${newTags.length} tag(s)`, 'success');
    input.value = '';
    selectSettingsSection('tags');
  } catch(e) {
    toast(e.message, 'error');
  }
}

async function bulkDeleteSelectedTags() {
  const ids = getSelectedTagIds();
  if (!ids.length) return;
  if (!confirm(`Delete ${ids.length} selected tag(s)? This cannot be undone.`)) return;
  
  try {
    await api.post('/tags/bulk-delete', { tag_ids: ids });
    S.tags = S.tags.filter(t => !ids.includes(t.id));
    toast(`Deleted ${ids.length} tag(s)`, 'success');
    selectSettingsSection('tags');
  } catch(e) {
    toast(e.message, 'error');
  }
}

async function openAssociateTagsModal() {
  const tagIds = getSelectedTagIds();
  if (!tagIds.length) return;
  
  const tags = S.tags.filter(t => tagIds.includes(t.id));
  const tagChips = tags.map(t => `<span class="tag">#${esc(t.name)}</span>`).join('');
  
  const items = await api.get('/items');
  let itemsHtml = items.length ? items.map(i => `
    <div style="padding: 8px; border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 12px; cursor: pointer;">
      <input type="checkbox" class="associate-item-cb" value="${i.id}" id="ai-${i.id}" style="cursor: pointer;">
      <label for="ai-${i.id}" style="flex: 1; cursor: pointer;">
        <div style="font-weight: 500;">${esc(i.name)}</div>
        <div style="font-size: 12px; color: var(--text-3);">${esc(i.category?.name || 'Uncategorized')}</div>
      </label>
    </div>
  `).join('') : '<div style="padding: 16px; text-align: center; color: var(--text-3);">No items available.</div>';

  openModal(`
    <div class="modal-header">
      <div class="modal-title">Associate Tags</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <div style="margin-bottom: 16px;">
        <div style="font-size: 13px; color: var(--text-2); margin-bottom: 8px;">Selected Tags:</div>
        <div style="display: flex; flex-wrap: wrap; gap: 6px;">${tagChips}</div>
      </div>
      
      <div style="font-size: 13px; color: var(--text-2); margin-bottom: 8px;">Select items to add these tags to:</div>
      
      <div style="display: flex; align-items: center; margin-bottom: 8px;">
        <input type="text" class="form-input form-sm" placeholder="Filter items..." oninput="filterAssociateItems(this.value)" style="flex: 1;">
      </div>
      
      <div class="associate-items-list" style="max-height: 300px; overflow-y: auto; border: 1px solid var(--border); border-radius: var(--radius);">
        ${itemsHtml}
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="submitAssociateTags([${tagIds.join(',')}])">Apply Tags</button>
    </div>
  `, true);
}

function filterAssociateItems(query) {
  const q = query.toLowerCase();
  document.querySelectorAll('.associate-items-list > div').forEach(div => {
    const text = div.textContent.toLowerCase();
    div.style.display = text.includes(q) ? 'flex' : 'none';
  });
}

async function submitAssociateTags(tagIds) {
  const itemIds = Array.from(document.querySelectorAll('.associate-item-cb:checked')).map(cb => parseInt(cb.value));
  if (!itemIds.length) {
    toast('No items selected', 'error');
    return;
  }
  
  try {
    await api.post('/tags/associate', { tag_ids: tagIds, item_ids: itemIds });
    toast(`Successfully paired tags with ${itemIds.length} item(s)!`, 'success');
    closeModal();
    selectSettingsSection('tags');
  } catch(e) {
    toast(e.message, 'error');
  }
}

async function openAssociateCategoryModal(categoryId, categoryName) {
  const items = await api.get('/items');
  let itemsHtml = items.length ? items.map(i => `
    <div style="padding: 8px; border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 12px; cursor: pointer;">
      <input type="checkbox" class="associate-category-cb" value="${i.id}" id="ac-${i.id}" style="cursor: pointer;" ${i.category_id === categoryId ? 'checked' : ''}>
      <label for="ac-${i.id}" style="flex: 1; cursor: pointer;">
        <div style="font-weight: 500;">${esc(i.name)}</div>
        <div style="font-size: 12px; color: var(--text-3);">${esc(i.category?.name || 'Uncategorized')}</div>
      </label>
    </div>
  `).join('') : '<div style="padding: 16px; text-align: center; color: var(--text-3);">No items available.</div>';

  openModal(`
    <div class="modal-header">
      <div class="modal-title">Associate with Category</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <div style="margin-bottom: 16px;">
        <div style="font-size: 13px; color: var(--text-2); margin-bottom: 8px;">Target Category:</div>
        <div style="font-weight: bold; font-size: 16px;">${categoryName}</div>
      </div>
      
      <div style="font-size: 13px; color: var(--text-2); margin-bottom: 8px;">Select items to move to this category:</div>
      
      <div style="display: flex; align-items: center; margin-bottom: 8px;">
        <input type="text" class="form-input form-sm" placeholder="Filter items..." oninput="filterAssociateCategoryItems(this.value)" style="flex: 1;">
      </div>
      
      <div class="associate-category-items-list" style="max-height: 300px; overflow-y: auto; border: 1px solid var(--border); border-radius: var(--radius);">
        ${itemsHtml}
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="submitAssociateCategory(${categoryId})">Update Selected Items</button>
    </div>
  `, true);
}

function filterAssociateCategoryItems(query) {
  const q = query.toLowerCase();
  document.querySelectorAll('.associate-category-items-list > div').forEach(div => {
    const text = div.textContent.toLowerCase();
    div.style.display = text.includes(q) ? 'flex' : 'none';
  });
}

async function submitAssociateCategory(categoryId) {
  const itemIds = Array.from(document.querySelectorAll('.associate-category-cb:checked')).map(cb => parseInt(cb.value));
  if (!itemIds.length) {
    toast('No items selected', 'error');
    return;
  }
  
  try {
    const res = await api.post('/categories/associate', { category_id: categoryId, item_ids: itemIds });
    toast(`Successfully moved ${res.updated} item(s) to category!`, 'success');
    closeModal();
    selectSettingsSection('categories');
  } catch (e) {
    toast(e.message, 'error');
  }
}

// ── Data Management Operations ────────────────────────────────────────────────

async function importCsvData(input) {
  const file = input.files[0];
  if (!file) return;
  const fd = new FormData();
  fd.append('file', file);
  document.getElementById('settings-content').innerHTML = '<div class="loader"><div class="spinner"></div> Importing...</div>';
  try {
    const res = await api.upload('/items/import', fd);
    toast(`Imported ${res.imported_count} item(s). A snapshot from before the import was saved.`, 'success');
    await refreshShared();
    selectSettingsSection('data');
  } catch(e) {
    toast(e.message, 'error');
    selectSettingsSection('data');
  }
}

function openWipeConfirmation() {
  openModal(`
    <div class="modal-header">
      <div class="modal-title">⚠️ Wipe Data</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <p style="color:var(--text-1);font-weight:500">Are you absolutely sure?</p>
      <p style="color:var(--text-2);font-size:13px;margin:12px 0;">This deletes all items and tags. A snapshot is saved first; to undo, restore it from Settings → Data Management → Snapshots.</p>
      <div class="form-group" style="margin-top:20px;">
        <label class="form-label" style="color:var(--danger)">Type "WIPE" to confirm</label>
        <input type="text" id="wipe-confirm-input" class="form-input" placeholder="WIPE" autocomplete="off" oninput="document.getElementById('btn-wipe-confirm').disabled = (this.value !== 'WIPE');" />
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-danger" id="btn-wipe-confirm" disabled onclick="submitWipeData()">Yes, Delete Everything</button>
    </div>
  `);
}

async function submitWipeData() {
  closeModal();
  document.getElementById('settings-content').innerHTML = '<div class="loader"><div class="spinner"></div> Wiping Data...</div>';
  try {
    const res = await api.delete('/items/wipe');
    toast('Data wiped. A snapshot was saved first' + (res.snapshot ? '' : ' (failed!)'), res.snapshot ? 'success' : 'error');
    await refreshShared();
    navigate('dashboard');
  } catch(e) {
    toast(e.message, 'error');
    selectSettingsSection('data');
  }
}

// ── Trash ─────────────────────────────────────────────────────────────────────
function _daysLeft(deletedAt, retention) {
  const d = new Date(deletedAt.endsWith('Z') ? deletedAt : deletedAt + 'Z');
  return Math.max(0, retention - Math.floor((Date.now() - d.getTime()) / 86400000));
}

async function loadTrash() {
  const el = document.getElementById('trash-content');
  if (!el) return;
  try {
    const t = await api.get('/items/trash');
    const btn = document.getElementById('btn-empty-trash');
    if (btn) btn.style.display = (t.items.length || t.documents.length) ? '' : 'none';
    if (!t.items.length && !t.documents.length) {
      el.innerHTML = `<div class="empty-state"><div class="empty-icon">🗑️</div><div class="empty-title">Trash is empty</div>
        <div class="empty-text">Deleted items and documents stay here for ${t.retention_days} days before they're removed for good.</div></div>`;
      return;
    }
    const itemRows = t.items.map(i => `
      <div class="settings-item">
        <span class="settings-item-icon">${i.thumb_path ? `<img src="/uploads/${i.thumb_path}" class="trash-thumb" alt="">` : '📦'}</span>
        <span class="settings-item-name">${esc(i.name)}<div class="trash-meta">${_daysLeft(i.deleted_at, t.retention_days)} days left</div></span>
        <div class="settings-item-actions always">
          <button class="btn btn-primary btn-sm" onclick="restoreFromTrash('item', ${i.id})">Restore</button>
          <button class="btn btn-danger btn-sm btn-icon" title="Delete forever" onclick="purgeFromTrash('item', ${i.id})">✕</button>
        </div>
      </div>`).join('');
    const docRows = t.documents.map(d => `
      <div class="settings-item">
        <span class="settings-item-icon">📄</span>
        <span class="settings-item-name">${esc(d.original_filename)}<div class="trash-meta">from ${esc(d.item_name)} · ${_daysLeft(d.deleted_at, t.retention_days)} days left</div></span>
        <div class="settings-item-actions always">
          <button class="btn btn-primary btn-sm" onclick="restoreFromTrash('doc', ${d.id}, ${d.item_id})">Restore</button>
          <button class="btn btn-danger btn-sm btn-icon" title="Delete forever" onclick="purgeFromTrash('doc', ${d.id}, ${d.item_id})">✕</button>
        </div>
      </div>`).join('');
    el.innerHTML = `
      <div style="font-size:13px;color:var(--text-2);margin-bottom:12px">Items are removed for good after ${t.retention_days} days.</div>
      ${t.items.length ? `<div class="settings-list" style="margin-bottom:16px">${itemRows}</div>` : ''}
      ${t.documents.length ? `<div style="font-weight:600;margin:8px 0">Documents</div><div class="settings-list">${docRows}</div>` : ''}`;
  } catch (e) {
    el.innerHTML = `<div class="empty-state"><div class="empty-text">${esc(e.message)}</div></div>`;
  }
}

async function restoreFromTrash(kind, id, itemId) {
  try {
    if (kind === 'item') await api.post(`/items/${id}/restore`);
    else await api.post(`/items/${itemId}/documents/${id}/restore`);
    toast('Restored', 'success');
    loadTrash();
    loadSidebarTree();
  } catch (e) { toast(e.message, 'error'); }
}

async function purgeFromTrash(kind, id, itemId) {
  if (!confirm('Delete this forever? This cannot be undone.')) return;
  try {
    if (kind === 'item') await api.delete(`/items/${id}/purge`);
    else await api.delete(`/items/${itemId}/documents/${id}/purge`);
    toast('Deleted forever', 'success');
    loadTrash();
  } catch (e) { toast(e.message, 'error'); }
}

async function emptyTrash() {
  if (!confirm('Delete everything in the Trash forever? This cannot be undone.')) return;
  try {
    const r = await api.post('/items/trash/empty');
    toast(`Deleted ${r.purged} thing(s) forever`, 'success');
    loadTrash();
  } catch (e) { toast(e.message, 'error'); }
}

// ── Snapshots ─────────────────────────────────────────────────────────────────
const _SNAP_LABELS = {
  'startup': 'App restart', 'daily': 'Daily', 'manual': 'Manual',
  'before-wipe': 'Before wipe', 'before-import': 'Before import', 'pre-restore': 'Before a restore',
};

async function loadSnapshots() {
  const el = document.getElementById('snapshot-list');
  if (!el) return;
  try {
    const snaps = await api.get('/snapshots');
    if (!snaps.length) { el.innerHTML = '<div style="color:var(--text-3);font-size:13px">No snapshots yet.</div>'; return; }
    el.innerHTML = `<div class="settings-list snapshot-list">${snaps.map(s => {
      const kind = s.reason.replace(/-\d+$/, '');
      const when = new Date(s.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
      return `
        <div class="settings-item">
          <span class="settings-item-name">${when}<div class="trash-meta">${_SNAP_LABELS[kind] || esc(kind)} · ${formatBytes(s.size)}</div></span>
          <div class="settings-item-actions always">
            <a class="btn btn-ghost btn-sm" href="/api/snapshots/${encodeURIComponent(s.name)}/download" title="Download">↓</a>
            <button class="btn btn-ghost btn-sm" onclick="openRestoreSnapshot('${s.name}', '${when}')">Restore…</button>
          </div>
        </div>`;
    }).join('')}</div>`;
  } catch (e) {
    el.innerHTML = `<div style="color:var(--text-3);font-size:13px">${esc(e.message)}</div>`;
  }
}

async function takeSnapshotNow() {
  try { await api.post('/snapshots'); toast('Snapshot saved', 'success'); loadSnapshots(); }
  catch (e) { toast(e.message, 'error'); }
}

function openRestoreSnapshot(name, when) {
  openModal(`
    <div class="modal-header">
      <div class="modal-title">Restore snapshot</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <p style="color:var(--text-1);font-weight:500">Go back to how things were on ${esc(when)}?</p>
      <p style="color:var(--text-2);font-size:13px;margin:12px 0;">All items, locations, categories and tags will be replaced with that copy. Anything added since will disappear from the app. A snapshot of right now is saved first, so you can switch back.</p>
      <div class="form-group" style="margin-top:20px;">
        <label class="form-label">Type "RESTORE" to confirm</label>
        <input type="text" id="restore-confirm-input" class="form-input" placeholder="RESTORE" autocomplete="off"
          oninput="document.getElementById('btn-restore-confirm').disabled = (this.value !== 'RESTORE');" />
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-danger" id="btn-restore-confirm" disabled onclick="submitRestoreSnapshot('${name}')">Restore</button>
    </div>`);
}

async function submitRestoreSnapshot(name) {
  try {
    await api.post(`/snapshots/${encodeURIComponent(name)}/restore`, { confirm: 'RESTORE' });
    closeModal();
    toast('Snapshot restored', 'success');
    await refreshShared();
    await loadSidebarTree();
    selectSettingsSection('data');
  } catch (e) { toast(e.message, 'error'); }
}

// ── Bulk actions ──────────────────────────────────────────────────────────────
function openBulkMoveModal() {
  const ids = [...S.selected];
  const locOptions = `<option value="">— No location —</option>` +
    locationPathIndented(S.locations).map(l => `<option value="${l.id}">${'—'.repeat(l.depth)} ${esc(l.name)}</option>`).join('');
  openModal(`
    <div class="modal-header">
      <div class="modal-title">Move ${ids.length} item${ids.length!==1?'s':''}</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label class="form-label">New location</label>
        <select id="bulk-move-loc" class="form-select">${locOptions}</select>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="submitBulkMove()">Move</button>
    </div>`);
}

async function submitBulkMove() {
  const ids = [...S.selected];
  const locId = parseInt(document.getElementById('bulk-move-loc').value) || null;
  try {
    const r = await api.post('/items/bulk-move', { item_ids: ids, location_id: locId });
    closeModal();
    toast(`Moved ${r.updated} item(s)`, 'success');
    await loadSidebarTree();
    exitSelectMode();
  } catch (e) { toast(e.message, 'error'); }
}

function openBulkCategoryModal() {
  const ids = [...S.selected];
  const catOptions = S.categories.map(c => `<option value="${c.id}">${esc(c.icon||'')} ${esc(c.name)}</option>`).join('');
  if (!catOptions) { toast('Add a category in Settings first', 'info'); return; }
  openModal(`
    <div class="modal-header">
      <div class="modal-title">Set category for ${ids.length} item${ids.length!==1?'s':''}</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label class="form-label">Category</label>
        <select id="bulk-cat" class="form-select">${catOptions}</select>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="submitBulkCategory()">Apply</button>
    </div>`);
}

async function submitBulkCategory() {
  const ids = [...S.selected];
  try {
    const r = await api.post('/categories/associate', { category_id: parseInt(document.getElementById('bulk-cat').value), item_ids: ids });
    closeModal();
    toast(`Updated ${r.updated} item(s)`, 'success');
    exitSelectMode();
  } catch (e) { toast(e.message, 'error'); }
}

async function bulkTrashSelected() {
  const ids = [...S.selected];
  if (!ids.length) return;
  try {
    const r = await api.post('/items/bulk-delete', { item_ids: ids });
    toast(`${r.trashed} item(s) moved to Trash`, 'success', { label: 'Undo', fn: () => restoreItems(ids) });
    await loadSidebarTree();
    exitSelectMode();
  } catch (e) { toast(e.message, 'error'); }
}

// ── QR labels ─────────────────────────────────────────────────────────────────
function _descendants(rootId) {
  const kids = {};
  S.locations.forEach(l => { (kids[l.parent_id] = kids[l.parent_id] || []).push(l); });
  const out = [];
  const walk = id => (kids[id] || []).sort((a, b) => a.name.localeCompare(b.name)).forEach(l => { out.push(l); walk(l.id); });
  walk(rootId);
  return out;
}

function _qrUrl(locId) {
  const target = `${location.origin}/#/location/${locId}`;
  return `/api/locations/${locId}/qr.svg?url=${encodeURIComponent(target)}`;
}

function openQrLabels(id) {
  const loc = S.locations.find(l => l.id === id);
  const subs = _descendants(id);
  openModal(`
    <div class="modal-header">
      <div class="modal-title">🏷️ QR label</div>
      <button class="modal-close" onclick="closeModal()">×</button>
    </div>
    <div class="modal-body" style="text-align:center">
      <img src="${_qrUrl(id)}" alt="QR code" style="width:200px;height:200px;background:#fff;border-radius:8px;padding:6px" />
      <div style="font-weight:600;margin-top:8px">${esc(loc ? loc.name : '')}</div>
      <div style="font-size:12px;color:var(--text-3);margin-top:4px">${esc(locationPath(id))}</div>
      <div style="font-size:13px;color:var(--text-2);margin-top:12px">Stick it on the bin or shelf. Scanning it with a phone opens this location.</div>
      ${subs.length ? `<label style="display:flex;gap:8px;justify-content:center;align-items:center;margin-top:16px;font-size:13px;cursor:pointer">
        <input type="checkbox" id="qr-include-subs" checked> Also print labels for the ${subs.length} location${subs.length!==1?'s':''} inside</label>` : ''}
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal()">Close</button>
      <button class="btn btn-primary" onclick="printQrLabels(${id})">🖨️ Print</button>
    </div>`);
}

function printQrLabels(id) {
  const inc = document.getElementById('qr-include-subs');
  const locs = [S.locations.find(l => l.id === id), ...(inc && inc.checked ? _descendants(id) : [])].filter(Boolean);
  const labels = locs.map(l => `
    <div class="label">
      <img src="${_qrUrl(l.id)}" alt="">
      <div class="name">${esc((l.icon || '') + ' ' + l.name)}</div>
      <div class="path">${esc(locationPath(l.id))}</div>
    </div>`).join('');
  const w = window.open('', '_blank');
  if (!w) { toast('Allow pop-ups to print labels', 'error'); return; }
  w.document.write(`<!DOCTYPE html><html><head><title>HomeAsset labels</title><style>
    body{font-family:Inter,system-ui,sans-serif;margin:12mm}
    .sheet{display:grid;grid-template-columns:repeat(auto-fill,60mm);gap:6mm}
    .label{border:1px dashed #999;border-radius:3mm;padding:3mm;text-align:center;break-inside:avoid}
    .label img{width:38mm;height:38mm}
    .name{font-weight:700;font-size:12pt;margin-top:1mm}
    .path{font-size:8pt;color:#555}
    @media print{.hint{display:none}}
  </style></head><body><p class="hint">Print, cut along the dashed lines, and stick on the bin or shelf.</p>
  <div class="sheet">${labels}</div>
  <script>Promise.all([...document.images].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r}))).then(()=>print())<\/script>
  </body></html>`);
  w.document.close();
}
