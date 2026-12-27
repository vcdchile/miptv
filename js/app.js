import {
  APP_VERSION_CODE,
  SECTION_ALL,
  SECTION_FAVORITES,
  buildSections,
  checkChannelSignal,
  fetchPlaylistFromSource,
  fetchRemoteStatus,
  parseM3u,
} from './m3u.js';
import { MAX_AUTO_RELOADS, MAX_SLOTS, MultiPlayerEngine } from './player.js';

const STORAGE_KEYS = {
  config: 'miptv_pwa_config_v1',
  playlistRaw: 'miptv_pwa_playlist_raw_v1',
  updatedAt: 'miptv_pwa_updated_at_v1',
  favorites: 'miptv_pwa_favorites_v1',
  iconSize: 'miptv_pwa_icon_size_v1',
  disclaimerAccepted: 'miptv_pwa_disclaimer_v1',
};

const ZOOM_STEPS = [
  { key: 'normal', label: '1.0x', scale: 1 },
  { key: 'zoom115', label: '1.15x', scale: 1.15 },
  { key: 'zoom130', label: '1.3x', scale: 1.3 },
];

const ASPECT_STEPS = [
  { key: 'normal', label: 'Orig', className: '' },
  { key: 'wide', label: '16:9', className: 'aspect-wide' },
  { key: 'fill', label: 'Llenar', className: 'aspect-fill' },
];

const ICON_SIZE_LABELS = {
  small: 'Pequeño',
  medium: 'Mediano',
  large: 'Grande',
};

const LAYOUT_SLOT_COUNTS = {
  single: 1,
  pip: 2,
  dual: 2,
  quad: 4,
};

const state = {
  config: loadJson(STORAGE_KEYS.config, {
    playlistUrl: '',
    githubToken: '',
    configUrl: '',
    corsProxy: '',
  }),
  channels: [],
  sections: [SECTION_ALL],
  selectedSection: SECTION_ALL,
  searchQuery: '',
  drawerSection: SECTION_ALL,
  drawerQuery: '',
  favorites: new Set(loadJson(STORAGE_KEYS.favorites, [])),
  iconSize: localStorage.getItem(STORAGE_KEYS.iconSize) || 'medium',
  updatedAt: Number(localStorage.getItem(STORAGE_KEYS.updatedAt) || 0) || null,
  signalStatuses: Object.create(null),
  isCheckingSignals: false,
  signalAbortController: null,
  isRefreshing: false,
  playlistError: '',
  remoteBlockedMessage: '',

  // Player
  isPlayerOpen: false,
  layout: 'single',
  slotChannels: [null, null, null, null],
  slotStates: [],
  focusedSlotIndex: 0,
  activeAudioSlot: 0,
  isMutedAll: false,
  zoomIndex: 0,
  aspectIndex: 0,
  hudVisible: false,
  pickingSlotIndex: null,
  hudTimer: null,
  osdTimer: null,
  deferredInstallPrompt: null,
};

const dom = {};
const player = new MultiPlayerEngine((slotStates) => {
  state.slotStates = slotStates;
  renderPlayerStatusOnly();
});

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function getEl(id) {
  return document.getElementById(id);
}

function initDomRefs() {
  const ids = [
    'intro-splash', 'intro-status',
    'blocked-screen', 'blocked-message', 'blocked-retry-btn',
    'catalog-view', 'catalog-meta',
    'search-wrap', 'search-toggle-btn', 'search-input',
    'check-signals-btn', 'check-signals-label',
    'icon-size-btn', 'icon-size-label', 'icon-size-menu',
    'open-multiview-btn', 'install-pwa-btn', 'refresh-btn', 'settings-btn', 'disclaimer-btn',
    'status-banner', 'status-banner-text', 'status-banner-close',
    'sections-nav', 'empty-state', 'empty-title', 'empty-body', 'empty-config-btn', 'empty-retry-btn',
    'channels-grid',
    'player-view', 'player-grid', 'channel-osd',
    'drawer-backdrop', 'drawer-title', 'drawer-search-toggle', 'drawer-close-btn',
    'drawer-search-input', 'drawer-sections', 'drawer-list',
    'player-hud', 'hud-back-btn', 'hud-channels-btn', 'hud-channels-label',
    'hud-zoom-btn', 'hud-aspect-btn', 'hud-layout-single', 'hud-layout-pip',
    'hud-layout-dual', 'hud-layout-quad', 'hud-native-pip-btn',
    'hud-mute-btn', 'hud-reload-btn', 'hud-refresh-btn', 'hud-hide-btn', 'hud-tech-pill',
    'settings-modal', 'settings-close-btn', 'settings-form',
    'input-playlist-url', 'input-github-token', 'input-config-url', 'input-cors-proxy',
    'input-m3u-file', 'clear-data-btn',
    'disclaimer-modal', 'disclaimer-accept-btn',
  ];
  for (const id of ids) dom[id] = getEl(id);
}

function createLogoElement(channel, className) {
  const wrap = document.createElement('div');
  wrap.className = className;

  const showMonogram = () => {
    wrap.textContent = '';
    const mono = document.createElement('span');
    mono.className = 'logo-monogram';
    const parts = channel.name.trim().split(/\s+/).slice(0, 2);
    mono.textContent = parts.map((p) => p[0] || '').join('').toUpperCase() || 'TV';
    wrap.appendChild(mono);
  };

  if (channel.logoUrl) {
    const img = document.createElement('img');
    img.src = channel.logoUrl;
    img.alt = channel.name;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.onerror = showMonogram;
    wrap.appendChild(img);
  } else {
    showMonogram();
  }
  return wrap;
}

