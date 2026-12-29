/**
 * KENZE — Smart Reply Assistant
 * Frontend application (vanilla ES6+ modules, no framework)
 * All API calls go to /api — backend holds all business logic.
 */

// ═══════════════════════════════════════════════
// API helpers
// ═══════════════════════════════════════════════

async function api(method, path, body) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const res = await fetch(`/api${path}`, opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) showLogin();
  if (!res.ok) throw Object.assign(new Error(data.error || 'خطأ من الخادم'), { code: data.code, status: res.status });
  return data;
}

const GET  = (path)        => api('GET',    path);
const POST = (path, body)  => api('POST',   path, body);
const PATCH= (path, body)  => api('PATCH',  path, body);
const DEL  = (path)        => api('DELETE', path);

// ═══════════════════════════════════════════════
// App State
// ═══════════════════════════════════════════════

const state = {
  conversations: [],       // list items
  unreadCount: 0,
  activeId: null,          // currently open conversation id
  detail: null,            // full detail object for active conv
  filter: 'all',
  query: '',
  templates: [],
  catalogMeta: null,
  suggestionKind: null,
  suggestionsOpen: window.innerWidth > 680,
  pendingSend: false,      // guard against double-send
  mobilePanel: 'inbox',   // 'inbox' | 'chat' | 'detail'
};

// ═══════════════════════════════════════════════
// DOM references
// ═══════════════════════════════════════════════

const $ = (id) => document.getElementById(id);

const els = {
  app:               $('app'),
  convList:          $('conv-list'),
  searchInput:       $('search-input'),
  emptyState:        $('empty-state'),
  convPanel:         $('conv-panel'),
  chatName:          $('chat-name'),
  chatStageBadge:    $('chat-stage-badge'),
  chatLastTime:      $('chat-last-time'),
  chatDemoDot:       $('chat-demo-dot'),
  messages:          $('messages'),
  productSection:    $('products-section'),
  productsList:      $('products-list'),
  productWarnings:   $('product-warnings'),
  suggestionsSection:$('suggestions-section'),
  suggestionsList:   $('suggestions-list'),
  replyInput:        $('reply-input'),
  btnSend:           $('btn-send'),
  btnSaveTemplate:   $('btn-save-template'),
  stageActions:      $('stage-actions'),
  convMenu:          $('conv-menu'),
  btnConvMenu:       $('btn-conv-menu'),
  btnBack:           $('btn-back'),
  followupBanner:    $('followup-banner'),
  followupBannerText:$('followup-banner-text'),
  btnFollowup:       $('btn-followup'),
  catalogStatus:     $('catalog-status'),
  catalogInfo:       $('catalog-info'),
  templatesList:     $('templates-list'),
  badgeAll:          $('badge-all'),
  badgeUnread:       $('badge-unread'),
  mobileUnreadBadge: $('mobile-unread-badge'),
  mobileChatBtn:     $('mobile-chat-btn'),
  demoNotice:        $('demo-notice'),
  demoNoticeText:    $('demo-notice-text'),
  notesSection:      $('notes-section'),
  notesList:         $('notes-list'),
  toast:             $('toast'),
};

// ═══════════════════════════════════════════════
// Toast
// ═══════════════════════════════════════════════

let toastTimer = null;
function toast(msg, type = '') {
  const el = els.toast;
  el.textContent = msg;
  el.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 3200);
}

// ═══════════════════════════════════════════════
// Time formatting
// ═══════════════════════════════════════════════