function formatTechInfo(slotState) {
  if (!slotState) return '';
  const parts = [];
  if (slotState.videoHeight >= 100 && slotState.videoWidth >= 100) {
    const h = slotState.videoHeight;
    if (h >= 2100) parts.push(`4K (${slotState.videoWidth}×${h})`);
    else if (h >= 1400) parts.push('1440p');
    else if (h >= 1000) parts.push('1080p');
    else if (h >= 700) parts.push('720p');
    else if (h >= 460) parts.push('480p');
    else parts.push(`${h}p`);
  }
  if (slotState.videoCodec) parts.push(slotState.videoCodec);
  if (slotState.audioLabel) parts.push(slotState.audioLabel);
  return parts.join(' • ');
}

function showBanner(text) {
  dom['status-banner-text'].textContent = text;
  dom['status-banner'].classList.remove('hidden');
  clearTimeout(showBanner._timer);
  showBanner._timer = setTimeout(() => {
    dom['status-banner'].classList.add('hidden');
  }, 4500);
}

function updateChannels(channels, updatedAt = null) {
  state.channels = channels;
  if (updatedAt) {
    state.updatedAt = updatedAt;
    localStorage.setItem(STORAGE_KEYS.updatedAt, String(updatedAt));
  }
  state.sections = buildSections(state.channels, state.favorites);
  if (!state.sections.includes(state.selectedSection)) {
    state.selectedSection = SECTION_ALL;
  }
  if (!state.sections.includes(state.drawerSection)) {
    state.drawerSection = SECTION_ALL;
  }
  renderCatalog();
  if (state.pickingSlotIndex !== null) renderDrawer();
}

function getFilteredChannels(section, query) {
  const q = query.trim().toLowerCase();
  return state.channels.filter((ch) => {
    const matchSec =
      section === SECTION_ALL
        ? true
        : section === SECTION_FAVORITES
          ? state.favorites.has(ch.id)
          : ch.section === section;
    const matchQuery =
      !q || ch.name.toLowerCase().includes(q) || ch.section.toLowerCase().includes(q);
    return matchSec && matchQuery;
  });
}

function renderCatalog() {
  const timeStr = state.updatedAt
    ? new Date(state.updatedAt).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })
    : '';
  dom['catalog-meta'].textContent = timeStr
    ? `${state.channels.length} canales • ${timeStr}`
    : `${state.channels.length} canales`;

  dom['icon-size-label'].textContent = ICON_SIZE_LABELS[state.iconSize] || 'Mediano';
  dom['channels-grid'].className = `channels-grid size-${state.iconSize}`;

  // Signal button label
  const statuses = Object.values(state.signalStatuses);
  if (state.isCheckingSignals) {
    dom['check-signals-btn'].classList.add('active');
    dom['check-signals-label'].textContent = 'Revisando…';
  } else if (statuses.length > 0) {
    const online = statuses.filter((s) => s === 'online').length;
    const offline = statuses.filter((s) => s === 'offline').length;
    dom['check-signals-btn'].classList.add('active');
    dom['check-signals-label'].textContent = `${online} ON • ${offline} OFF`;
  } else {
    dom['check-signals-btn'].classList.remove('active');
    dom['check-signals-label'].textContent = 'Señal';
  }

  // Refresh spinner
  dom['refresh-btn'].classList.toggle('spinning', state.isRefreshing);
  dom['hud-refresh-btn'].classList.toggle('spinning', state.isRefreshing);

  // Sections
  dom['sections-nav'].textContent = '';
  for (const section of state.sections) {
    const count =
      section === SECTION_ALL
        ? state.channels.length
        : section === SECTION_FAVORITES
          ? state.channels.filter((c) => state.favorites.has(c.id)).length
          : state.channels.filter((c) => c.section === section).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `section-btn${section === state.selectedSection ? ' active' : ''}`;
    const nameSpan = document.createElement('span');
    nameSpan.textContent = section;
    const countSpan = document.createElement('span');
    countSpan.className = 'section-count';
    countSpan.textContent = String(count);
    btn.append(nameSpan, countSpan);
    btn.addEventListener('click', () => {
      state.selectedSection = section;
      renderCatalog();
    });
    dom['sections-nav'].appendChild(btn);
  }

  // Empty state vs grid
  const filtered = getFilteredChannels(state.selectedSection, state.searchQuery);
  dom['channels-grid'].textContent = '';

  if (state.channels.length === 0) {
    dom['empty-state'].classList.remove('hidden');
    if (state.playlistError) {
      dom['empty-title'].textContent = 'No se pudo cargar la lista';
      dom['empty-body'].textContent = state.playlistError;
      dom['empty-retry-btn'].classList.remove('hidden');
    } else {
      dom['empty-title'].textContent = 'Configura tu fuente privada';
      dom['empty-body'].textContent =
        'Ingresa el enlace de tu lista M3U/M3U8 (por ejemplo desde tu GitHub privado) o sube un archivo .m3u. Todo se guarda solo en este navegador.';
      dom['empty-retry-btn'].classList.add('hidden');
    }
    return;
  }

  dom['empty-state'].classList.add('hidden');

  if (filtered.length === 0) {
    const msg = document.createElement('p');
    msg.className = 'modal-body';
    msg.textContent = 'No hay canales que coincidan con tu búsqueda.';
    dom['channels-grid'].appendChild(msg);
    return;
  }

  for (const channel of filtered) {
    const card = document.createElement('div');
    card.className = 'channel-card';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `Reproducir ${channel.name}`);

    const signal = state.signalStatuses[channel.id];
    if (signal === 'online' || signal === 'offline') {
      const dot = document.createElement('span');
      dot.className = `signal-dot ${signal}`;
      dot.title = signal === 'online' ? 'Señal activa' : 'Señal caída';
      card.appendChild(dot);
    }

    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    const isFav = state.favorites.has(channel.id);
    favBtn.className = `fav-btn${isFav ? ' active' : ''}`;
    favBtn.textContent = isFav ? '★' : '☆';
    favBtn.title = isFav ? 'Quitar de favoritos' : 'Agregar a favoritos';
    favBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFavorite(channel);
    });
    card.appendChild(favBtn);

    card.appendChild(createLogoElement(channel, 'logo-box'));

    const name = document.createElement('div');
    name.className = 'channel-name';
    name.textContent = channel.name;
    card.appendChild(name);

    const sub = document.createElement('div');
    sub.className = 'channel-sub';
    sub.textContent = channel.section;
    card.appendChild(sub);

    card.addEventListener('click', () => openPlayerSingle(channel));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPlayerSingle(channel);
      }
    });

    dom['channels-grid'].appendChild(card);
  }
}

function toggleFavorite(channel) {
  if (state.favorites.has(channel.id)) {
    state.favorites.delete(channel.id);
    showBanner(`${channel.name} quitado de Favoritos`);
  } else {
    state.favorites.add(channel.id);
    showBanner(`${channel.name} agregado a Favoritos`);
  }
  saveJson(STORAGE_KEYS.favorites, Array.from(state.favorites));
  state.sections = buildSections(state.channels, state.favorites);
  if (!state.sections.includes(state.selectedSection)) {
    state.selectedSection = SECTION_ALL;
  }
  renderCatalog();
}

async function toggleSignalCheck() {
  if (state.isCheckingSignals) {
    state.signalAbortController?.abort();
    state.isCheckingSignals = false;
    renderCatalog();
    return;
  }
  if (state.channels.length === 0) return;

  state.isCheckingSignals = true;
  state.signalAbortController = new AbortController();
  const signal = state.signalAbortController.signal;
  renderCatalog();

  const list = [...state.channels];
  let idx = 0;
  const worker = async () => {
    while (idx < list.length && !signal.aborted) {
      const ch = list[idx++];
      const status = await checkChannelSignal(ch.streamUrl, state.config.corsProxy, signal);
      if (signal.aborted) break;
      if (status === 'online' || status === 'offline') {
        state.signalStatuses[ch.id] = status;
        renderCatalog();
      }
    }
  };

  await Promise.all([worker(), worker(), worker(), worker()]);
  state.isCheckingSignals = false;
  renderCatalog();
}

async function refreshPlaylist({ silent = false } = {}) {
  const { playlistUrl, githubToken, configUrl, corsProxy } = state.config;
  player.setCorsProxy(corsProxy);

  if (playlistUrl) {
    const remote = await fetchRemoteStatus({ playlistUrl, configUrl, token: githubToken, corsProxy });
    if (!remote.isActive) {
      state.remoteBlockedMessage =
        remote.message || 'El servicio se encuentra temporalmente desactivado. Inténtalo más tarde.';
      renderBlocked();
      return;
    }
    if (remote.minVersion > APP_VERSION_CODE) {
      state.remoteBlockedMessage =
        remote.message || 'Esta versión quedó obsoleta. Actualiza la aplicación para continuar.';
      renderBlocked();
      return;
    }
    state.remoteBlockedMessage = '';
    renderBlocked();
  }

  if (!playlistUrl) {
    state.playlistError = '';
    renderCatalog();
    return;
  }

  state.isRefreshing = true;
  renderCatalog();
  try {
    const res = await fetchPlaylistFromSource({ url: playlistUrl, token: githubToken, corsProxy });
    localStorage.setItem(STORAGE_KEYS.playlistRaw, res.raw);
    state.playlistError = '';
    updateChannels(res.channels, res.updatedAt);
    if (!silent) showBanner(`Lista actualizada: ${res.channels.length} canales`);
  } catch (err) {
    state.playlistError = err.message || 'No se pudo actualizar la lista.';
    if (!silent && state.channels.length > 0) showBanner(state.playlistError);
    renderCatalog();
  } finally {
    state.isRefreshing = false;
    renderCatalog();
  }
}

function renderBlocked() {
  if (state.remoteBlockedMessage) {
    player.stopAll();
    dom['blocked-message'].textContent = state.remoteBlockedMessage;
    dom['blocked-screen'].classList.remove('hidden');
  } else {
    dom['blocked-screen'].classList.add('hidden');
  }
}

/* Player */
function openPlayerSingle(channel) {
  state.layout = 'single';
  state.slotChannels = [channel, state.slotChannels[1], state.slotChannels[2], state.slotChannels[3]];
  state.focusedSlotIndex = 0;
  state.activeAudioSlot = 0;
  state.isPlayerOpen = true;
  state.pickingSlotIndex = null;
  state.hudVisible = false;
  dom['catalog-view'].classList.add('hidden');
  dom['player-view'].classList.remove('hidden');
  syncPlayerLayoutAndChannels();
  triggerOsd();
}