function relativeTime(isoStr) {
  if (!isoStr) return '';
  const diff = Date.now() - new Date(isoStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'الآن';
  if (mins < 60) return `${mins} د`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} س`;
  const days = Math.floor(hours / 24);
  return `${days} يوم`;
}

function fullTime(isoStr) {
  if (!isoStr) return '';
  return new Date(isoStr).toLocaleString('ar-EG', {
    hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short',
  });
}

// ═══════════════════════════════════════════════
// Stage labels
// ═══════════════════════════════════════════════

const STAGE_LABELS = {
  new:              'جديد',
  waiting_reply:    'تنتظر رد',
  awaiting_customer:'في الانتظار',
  chose_color:      'اختارت لون',
  missing_info:     'معلومات ناقصة',
  order_confirmed:  'أوردر مؤكد',
  not_interested:   'مش مهتمة',
  follow_up:        'متابعة',
};

function stageLabel(stage) {
  return STAGE_LABELS[stage] || stage;
}

// ═══════════════════════════════════════════════
// Conversation List
// ═══════════════════════════════════════════════

async function loadConversations() {
  try {
    const params = new URLSearchParams({ filter: state.filter });
    if (state.query) params.set('q', state.query);
    const data = await GET(`/conversations?${params}`);
    state.conversations = data.conversations || [];
    state.unreadCount = data.unreadCount || 0;
    renderConvList();
    updateBadges();
  } catch (err) {
    els.convList.innerHTML = `<div class="list-empty">تعذّر تحميل المحادثات</div>`;
  }
}

function renderConvList() {
  const convs = state.conversations;
  if (!convs.length) {
    els.convList.innerHTML = `<div class="list-empty">لا توجد محادثات</div>`;
    return;
  }
  els.convList.innerHTML = convs.map(convItemHtml).join('');
  els.convList.querySelectorAll('.conv-item').forEach((item) => {
    item.addEventListener('click', () => {
      openConversation(item.dataset.id);
    });
  });
}

function convItemHtml(conv) {
  const initials = (conv.customerName || '؟').slice(0, 1);
  const isActive = conv.id === state.activeId;
  const classes = [
    'conv-item',
    isActive ? 'active' : '',
    conv.unread ? 'unread' : '',
    conv.snoozedUntil ? 'snoozed' : '',
  ].filter(Boolean).join(' ');

  const tags = [];
  if (conv.followUp?.eligible) tags.push(`<span class="tag followup">متابعة</span>`);
  if (conv.important)           tags.push(`<span class="tag important">⭐ مهم</span>`);
  if (conv.productCount > 0)    tags.push(`<span class="tag products">${conv.productCount} منتج</span>`);

  const unreadDot = conv.unread ? `<div class="unread-dot"></div>` : '';
  const avatarClass = conv.important ? 'conv-avatar important' : 'conv-avatar';

  return `
    <div class="${classes}" data-id="${esc(conv.id)}" role="listitem" tabindex="0"
         aria-label="${esc(conv.customerName)}، ${stageLabel(conv.stage)}">
      <div class="${avatarClass}">${esc(initials)}</div>
      <div class="conv-info">
        <div class="conv-name-row">
          <span class="conv-name">${esc(conv.customerName)}</span>
          <span class="conv-time">${relativeTime(conv.lastMessageAt)}</span>
        </div>
        <div class="conv-preview">${esc(conv.lastMessagePreview || '—')}</div>
        <div class="conv-tags">
          <span class="stage-badge ${esc(conv.stage)}">${stageLabel(conv.stage)}</span>
          ${tags.join('')}
        </div>
      </div>
      ${unreadDot}
    </div>`;
}

function updateBadges() {
  const n = state.unreadCount;
  els.badgeAll.textContent = n > 0 ? String(n) : '';
  els.badgeUnread.textContent = n > 0 ? String(n) : '';
  if (n > 0) {
    els.mobileUnreadBadge.textContent = n > 99 ? '99+' : String(n);
    els.mobileUnreadBadge.hidden = false;
  } else {
    els.mobileUnreadBadge.hidden = true;
  }
}

// ═══════════════════════════════════════════════
// Open / render active conversation
// ═══════════════════════════════════════════════

async function openConversation(id) {
  state.activeId = id;
  els.emptyState.hidden = true;
  els.convPanel.hidden = false;
  renderConvList(); // highlight active

  // mark read immediately (optimistic)
  PATCH(`/conversations/${id}`, { markRead: true }).catch(() => {});

  await refreshDetail(id);
  scrollMessagesToBottom();

  // On mobile, switch to chat panel
  if (window.innerWidth <= 680) switchMobilePanel('chat');
  els.mobileChatBtn.disabled = false;
}

async function refreshDetail(id) {
  try {
    const data = await GET(`/conversations/${id}`);
    state.detail = data;
    renderConvDetail(data);
  } catch (err) {
    toast('تعذّر تحميل تفاصيل المحادثة', 'error');
  }
}

function renderConvDetail(data) {
  const { conversation: conv, messages, products, suggestions, warnings, notes, followUp } = data;

  // header
  els.chatName.textContent = conv.customerName;
  els.chatStageBadge.textContent = stageLabel(conv.stage);
  els.chatStageBadge.className = `stage-badge ${conv.stage}`;
  els.chatLastTime.textContent = conv.lastMessageAt ? relativeTime(conv.lastMessageAt) : '';

  // messages
  renderMessages(messages);

  // products
  renderProducts(products, warnings);

  // suggestions
  renderSuggestions(suggestions);

  // follow-up banner
  renderFollowupBanner(followUp, products);

  // notes
  renderNotes(notes);

  // mark active in sidebar
  renderConvList();
}

// ═══════════════════════════════════════════════
// Messages
// ═══════════════════════════════════════════════

function renderMessages(messages) {
  if (!messages.length) {
    els.messages.innerHTML = `<div class="muted-text" style="text-align:center;margin-top:40px">لا توجد رسائل بعد</div>`;
    return;
  }
  let lastDay = '';
  els.messages.innerHTML = messages.map((msg) => {
    const day = new Date(msg.createdAt).toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' });
    const separator = day === lastDay ? '' : `<div class="day-separator">${day}</div>`;
    lastDay = day;
    return separator + msgHtml(msg);
  }).join('');
}

function msgHtml(msg) {
  const dir = msg.direction; // 'in' | 'out'
  const isSimulated = msg.adapter === 'simulated' && dir === 'out';
  const statusIcon = dir === 'out' ? (isSimulated ? '✓' : '✓✓') : '';
  const simulatedLabel = isSimulated
    ? `<div class="msg-simulated-label">تجريبي — لم يُرسل لفيسبوك</div>` : '';

  return `
    <div class="msg-row ${esc(dir)}">
      <div class="msg-bubble">
        <div class="msg-text" dir="auto">${esc(msg.body)}</div>
        <div class="msg-meta">
          <span>${new Date(msg.createdAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span>
          ${statusIcon ? `<span class="msg-status-icon">${statusIcon}</span>` : ''}
        </div>
        ${simulatedLabel}
      </div>
    </div>`;
}

function scrollMessagesToBottom() {
  requestAnimationFrame(() => {
    els.messages.scrollTop = els.messages.scrollHeight;
  });
}

// ═══════════════════════════════════════════════
// Products
// ═══════════════════════════════════════════════

function renderProducts(products, warnings) {
  if (!products || products.length === 0) {
    els.productSection.hidden = true;
    return;
  }
  els.productSection.hidden = false;
  els.productsList.innerHTML = products.map(productChipHtml).join('');
  els.productsList.querySelectorAll('.product-chip-remove').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await removeProduct(btn.dataset.code);
    });
  });

  // warnings
  const allWarnings = warnings || [];
  if (allWarnings.length) {
    els.productWarnings.innerHTML = allWarnings
      .map((w) => `<div class="warn-line">${esc(w)}</div>`).join('');
  } else {
    els.productWarnings.innerHTML = '';
  }
}

function productChipHtml(product) {
  const colorCount = (product.colors || []).filter((c) => c.sellable).length;
  const unavailable = !product.active || !product.found || colorCount === 0;
  return `
    <div class="product-chip ${unavailable ? 'unavailable' : ''}"
         title="${esc(product.name)} — ${colorCount} لون متاح">
      <span class="product-chip-code">${esc(product.code)}</span>
      <span class="product-chip-name">${esc(product.name || product.code)}</span>
      <button class="product-chip-remove" data-code="${esc(product.code)}"
              aria-label="إزالة ${esc(product.code)}">✕</button>
    </div>`;
}

async function removeProduct(code) {
  if (!state.activeId) return;
  try {
    const data = await DEL(`/conversations/${state.activeId}/products/${encodeURIComponent(code)}`);
    state.detail = data;
    renderConvDetail(data);
    toast('تم حذف المنتج', 'success');
  } catch (err) {
    toast(err.message || 'تعذّر حذف المنتج', 'error');
  }
}

// ═══════════════════════════════════════════════
// Suggested Replies
// ═══════════════════════════════════════════════

function renderSuggestions(suggestions) {
  if (!suggestions || !suggestions.length) {
    els.suggestionsSection.hidden = true;
    return;
  }
  els.suggestionsSection.hidden = false;
  const selected = suggestions.find((s) => s.kind === state.suggestionKind) || suggestions[0];
  els.suggestionsList.innerHTML = `
    <div class="suggestion-tabs">
      ${suggestions.map((s) => `<button class="suggestion-tab ${s === selected ? 'active' : ''}"
        data-kind="${esc(s.kind)}" aria-pressed="${s === selected}">${esc(s.title)}</button>`).join('')}
    </div>
    <div class="suggestion-preview">
      <div class="suggestion-body-text" dir="auto">${esc(selected.body)}</div>
      <div class="suggestion-actions">
        <button class="btn-suggestion-send">إرسال</button>
        <button class="btn-suggestion-edit">تعديل</button>
      </div>
    </div>`;

  els.suggestionsList.querySelectorAll('.suggestion-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.suggestionKind = tab.dataset.kind;
      renderSuggestions(suggestions);
    });
  });
  els.suggestionsList.querySelector('.btn-suggestion-send')
    .addEventListener('click', () => sendMessage(selected.body));
  els.suggestionsList.querySelector('.btn-suggestion-edit')
    .addEventListener('click', () => openEditReplyModal(selected.body));
}

// ═══════════════════════════════════════════════
// Follow-up Banner
// ═══════════════════════════════════════════════

function renderFollowupBanner(followUp, products) {
  if (!followUp?.eligible) {
    els.followupBanner.hidden = true;
    return;
  }
  const bucket = followUp.bucket === '24h' ? '24 ساعة' : '6 ساعات';
  const outside = followUp.outsideWindow ? ' (خارج نافذة ماسنجر 24 ساعة)' : '';
  els.followupBannerText.textContent = `مرّت ${bucket} من غير رد${outside}`;
  els.followupBanner.hidden = false;
}

// ═══════════════════════════════════════════════
// Notes
// ═══════════════════════════════════════════════

function renderNotes(notes) {
  els.notesSection.hidden = !notes || notes.length === 0;
  if (!notes || notes.length === 0) return;
  els.notesList.innerHTML = notes.map((note) => `
    <div class="note-item">
      <div>${esc(note.body)}</div>
      <div class="note-item-time">${fullTime(note.createdAt)}</div>
    </div>`).join('');
}

// ═══════════════════════════════════════════════
// Sending messages
// ═══════════════════════════════════════════════

async function sendMessage(body) {
  if (!state.activeId || state.pendingSend) return;
  const text = (body || '').trim();
  if (!text) { toast('اكتبي الرسالة الأول', 'error'); return; }

  state.pendingSend = true;
  els.btnSend.disabled = true;
  els.btnSend.innerHTML = `<span class="spinner"></span>`;

  try {
    const clientMessageId = `cm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const data = await POST(`/conversations/${state.activeId}/messages`, { body: text, clientMessageId });
    state.detail = data.detail;
    renderConvDetail(data.detail);
    scrollMessagesToBottom();
    // clear composer if it was custom text
    if (els.replyInput.value.trim() === text) els.replyInput.value = '';
    toast('تم الإرسال (تجريبي)', 'success');
    loadConversations(); // refresh list
  } catch (err) {
    toast(err.message || 'تعذّر الإرسال', 'error');
  } finally {
    state.pendingSend = false;
    els.btnSend.disabled = false;
    els.btnSend.innerHTML = `إرسال <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`;
  }
}

// ═══════════════════════════════════════════════
// Catalog
// ═══════════════════════════════════════════════

async function loadCatalogMeta() {
  try {
    const data = await GET('/status');
    state.catalogMeta = data.catalog;
    renderCatalogStatus();
  } catch {
    // non-critical
  }
}

function renderCatalogStatus() {
  const meta = state.catalogMeta;
  if (!meta) return;
  const demo = meta.demo ? ' (بيانات تجريبية)' : '';
  const synced = meta.syncedAt ? `آخر تحديث: ${relativeTime(meta.syncedAt)}` : 'لم يتزامن بعد';
  els.catalogStatus.textContent = `${meta.productCount || 0} منتج${demo} · ${synced}`;
  els.catalogInfo.innerHTML = `
    <div class="catalog-row"><span class="catalog-label">المصدر:</span><span>${esc(meta.provider || 'غير محدد')}</span></div>
    <div class="catalog-row"><span class="catalog-label">المنتجات:</span><span>${meta.productCount || 0}</span></div>
    <div class="catalog-row"><span class="catalog-label">آخر تحديث:</span><span>${meta.syncedAt ? fullTime(meta.syncedAt) : '—'}</span></div>
    ${meta.demo ? `<div style="color:var(--warn);font-size:11px;margin-top:4px">⚠ بيانات تجريبية</div>` : ''}
    ${meta.error ? `<div style="color:var(--danger);font-size:11px;margin-top:4px">خطأ: ${esc(meta.error)}</div>` : ''}`;
}

async function syncCatalog() {
  els.catalogStatus.textContent = 'جاري التحديث…';
  try {
    await POST('/catalog/sync', {});
    await loadCatalogMeta();
    toast('تم تحديث الكتالوج', 'success');
    if (state.activeId) refreshDetail(state.activeId);
  } catch (err) {
    toast(err.message || 'تعذّر تحديث الكتالوج', 'error');
    loadCatalogMeta();
  }
}

// ═══════════════════════════════════════════════
// Templates
// ═══════════════════════════════════════════════

async function loadTemplates() {
  try {
    const data = await GET('/templates');
    state.templates = data.templates || [];
    renderTemplatesList();
  } catch { /* non-critical */ }
}

function renderTemplatesList() {
  const list = state.templates;
  if (!list.length) {
    els.templatesList.innerHTML = `<span class="muted-text">لا يوجد قوالب بعد</span>`;
    return;
  }
  els.templatesList.innerHTML = list.map((t) => `
    <div class="template-item" data-id="${esc(t.id)}" title="${esc(t.body)}">
      <span class="template-item-text">${esc(t.body)}</span>
      <button class="template-use-btn" data-body="${esc(t.body)}" aria-label="استخدام القالب">استخدم</button>
    </div>`).join('');
  els.templatesList.querySelectorAll('.template-use-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.replyInput.value = btn.dataset.body;
      els.replyInput.focus();
      if (window.innerWidth <= 680) switchMobilePanel('chat');
    });
  });
}