function openMultiView() {
  if (state.channels.length === 0) {
    openSettings();
    return;
  }
  state.layout = state.channels.length >= 4 ? 'quad' : 'dual';
  state.slotChannels = [0, 1, 2, 3].map((i) => state.channels[i] || null);
  state.focusedSlotIndex = 0;
  state.activeAudioSlot = 0;
  state.isPlayerOpen = true;
  state.pickingSlotIndex = null;
  state.hudVisible = true;
  dom['catalog-view'].classList.add('hidden');
  dom['player-view'].classList.remove('hidden');
  syncPlayerLayoutAndChannels();
  scheduleHudAutoHide();
}

function closePlayer() {
  player.stopAll();
  state.isPlayerOpen = false;
  state.pickingSlotIndex = null;
  state.hudVisible = false;
  clearTimeout(state.hudTimer);
  dom['player-view'].classList.add('hidden');
  dom['drawer-backdrop'].classList.add('hidden');
  dom['player-hud'].classList.add('hidden');
  dom['catalog-view'].classList.remove('hidden');
}

function switchLayout(layout) {
  state.layout = layout;
  const count = LAYOUT_SLOT_COUNTS[layout] || 1;
  for (let i = 0; i < count; i++) {
    if (!state.slotChannels[i] && state.channels[i]) {
      state.slotChannels[i] = state.channels[i];
    }
  }
  if (state.focusedSlotIndex >= count) state.focusedSlotIndex = 0;
  if (state.activeAudioSlot >= count) state.activeAudioSlot = 0;
  syncPlayerLayoutAndChannels();
  pingHud();
}

function syncPlayerLayoutAndChannels() {
  const count = LAYOUT_SLOT_COUNTS[state.layout] || 1;
  player.setLayoutSlotCount(count);
  player.setAudioFocus(state.activeAudioSlot, state.isMutedAll);

  dom['player-grid'].className = `player-grid layout-${state.layout}`;
  dom['player-grid'].textContent = '';

  const zoom = ZOOM_STEPS[state.zoomIndex];
  const aspect = ASPECT_STEPS[state.aspectIndex];

  for (let slot = 0; slot < count; slot++) {
    const channel = state.slotChannels[slot];
    const tile = document.createElement('div');
    tile.className = `slot-tile${slot === state.focusedSlotIndex && count > 1 ? ' selected' : ''}`;
    tile.dataset.slot = String(slot);

    const video = document.createElement('video');
    video.className = `slot-video ${aspect.className}`.trim();
    video.style.transform = zoom.scale > 1 ? `scale(${zoom.scale})` : '';
    tile.appendChild(video);

    const overlay = document.createElement('div');
    overlay.className = 'slot-center-overlay hidden';
    overlay.dataset.role = 'overlay';
    tile.appendChild(overlay);

    const footer = document.createElement('div');
    footer.className = `slot-footer${count === 1 && !state.hudVisible ? ' hidden' : ''}`;
    footer.dataset.role = 'footer';

    if (channel) {
      const left = document.createElement('div');
      left.className = 'slot-footer-left';
      left.appendChild(createLogoElement(channel, 'slot-logo'));

      const meta = document.createElement('div');
      const title = document.createElement('div');
      title.className = 'slot-title';
      title.textContent = channel.name;
      const sub = document.createElement('div');
      sub.className = 'slot-sub';
      sub.dataset.role = 'sub';
      const live = document.createElement('span');
      live.className = 'live-tag';
      live.textContent = 'EN VIVO';
      sub.appendChild(live);
      meta.append(title, sub);
      left.appendChild(meta);
      footer.appendChild(left);

      const actions = document.createElement('div');
      actions.className = 'slot-actions';

      const reloadBtn = document.createElement('button');
      reloadBtn.type = 'button';
      reloadBtn.className = 'slot-mini-btn';
      reloadBtn.title = 'Recargar señal';
      reloadBtn.textContent = '↻';
      reloadBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        player.retrySlot(slot);
        pingHud();
      });
      actions.appendChild(reloadBtn);

      const swapBtn = document.createElement('button');
      swapBtn.type = 'button';
      swapBtn.className = 'slot-mini-btn';
      swapBtn.title = 'Cambiar canal';
      swapBtn.textContent = '⇄';
      swapBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.focusedSlotIndex = slot;
        openAllMenusAndDrawer(slot);
      });
      actions.appendChild(swapBtn);

      if (count > 1) {
        if (state.layout === 'pip' && slot === 1) {
          const flipBtn = document.createElement('button');
          flipBtn.type = 'button';
          flipBtn.className = 'slot-mini-btn';
          flipBtn.title = 'Intercambiar pantallas';
          flipBtn.textContent = '⇅';
          flipBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const tmp = state.slotChannels[0];
            state.slotChannels[0] = state.slotChannels[1];
            state.slotChannels[1] = tmp;
            syncPlayerLayoutAndChannels();
            pingHud();
          });
          actions.appendChild(flipBtn);
        }

        const expBtn = document.createElement('button');
        expBtn.type = 'button';
        expBtn.className = 'slot-mini-btn';
        expBtn.title = 'Pantalla completa';
        expBtn.textContent = '⛶';
        expBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          state.slotChannels[0] = channel;
          switchLayout('single');
        });
        actions.appendChild(expBtn);
      }

      footer.appendChild(actions);
    }

    tile.appendChild(footer);

    tile.addEventListener('click', () => {
      state.focusedSlotIndex = slot;
      state.activeAudioSlot = slot;
      player.setAudioFocus(slot, state.isMutedAll);
      updateSlotSelectionVisuals();
      if (state.pickingSlotIndex !== null || state.hudVisible) {
        closeOverlays();
      } else {
        openAllMenusAndDrawer(slot);
      }
    });

    dom['player-grid'].appendChild(tile);
    player.attachVideoElement(slot, video);
    if (channel) {
      player.playChannel(slot, channel);
    }
  }

  renderPlayerHud();
  renderPlayerStatusOnly();
}