// ═══════════════════════════════════════════════
// Modals
// ═══════════════════════════════════════════════

function openModal(id) {
  const modal = $(id);
  modal.hidden = false;
  // focus first input
  setTimeout(() => {
    const input = modal.querySelector('input, textarea');
    if (input) input.focus();
  }, 50);
}

function closeModal(id) {
  const modal = $(id);
  modal.hidden = true;
  // clear error messages
  modal.querySelectorAll('.form-error').forEach((el) => { el.hidden = true; el.textContent = ''; });
}

// wire close buttons
document.querySelectorAll('.modal-close, .modal-close-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const modal = btn.closest('.modal-overlay');
    if (modal) closeModal(modal.id);
  });
});
document.querySelectorAll('.modal-overlay').forEach((overlay) => {
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal(overlay.id);
  });
});

// — Add Product Modal —
$('btn-add-product').addEventListener('click', () => {
  $('product-code-input').value = '';
  openModal('modal-add-product');
});
$('btn-add-product-confirm').addEventListener('click', async () => {
  const code = $('product-code-input').value.trim();
  const errEl = $('add-product-error');
  if (!code) { errEl.textContent = 'اكتبي كود المنتج'; errEl.hidden = false; return; }
  try {
    const data = await POST(`/conversations/${state.activeId}/products`, { code });
    state.detail = data;
    renderConvDetail(data);
    closeModal('modal-add-product');
    toast('تمت الإضافة', 'success');
  } catch (err) {
    errEl.textContent = err.message || 'الكود غير موجود في الكتالوج';
    errEl.hidden = false;
  }
});

// — Simulate Incoming Modal —
$('btn-simulate-confirm').addEventListener('click', async () => {
  const body = $('simulate-input').value.trim();
  const errEl = $('simulate-error');
  if (!body) { errEl.textContent = 'اكتبي رسالة أول'; errEl.hidden = false; return; }
  try {
    const data = await POST(`/conversations/${state.activeId}/incoming`, { body });
    state.detail = data.detail;
    renderConvDetail(data.detail);
    scrollMessagesToBottom();
    closeModal('modal-simulate');
    $('simulate-input').value = '';
    loadConversations();
    toast('تمت محاكاة الرسالة الواردة', 'success');
  } catch (err) {
    errEl.textContent = err.message || 'تعذّرت المحاكاة';
    errEl.hidden = false;
  }
});

// — New Conversation Modal —
$('btn-new-conv').addEventListener('click', () => {
  $('new-conv-name').value = '';
  openModal('modal-new-conv');
});
$('btn-new-conv-confirm').addEventListener('click', async () => {
  const customerName = $('new-conv-name').value.trim();
  try {
    const data = await POST('/conversations', { customerName });
    await loadConversations();
    openConversation(data.conversation.id);
    closeModal('modal-new-conv');
    toast('تم إنشاء المحادثة', 'success');
  } catch (err) {
    toast(err.message || 'تعذّر الإنشاء', 'error');
  }
});