function updateSlotSelectionVisuals() {
  const count = LAYOUT_SLOT_COUNTS[state.layout] || 1;
  dom['player-grid'].querySelectorAll('.slot-tile').forEach((tile) => {
    const idx = Number(tile.dataset.slot);
    tile.classList.toggle('selected', count > 1 && idx === state.focusedSlotIndex);
    const footer = tile.querySelector('[data-role="footer"]');
    if (footer) {
      footer.classList.toggle('hidden', count === 1 && !state.hudVisible);
    }
  });
}

function renderPlayerStatusOnly() {
  if (!state.isPlayerOpen) return;
  const count = LAYOUT_SLOT_COUNTS[state.layout] || 1;

  for (let slot = 0; slot < count; slot++) {
    const tile = dom['player-grid'].querySelector(`.slot-tile[data-slot="${slot}"]`);
    if (!tile) continue;
    const s = state.slotStates[slot];
    const overlay = tile.querySelector('[data-role="overlay"]');
    const sub = tile.querySelector('[data-role="sub"]');
    const ch = state.slotChannels[slot];

    if (overlay && s) {
      overlay.textContent = '';
      if (s.hasError) {
        overlay.className = 'slot-center-overlay error';
        const txt = document.createElement('div');
        txt.className = 'slot-error-text';
        txt.textContent = s.errorDetail || 'No se pudo reproducir este canal (posible CORS o señal caída)';
        const row = document.createElement('div');
        row.className = 'slot-error-actions';
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'btn btn-primary';
        retryBtn.textContent = 'Reintentar';
        retryBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          player.retrySlot(slot);
        });
        const pickBtn = document.createElement('button');
        pickBtn.type = 'button';
        pickBtn.className = 'btn btn-secondary';
        pickBtn.textContent = 'Cambiar canal';
        pickBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openAllMenusAndDrawer(slot);
        });
        row.append(retryBtn, pickBtn);
        overlay.append(txt, row);
      } else if (s.isBuffering) {
        overlay.className = 'slot-center-overlay';
        const spin = document.createElement('div');
        spin.className = 'spinner';
        overlay.appendChild(spin);
        if (s.isReloading) {
          const pill = document.createElement('div');
          pill.className = 'reloading-pill';
          pill.textContent =
            s.reloadAttempt > 0
              ? `Recargando señal (${s.reloadAttempt}/${MAX_AUTO_RELOADS})…`
              : 'Recargando señal…';
          overlay.appendChild(pill);
        }
      } else {
        overlay.className = 'slot-center-overlay hidden';
      }
    }

    if (sub && ch && s) {
      const tech = formatTechInfo(s);
      sub.textContent = '';
      const live = document.createElement('span');
      live.className = 'live-tag';
      live.textContent = 'EN VIVO';
      sub.appendChild(live);
      if (tech) {
        const techSpan = document.createElement('span');
        techSpan.textContent = ` • ${tech}`;
        sub.appendChild(techSpan);
      }
    }
  }

  // Top HUD tech pill
  const activeCh = state.slotChannels[state.focusedSlotIndex];
  const activeTech = formatTechInfo(state.slotStates[state.focusedSlotIndex]);
  if (activeCh) {
    dom['hud-tech-pill'].textContent = activeTech ? `${activeCh.name}  •  ${activeTech}` : activeCh.name;
    dom['hud-tech-pill'].classList.remove('hidden');
  } else {
    dom['hud-tech-pill'].classList.add('hidden');
  }
}

function renderPlayerHud() {
  dom['player-hud'].classList.toggle('hidden', !state.hudVisible);
  dom['hud-zoom-btn'].textContent = ZOOM_STEPS[state.zoomIndex].label;
  dom['hud-aspect-btn'].textContent = ASPECT_STEPS[state.aspectIndex].label;
  dom['hud-channels-label'].textContent =
    state.layout === 'single' ? 'Canales' : `P${state.focusedSlotIndex + 1}`;
  dom['hud-mute-btn'].classList.toggle('muted', state.isMutedAll);
  dom['hud-native-pip-btn'].classList.toggle('hidden', !document.pictureInPictureEnabled);

  [dom['hud-layout-single'], dom['hud-layout-pip'], dom['hud-layout-dual'], dom['hud-layout-quad']].forEach(
    (btn) => btn.classList.toggle('active', btn.dataset.layout === state.layout)
  );
  updateSlotSelectionVisuals();
}

function pingHud() {
  state.hudVisible = true;
  renderPlayerHud();
  renderPlayerStatusOnly();
  scheduleHudAutoHide();
}