// — Add Note Modal —
$('btn-note-confirm').addEventListener('click', async () => {
  const body = $('note-input').value.trim();
  const errEl = $('note-error');
  if (!body) { errEl.textContent = 'اكتبي الملاحظة'; errEl.hidden = false; return; }
  try {
    const data = await POST(`/conversations/${state.activeId}/notes`, { body });
    state.detail = data;
    renderConvDetail(data);
    closeModal('modal-note');
    $('note-input').value = '';
    toast('تم حفظ الملاحظة', 'success');
  } catch (err) {
    errEl.textContent = err.message || 'تعذّر الحفظ';
    errEl.hidden = false;
  }
});

// — Templates Modal —
$('btn-manage-templates').addEventListener('click', () => {
  renderTemplatesManageModal();
  openModal('modal-templates');
});
function renderTemplatesManageModal() {
  const list = state.templates;
  $('templates-manage-list').innerHTML = list.length
    ? list.map((t) => `
        <div class="template-manage-item">
          <span class="template-manage-text">${esc(t.body)}</span>
          <button class="template-delete-btn" data-id="${esc(t.id)}" aria-label="حذف القالب">🗑</button>
        </div>`).join('')
    : '<span class="muted-text">لا يوجد قوالب بعد</span>';
  $('templates-manage-list').querySelectorAll('.template-delete-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await DEL(`/templates/${btn.dataset.id}`);
        await loadTemplates();
        renderTemplatesManageModal();
        toast('تم الحذف', 'success');
      } catch (err) {
        toast(err.message || 'تعذّر الحذف', 'error');
      }
    });
  });
}
$('btn-template-save').addEventListener('click', async () => {
  const body = $('new-template-input').value.trim();
  const errEl = $('template-error');
  if (!body) { errEl.textContent = 'اكتبي نص القالب'; errEl.hidden = false; return; }
  try {
    await POST('/templates', { body });
    await loadTemplates();
    renderTemplatesManageModal();
    $('new-template-input').value = '';
    errEl.hidden = true;
    toast('تم حفظ القالب', 'success');
  } catch (err) {
    errEl.textContent = err.message || 'تعذّر الحفظ';
    errEl.hidden = false;
  }
});

// — Edit Reply Modal —
function openEditReplyModal(body) {
  $('edit-reply-input').value = body;
  $('edit-reply-error').hidden = true;
  openModal('modal-edit-reply');
}
$('btn-edit-reply-send').addEventListener('click', async () => {
  const body = $('edit-reply-input').value.trim();
  const errEl = $('edit-reply-error');
  if (!body) { errEl.textContent = 'اكتبي الرسالة'; errEl.hidden = false; return; }
  closeModal('modal-edit-reply');
  await sendMessage(body);
});

// ═══════════════════════════════════════════════
// Conversation Menu (dropdown)
// ═══════════════════════════════════════════════

els.btnConvMenu.addEventListener('click', (e) => {
  e.stopPropagation();
  els.convMenu.hidden = !els.convMenu.hidden;
});
document.addEventListener('click', () => { els.convMenu.hidden = true; });

els.convMenu.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn || !state.activeId) return;
  const action = btn.dataset.action;
  els.convMenu.hidden = true;

  if (action === 'toggle-important') {
    const isImportant = state.detail?.conversation?.important;
    try {
      const data = await PATCH(`/conversations/${state.activeId}`, { important: !isImportant });
      state.detail = data;
      renderConvDetail(data);
      loadConversations();
      toast(isImportant ? 'تم إلغاء التمييز' : 'تم التمييز كمهم', 'success');
    } catch (err) { toast(err.message, 'error'); }
  }
  else if (action === 'snooze-6') {
    try {
      const data = await PATCH(`/conversations/${state.activeId}`, { snoozeHours: 6 });
      state.detail = data;
      renderConvDetail(data);
      loadConversations();
      toast('تم التأجيل 6 ساعات', 'success');
    } catch (err) { toast(err.message, 'error'); }
  }
  else if (action === 'snooze-24') {
    try {
      const data = await PATCH(`/conversations/${state.activeId}`, { snoozeHours: 24 });
      state.detail = data;
      renderConvDetail(data);
      loadConversations();
      toast('تم التأجيل 24 ساعة', 'success');
    } catch (err) { toast(err.message, 'error'); }
  }
  else if (action === 'unsnooze') {
    try {
      const data = await PATCH(`/conversations/${state.activeId}`, { snoozeHours: 0 });
      state.detail = data;
      renderConvDetail(data);
      loadConversations();
      toast('تم إلغاء التأجيل', 'success');
    } catch (err) { toast(err.message, 'error'); }
  }
  else if (action === 'add-note') {
    $('note-input').value = '';
    openModal('modal-note');
  }
  else if (action === 'simulate-incoming') {
    $('simulate-input').value = '';
    openModal('modal-simulate');
  }
  else if (action === 'mark-not-interested') {
    try {
      const data = await PATCH(`/conversations/${state.activeId}`, { stage: 'not_interested' });
      state.detail = data;
      renderConvDetail(data);
      loadConversations();
      toast('تم التحديد كغير مهتمة');
    } catch (err) { toast(err.message, 'error'); }
  }
});