function scheduleHudAutoHide() {
  clearTimeout(state.hudTimer);
  if (state.hudVisible && state.pickingSlotIndex === null) {
    state.hudTimer = setTimeout(() => {
      state.hudVisible = false;
      renderPlayerHud();
    }, 9000);
  }
}

function openAllMenusAndDrawer(slotIndex = state.focusedSlotIndex) {
  state.pickingSlotIndex = slotIndex;
  state.hudVisible = true;
  clearTimeout(state.hudTimer);
  renderPlayerHud();
  renderPlayerStatusOnly();
  dom['drawer-backdrop'].classList.remove('hidden');
  renderDrawer();
}

function closeOverlays() {
  state.pickingSlotIndex = null;
  state.hudVisible = false;
  clearTimeout(state.hudTimer);
  dom['drawer-backdrop'].classList.add('hidden');
  renderPlayerHud();
}

function renderDrawer() {
  const slot = state.pickingSlotIndex ?? state.focusedSlotIndex;
  const currentId = state.slotChannels[slot]?.id;
  dom['drawer-title'].textContent = `Elegir canal para Pantalla ${slot + 1}`;

  dom['drawer-sections'].textContent = '';
  for (const sec of state.sections) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `drawer-pill${sec === state.drawerSection ? ' active' : ''}`;
    pill.textContent = sec;
    pill.addEventListener('click', () => {
      state.drawerSection = sec;
      renderDrawer();
    });
    dom['drawer-sections'].appendChild(pill);
  }

  dom['drawer-list'].textContent = '';
  const items = getFilteredChannels(state.drawerSection, state.drawerQuery);
  let activeEl = null;

  for (const ch of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isPlaying = ch.id === currentId;
    btn.className = `drawer-item${isPlaying ? ' active' : ''}`;
    btn.appendChild(createLogoElement(ch, 'drawer-item-logo'));

    const info = document.createElement('div');
    info.className = 'drawer-item-info';
    const name = document.createElement('div');
    name.className = 'drawer-item-name';
    name.textContent = ch.name;
    const sec = document.createElement('div');
    sec.className = 'drawer-item-sec';
    sec.textContent = ch.section;
    info.append(name, sec);
    btn.appendChild(info);

    const status = state.signalStatuses[ch.id];
    if (status === 'online' || status === 'offline') {
      const dot = document.createElement('span');
      dot.className = `drawer-dot ${status}`;
      btn.appendChild(dot);
    }

    btn.addEventListener('click', () => {
      state.slotChannels[slot] = ch;
      player.playChannel(slot, ch);
      closeOverlays();
      syncPlayerLayoutAndChannels();
      triggerOsd();
    });

    if (isPlaying) activeEl = btn;
    dom['drawer-list'].appendChild(btn);
  }

  if (activeEl) {
    requestAnimationFrame(() => {
      activeEl.scrollIntoView({ block: 'center' });
      activeEl.focus();
    });
  }
}

function stepChannelInSlot(slotIndex, delta) {
  if (state.channels.length === 0) return;
  const current = state.slotChannels[slotIndex];
  const curIdx = current ? state.channels.findIndex((c) => c.id === current.id) : -1;
  const nextIdx = (curIdx + delta + state.channels.length) % state.channels.length;
  const next = state.channels[nextIdx];
  state.slotChannels[slotIndex] = next;
  player.playChannel(slotIndex, next);
  syncPlayerLayoutAndChannels();
  triggerOsd();
}

function triggerOsd() {
  const ch = state.slotChannels[state.focusedSlotIndex];
  if (!ch || state.hudVisible || state.pickingSlotIndex !== null) return;
  const tech = formatTechInfo(state.slotStates[state.focusedSlotIndex]);
  dom['channel-osd'].textContent = '';
  dom['channel-osd'].appendChild(createLogoElement(ch, 'drawer-item-logo'));
  const info = document.createElement('div');
  const title = document.createElement('div');
  title.className = 'slot-title';
  title.textContent = ch.name;
  const sub = document.createElement('div');
  sub.className = 'slot-sub';
  sub.textContent = [
    state.layout !== 'single' ? `Pantalla ${state.focusedSlotIndex + 1}` : null,
    ch.section,
    tech || null,
  ]
    .filter(Boolean)
    .join(' • ');
  info.append(title, sub);
  dom['channel-osd'].appendChild(info);
  dom['channel-osd'].classList.remove('hidden');
  clearTimeout(state.osdTimer);
  state.osdTimer = setTimeout(() => {
    dom['channel-osd'].classList.add('hidden');
  }, 3200);
}

/* Modals */
function openSettings() {
  dom['input-playlist-url'].value = state.config.playlistUrl || '';
  dom['input-github-token'].value = state.config.githubToken || '';
  dom['input-config-url'].value = state.config.configUrl || '';
  dom['input-cors-proxy'].value = state.config.corsProxy || '';
  dom['settings-modal'].classList.remove('hidden');
}