// ═══════════════════════════════════════════════
// Stage Quick-Action buttons
// ═══════════════════════════════════════════════

els.stageActions.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-stage]');
  if (!btn || !state.activeId) return;
  try {
    const data = await PATCH(`/conversations/${state.activeId}`, { stage: btn.dataset.stage });
    state.detail = data;
    renderConvDetail(data);
    loadConversations();
    toast(`تم تحديث الحالة: ${stageLabel(btn.dataset.stage)}`, 'success');
  } catch (err) {
    toast(err.message || 'تعذّر التحديث', 'error');
  }
});

// ═══════════════════════════════════════════════
// Follow-up button
// ═══════════════════════════════════════════════

els.btnFollowup.addEventListener('click', () => {
  if (!state.detail) return;
  const suggestions = state.detail.suggestions || [];
  const followupSuggestion = suggestions.find((s) =>
    s.kind === 'follow_up_soft' || s.kind === 'follow_up_direct' || s.kind === 'follow_up_wait'
  );
  if (followupSuggestion) {
    els.replyInput.value = followupSuggestion.body;
    els.replyInput.focus();
    els.replyInput.scrollIntoView({ behavior: 'smooth' });
  } else {
    toast('لا يوجد رد متابعة مقترح', 'error');
  }
});

// ═══════════════════════════════════════════════
// Composer — Send & Save Template
// ═══════════════════════════════════════════════

els.btnSend.addEventListener('click', () => {
  sendMessage(els.replyInput.value.trim());
});

els.replyInput.addEventListener('keydown', (e) => {
  // Ctrl+Enter or Cmd+Enter to send
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    sendMessage(els.replyInput.value.trim());
  }
});

els.btnSaveTemplate.addEventListener('click', async () => {
  const body = els.replyInput.value.trim();
  if (!body) { toast('اكتبي الرسالة أول', 'error'); return; }
  try {
    await POST('/templates', { body });
    await loadTemplates();
    toast('تم حفظ القالب', 'success');
  } catch (err) {
    toast(err.message || 'تعذّر حفظ القالب', 'error');
  }
});