function bindEvents() {
  dom['search-toggle-btn'].addEventListener('click', () => {
    const expanded = dom['search-wrap'].classList.toggle('expanded');
    if (expanded) dom['search-input'].focus();
    else {
      dom['search-input'].value = '';
      state.searchQuery = '';
      renderCatalog();
    }
  });

  dom['search-input'].addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderCatalog();
  });

  dom['check-signals-btn'].addEventListener('click', toggleSignalCheck);

  dom['icon-size-btn'].addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = dom['icon-size-menu'];
    const willOpen = menu.classList.contains('hidden');
    if (willOpen) {
      const rect = dom['icon-size-btn'].getBoundingClientRect();
      menu.style.top = `${rect.bottom + 6}px`;
      menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 140))}px`;
      menu.querySelectorAll('.dropdown-item').forEach((item) => {
        item.classList.toggle('selected', item.dataset.size === state.iconSize);
      });
    }
    menu.classList.toggle('hidden', !willOpen);
    dom['icon-size-btn'].setAttribute('aria-expanded', String(willOpen));
  });

  dom['icon-size-menu'].addEventListener('click', (e) => {
    const item = e.target.closest('.dropdown-item');
    if (!item) return;
    state.iconSize = item.dataset.size;
    localStorage.setItem(STORAGE_KEYS.iconSize, state.iconSize);
    dom['icon-size-menu'].classList.add('hidden');
    renderCatalog();
  });

  document.addEventListener('click', (e) => {
    if (!dom['icon-size-menu'].classList.contains('hidden') && !e.target.closest('.dropdown-wrap')) {
      dom['icon-size-menu'].classList.add('hidden');
    }
  });

  dom['open-multiview-btn'].addEventListener('click', openMultiView);
  dom['refresh-btn'].addEventListener('click', () => refreshPlaylist());
  dom['settings-btn'].addEventListener('click', openSettings);
  dom['empty-config-btn'].addEventListener('click', openSettings);
  dom['empty-retry-btn'].addEventListener('click', () => refreshPlaylist());
  dom['blocked-retry-btn'].addEventListener('click', () => refreshPlaylist());

  dom['disclaimer-btn'].addEventListener('click', () => dom['disclaimer-modal'].classList.remove('hidden'));
  dom['disclaimer-accept-btn'].addEventListener('click', () => {
    localStorage.setItem(STORAGE_KEYS.disclaimerAccepted, 'true');
    dom['disclaimer-modal'].classList.add('hidden');
  });

  dom['status-banner-close'].addEventListener('click', () => dom['status-banner'].classList.add('hidden'));

  // Install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    dom['install-pwa-btn'].classList.remove('hidden');
  });

  dom['install-pwa-btn'].addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    dom['install-pwa-btn'].classList.add('hidden');
  });

  // Settings modal
  dom['settings-close-btn'].addEventListener('click', () => dom['settings-modal'].classList.add('hidden'));
  dom['settings-form'].addEventListener('submit', async (e) => {
    e.preventDefault();
    state.config = {
      playlistUrl: dom['input-playlist-url'].value.trim(),
      githubToken: dom['input-github-token'].value.trim(),
      configUrl: dom['input-config-url'].value.trim(),
      corsProxy: dom['input-cors-proxy'].value.trim(),
    };
    saveJson(STORAGE_KEYS.config, state.config);
    player.setCorsProxy(state.config.corsProxy);
    dom['settings-modal'].classList.add('hidden');
    await refreshPlaylist();
  });

  dom['input-m3u-file'].addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseM3u(text);
    if (parsed.length === 0) {
      showBanner('El archivo no contiene canales M3U/M3U8 válidos');
      return;
    }
    localStorage.setItem(STORAGE_KEYS.playlistRaw, text);
    state.playlistError = '';
    updateChannels(parsed, Date.now());
    dom['settings-modal'].classList.add('hidden');
    showBanner(`Lista local cargada: ${parsed.length} canales`);
    e.target.value = '';
  });

  dom['clear-data-btn'].addEventListener('click', () => {
    Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
    state.config = { playlistUrl: '', githubToken: '', configUrl: '', corsProxy: '' };
    state.favorites = new Set();
    state.signalStatuses = Object.create(null);
    state.playlistError = '';
    updateChannels([]);
    dom['settings-modal'].classList.add('hidden');
    showBanner('Datos locales borrados');
  });

  // Player HUD
  dom['hud-back-btn'].addEventListener('click', closePlayer);
  dom['hud-channels-btn'].addEventListener('click', () => {
    if (state.pickingSlotIndex !== null) {
      state.pickingSlotIndex = null;
      dom['drawer-backdrop'].classList.add('hidden');
      scheduleHudAutoHide();
    } else {
      openAllMenusAndDrawer(state.focusedSlotIndex);
    }
  });
  dom['drawer-close-btn'].addEventListener('click', closeOverlays);
  dom['drawer-backdrop'].addEventListener('click', (e) => {
    if (e.target === dom['drawer-backdrop']) closeOverlays();
  });
  dom['drawer-search-toggle'].addEventListener('click', () => {
    const hidden = dom['drawer-search-input'].classList.toggle('hidden');
    if (!hidden) dom['drawer-search-input'].focus();
    else {
      dom['drawer-search-input'].value = '';
      state.drawerQuery = '';
      renderDrawer();
    }
  });
  dom['drawer-search-input'].addEventListener('input', (e) => {
    state.drawerQuery = e.target.value;
    renderDrawer();
  });

  dom['hud-zoom-btn'].addEventListener('click', () => {
    state.zoomIndex = (state.zoomIndex + 1) % ZOOM_STEPS.length;
    applyVideoTransforms();
    renderPlayerHud();
    pingHud();
  });
  dom['hud-aspect-btn'].addEventListener('click', () => {
    state.aspectIndex = (state.aspectIndex + 1) % ASPECT_STEPS.length;
    applyVideoTransforms();
    renderPlayerHud();
    pingHud();
  });
  [dom['hud-layout-single'], dom['hud-layout-pip'], dom['hud-layout-dual'], dom['hud-layout-quad']].forEach(
    (btn) => btn.addEventListener('click', () => switchLayout(btn.dataset.layout))
  );
  dom['hud-native-pip-btn'].addEventListener('click', () => {
    player.toggleNativePip(state.activeAudioSlot);
    closeOverlays();
  });
  dom['hud-mute-btn'].addEventListener('click', () => {
    state.isMutedAll = !state.isMutedAll;
    player.setAudioFocus(state.activeAudioSlot, state.isMutedAll);
    renderPlayerHud();
    pingHud();
  });
  dom['hud-reload-btn'].addEventListener('click', () => {
    player.retrySlot(state.focusedSlotIndex);
    pingHud();
  });
  dom['hud-refresh-btn'].addEventListener('click', () => {
    refreshPlaylist();
    pingHud();
  });
  dom['hud-hide-btn'].addEventListener('click', closeOverlays);

  // TV remote / keyboard controller
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (!state.isPlayerOpen) return;

    const overlaysOpen = state.hudVisible || state.pickingSlotIndex !== null;

    if (e.key === 'Escape' || e.key === 'Backspace') {
      e.preventDefault();
      if (overlaysOpen) closeOverlays();
      else closePlayer();
      return;
    }

    if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      player.retrySlot(state.focusedSlotIndex);
      pingHud();
      return;
    }

    if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      state.isMutedAll = !state.isMutedAll;
      player.setAudioFocus(state.activeAudioSlot, state.isMutedAll);
      renderPlayerHud();
      return;
    }

    if (e.key === 'PageUp') {
      e.preventDefault();
      stepChannelInSlot(state.focusedSlotIndex, 1);
      return;
    }
    if (e.key === 'PageDown') {
      e.preventDefault();
      stepChannelInSlot(state.focusedSlotIndex, -1);
      return;
    }

    if (!overlaysOpen) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openAllMenusAndDrawer(state.focusedSlotIndex);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (state.layout === 'single') stepChannelInSlot(0, 1);
        else {
          state.focusedSlotIndex = state.focusedSlotIndex >= 2 ? state.focusedSlotIndex - 2 : 0;
          state.activeAudioSlot = state.focusedSlotIndex;
          player.setAudioFocus(state.activeAudioSlot, state.isMutedAll);
          updateSlotSelectionVisuals();
          triggerOsd();
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (state.layout === 'single') stepChannelInSlot(0, -1);
        else {
          const maxIdx = (LAYOUT_SLOT_COUNTS[state.layout] || 1) - 1;
          state.focusedSlotIndex = Math.min(maxIdx, state.focusedSlotIndex + 2);
          state.activeAudioSlot = state.focusedSlotIndex;
          player.setAudioFocus(state.activeAudioSlot, state.isMutedAll);
          updateSlotSelectionVisuals();
          triggerOsd();
        }
      } else if (e.key === 'ArrowLeft' && state.layout !== 'single') {
        e.preventDefault();
        state.focusedSlotIndex = Math.max(0, state.focusedSlotIndex - 1);
        state.activeAudioSlot = state.focusedSlotIndex;
        player.setAudioFocus(state.activeAudioSlot, state.isMutedAll);
        updateSlotSelectionVisuals();
        triggerOsd();
      } else if (e.key === 'ArrowRight' && state.layout !== 'single') {
        e.preventDefault();
        const maxIdx = (LAYOUT_SLOT_COUNTS[state.layout] || 1) - 1;
        state.focusedSlotIndex = Math.min(maxIdx, state.focusedSlotIndex + 1);
        state.activeAudioSlot = state.focusedSlotIndex;
        player.setAudioFocus(state.activeAudioSlot, state.isMutedAll);
        updateSlotSelectionVisuals();
        triggerOsd();
      }
    }
  });
}

function applyVideoTransforms() {
  const zoom = ZOOM_STEPS[state.zoomIndex];
  const aspect = ASPECT_STEPS[state.aspectIndex];
  dom['player-grid'].querySelectorAll('.slot-video').forEach((video) => {
    video.className = `slot-video ${aspect.className}`.trim();
    video.style.transform = zoom.scale > 1 ? `scale(${zoom.scale})` : '';
  });
}

async function boot() {
  initDomRefs();
  bindEvents();
  player.setCorsProxy(state.config.corsProxy);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Instant cached load
  const cachedRaw = localStorage.getItem(STORAGE_KEYS.playlistRaw);
  if (cachedRaw) {
    const parsed = parseM3u(cachedRaw);
    if (parsed.length > 0) updateChannels(parsed, state.updatedAt);
  } else {
    renderCatalog();
  }

  // Fast intro transition
  setTimeout(() => {
    dom['intro-status'].textContent = 'LOADED';
    setTimeout(() => {
      dom['intro-splash'].classList.add('fade-out');
      if (!localStorage.getItem(STORAGE_KEYS.disclaimerAccepted)) {
        dom['disclaimer-modal'].classList.remove('hidden');
      }
    }, 240);
  }, 420);

  if (state.config.playlistUrl) {
    await refreshPlaylist({ silent: state.channels.length > 0 });
  }
}

boot();