// ═══════════════════════════════════════════════
// Catalog sync buttons
// ═══════════════════════════════════════════════

$('btn-sync-catalog').addEventListener('click', syncCatalog);
$('btn-sync-catalog-2').addEventListener('click', syncCatalog);

// ═══════════════════════════════════════════════
// Filters and search
// ═══════════════════════════════════════════════

document.querySelectorAll('.filter-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.filter = btn.dataset.filter;
    loadConversations();
  });
});

let searchTimer = null;
els.searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.query = els.searchInput.value.trim();
    loadConversations();
  }, 280);
});

// ═══════════════════════════════════════════════
// Back button (mobile)
// ═══════════════════════════════════════════════

els.btnBack.addEventListener('click', () => {
  switchMobilePanel('inbox');
});

// ═══════════════════════════════════════════════
// Mobile bottom navigation
// ═══════════════════════════════════════════════

document.querySelectorAll('.bottom-nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    const panel = btn.dataset.panel;
    switchMobilePanel(panel);
  });
});

function switchMobilePanel(panel) {
  state.mobilePanel = panel;
  els.app.classList.remove('panel-inbox', 'panel-chat', 'panel-detail');
  els.app.classList.add(`panel-${panel}`);
  document.querySelectorAll('.bottom-nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.panel === panel);
  });
}

// ═══════════════════════════════════════════════
// Status — demo notice on empty state
// ═══════════════════════════════════════════════

async function loadStatus() {
  try {
    const data = await GET('/status');
    const messaging = data.messaging;
    if (messaging && messaging.notice) {
      els.demoNoticeText.textContent = messaging.notice;
      els.demoNotice.hidden = false;
    }
  } catch { /* ignore */ }
}

// ═══════════════════════════════════════════════
// Auto-refresh (every 30 seconds when a conv is open)
// ═══════════════════════════════════════════════

setInterval(() => {
  if (!$('login').hidden) return;
  loadConversations();
  if (state.activeId) {
    refreshDetail(state.activeId).then(() => {
      // only scroll if already at bottom
      const m = els.messages;
      const nearBottom = m.scrollHeight - m.scrollTop - m.clientHeight < 100;
      if (nearBottom) scrollMessagesToBottom();
    });
  }
}, 30000);

// ═══════════════════════════════════════════════
// Escape helper (XSS prevention)
// ═══════════════════════════════════════════════

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ═══════════════════════════════════════════════
// Bootstrap
// ═══════════════════════════════════════════════

function showLogin() {
  $('login').hidden = false;
  $('app').inert = true;
  $('bottom-nav').inert = true;
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = $('login-error');
  errEl.hidden = true;
  try {
    await POST('/auth/login', { password: $('login-password').value });
    location.reload();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

$('btn-logout').addEventListener('click', async () => {
  await POST('/auth/logout', {});
  location.reload();
});

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#161311' : '#1E1A17';
  $('btn-theme').setAttribute('aria-pressed', String(theme === 'dark'));
}

setTheme(document.documentElement.dataset.theme);
$('btn-theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(next);
  try { localStorage.setItem('theme', next); } catch {}
});

function applySuggestionsOpen() {
  els.suggestionsSection.classList.toggle('collapsed', !state.suggestionsOpen);
  $('btn-toggle-suggestions').setAttribute('aria-expanded', String(state.suggestionsOpen));
}

$('btn-toggle-suggestions').addEventListener('click', () => {
  state.suggestionsOpen = !state.suggestionsOpen;
  applySuggestionsOpen();
});

async function init() {
  // Start on mobile with inbox panel
  if (window.innerWidth <= 680) {
    switchMobilePanel('inbox');
  }
  applySuggestionsOpen();

  const session = await GET('/auth/session').catch(() => null);
  if (session && !session.signedIn) return showLogin();
  $('btn-logout').hidden = !session?.required;

  await Promise.all([
    loadConversations(),
    loadCatalogMeta(),
    loadTemplates(),
    loadStatus(),
  ]);
}

init();
