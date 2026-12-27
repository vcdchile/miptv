/**
 * 4-slot live IPTV multi-player engine for Miptv PWA.
 * Supports HLS (hls.js + native fallback), MPEG-TS/FLV (mpegts.js),
 * direct video, frozen/stalled stream watchdog, and automatic backoff reload.
 */

import { applyCorsProxy, isSafeHttpUrl } from './m3u.js';

export const MAX_SLOTS = 4;
export const MAX_AUTO_RELOADS = 5;
const WATCHDOG_INTERVAL_MS = 2000;
const STALL_BUFFER_RELOAD_MS = 11000;
const FREEZE_FRAME_RELOAD_MS = 9000;
const HEALTHY_RESET_MS = 6000;
const RELOAD_BACKOFF_MS = [2000, 3000, 4500, 6000, 8000];

export function defaultSlotState() {
  return {
    isBuffering: false,
    isPlaying: false,
    hasError: false,
    errorDetail: '',
    isReloading: false,
    reloadAttempt: 0,
    videoWidth: 0,
    videoHeight: 0,
    videoCodec: '',
    audioLabel: '',
  };
}

export class MultiPlayerEngine {
  constructor(onStateChange) {
    this.onStateChange = onStateChange;
    this.corsProxy = '';
    this.activeSlotCount = 1;
    this.activeAudioSlot = 0;
    this.isMutedAll = false;
    this.watchdogId = null;

    this.slots = Array.from({ length: MAX_SLOTS }, () => ({
      videoEl: null,
      channel: null,
      hls: null,
      mpegts: null,
      generation: 0,
      reloadTimer: null,
      autoReloadAttempts: 0,
      lastTime: -1,
      lastProgressAt: 0,
      bufferingStartedAt: 0,
      healthySinceAt: 0,
      state: defaultSlotState(),
      cleanupListeners: null,
    }));
  }

  setCorsProxy(proxy) {
    this.corsProxy = String(proxy || '').trim();
  }

  attachVideoElement(slotIndex, videoEl) {
    const slot = this.slots[slotIndex];
    if (!slot || slot.videoEl === videoEl) return;
    this.detachVideoListeners(slotIndex);
    slot.videoEl = videoEl;
    if (videoEl) {
      videoEl.playsInline = true;
      videoEl.autoplay = true;
      videoEl.setAttribute('playsinline', '');
      videoEl.setAttribute('webkit-playsinline', '');
      this.applyAudioFocus();
      if (slot.channel) {
        this.loadChannelIntoSlot(slotIndex, slot.channel, { resetAttempts: false });
      }
    }
  }

  setLayoutSlotCount(count) {
    this.activeSlotCount = Math.max(1, Math.min(MAX_SLOTS, count));
    for (let i = this.activeSlotCount; i < MAX_SLOTS; i++) {
      this.stopSlot(i);
    }
    this.applyAudioFocus();
    this.syncWatchdog();
  }

  setAudioFocus(slotIndex, isMutedAll) {
    this.activeAudioSlot = slotIndex;
    this.isMutedAll = Boolean(isMutedAll);
    this.applyAudioFocus();
  }

  applyAudioFocus() {
    for (let i = 0; i < MAX_SLOTS; i++) {
      const video = this.slots[i].videoEl;
      if (!video) continue;
      const shouldHear = !this.isMutedAll && i === this.activeAudioSlot && i < this.activeSlotCount;
      video.muted = !shouldHear;
      video.volume = shouldHear ? 1 : 0;
    }
  }

  playChannel(slotIndex, channel) {
    if (slotIndex < 0 || slotIndex >= MAX_SLOTS) return;
    if (!channel) {
      this.stopSlot(slotIndex);
      return;
    }
    const slot = this.slots[slotIndex];
    const sameUrl = slot.channel && slot.channel.streamUrl === channel.streamUrl && (slot.hls || slot.mpegts || slot.videoEl?.src);
    if (sameUrl && !slot.state.hasError) {
      slot.channel = channel;
      this.applyAudioFocus();
      this.syncWatchdog();
      return;
    }
    this.loadChannelIntoSlot(slotIndex, channel, { resetAttempts: true });
  }

  retrySlot(slotIndex) {
    const slot = this.slots[slotIndex];
    if (!slot || !slot.channel) return;
    this.cancelPendingReload(slotIndex);
    slot.autoReloadAttempts = 0;
    this.loadChannelIntoSlot(slotIndex, slot.channel, { resetAttempts: true, isManualReload: true });
  }

  stopSlot(slotIndex) {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    this.cancelPendingReload(slotIndex);
    slot.generation++;
    this.destroyEngineInstances(slotIndex);
    this.detachVideoListeners(slotIndex);
    slot.channel = null;
    slot.autoReloadAttempts = 0;
    slot.lastTime = -1;
    slot.lastProgressAt = 0;
    slot.bufferingStartedAt = 0;
    slot.healthySinceAt = 0;
    if (slot.videoEl) {
      try {
        slot.videoEl.pause();
        slot.videoEl.removeAttribute('src');
        slot.videoEl.load();
      } catch {
        // Ignore media reset errors
      }
    }
    this.updateSlotState(slotIndex, () => defaultSlotState());
    this.syncWatchdog();
  }

  stopAll() {
    for (let i = 0; i < MAX_SLOTS; i++) {
      this.stopSlot(i);
    }
    this.stopWatchdog();
  }

  getSlotStates() {
    return this.slots.map((s) => ({ ...s.state }));
  }

  async toggleNativePip(slotIndex) {
    const video = this.slots[slotIndex]?.videoEl;
    if (!video || !document.pictureInPictureEnabled) return false;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
      return true;
    } catch {
      return false;
    }
  }

  destroyEngineInstances(slotIndex) {
    const slot = this.slots[slotIndex];
    if (slot.hls) {
      try {
        slot.hls.destroy();
      } catch {
        // Ignore
      }
      slot.hls = null;
    }
    if (slot.mpegts) {
      try {
        slot.mpegts.pause();
        slot.mpegts.unload();
        slot.mpegts.detachMediaElement();
        slot.mpegts.destroy();
      } catch {
        // Ignore
      }
      slot.mpegts = null;
    }
  }

  detachVideoListeners(slotIndex) {
    const slot = this.slots[slotIndex];
    if (slot.cleanupListeners) {
      slot.cleanupListeners();
      slot.cleanupListeners = null;
    }
  }

  cancelPendingReload(slotIndex) {
    const slot = this.slots[slotIndex];
    if (slot.reloadTimer) {
      clearTimeout(slot.reloadTimer);
      slot.reloadTimer = null;
    }
  }

  scheduleAutoReload(slotIndex, reason) {
    const slot = this.slots[slotIndex];
    if (!slot || !slot.channel || slotIndex >= this.activeSlotCount) return;
    if (slot.reloadTimer) return;

    const nextAttempt = slot.autoReloadAttempts + 1;
    if (nextAttempt > MAX_AUTO_RELOADS) {
      this.updateSlotState(slotIndex, (prev) => ({
        ...prev,
        isBuffering: false,
        isPlaying: false,
        isReloading: false,
        hasError: true,
        errorDetail: reason || 'La señal no responde',
      }));
      return;
    }

    slot.autoReloadAttempts = nextAttempt;
    const delayMs = RELOAD_BACKOFF_MS[Math.min(nextAttempt - 1, RELOAD_BACKOFF_MS.length - 1)];
    const expectedGen = slot.generation;

    this.updateSlotState(slotIndex, (prev) => ({
      ...prev,
      isBuffering: true,
      isPlaying: false,
      hasError: false,
      isReloading: true,
      reloadAttempt: nextAttempt,
      errorDetail: reason || '',
    }));

    slot.reloadTimer = setTimeout(() => {
      slot.reloadTimer = null;
      if (slot.generation !== expectedGen || !slot.channel || slotIndex >= this.activeSlotCount) {
        return;
      }
      this.loadChannelIntoSlot(slotIndex, slot.channel, { resetAttempts: false, isAutoRetry: true });
    }, delayMs);
  }

  loadChannelIntoSlot(slotIndex, channel, { resetAttempts = true, isAutoRetry = false, isManualReload = false } = {}) {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    this.cancelPendingReload(slotIndex);
    slot.generation++;
    const gen = slot.generation;
    this.destroyEngineInstances(slotIndex);
    this.detachVideoListeners(slotIndex);

    slot.channel = channel;
    if (resetAttempts) slot.autoReloadAttempts = 0;

    const now = performance.now();
    slot.lastTime = -1;
    slot.lastProgressAt = now;
    slot.bufferingStartedAt = now;
    slot.healthySinceAt = 0;

    const video = slot.videoEl;
    if (!video) {
      this.updateSlotState(slotIndex, () => ({
        ...defaultSlotState(),
        isBuffering: true,
        isReloading: isAutoRetry || isManualReload,
        reloadAttempt: isAutoRetry ? slot.autoReloadAttempts : 0,
      }));
      return;
    }

    if (!isSafeHttpUrl(channel.streamUrl)) {
      this.updateSlotState(slotIndex, () => ({
        ...defaultSlotState(),
        hasError: true,
        errorDetail: 'URL de canal no compatible en navegador',
      }));
      return;
    }

    const playbackUrl = applyCorsProxy(channel.streamUrl, this.corsProxy);
    const lowerUrl = channel.streamUrl.toLowerCase();
    const isHls = lowerUrl.includes('.m3u8') || lowerUrl.includes('format=m3u8');
    const isTsOrFlv = /\.(ts|flv)(\?|$)/.test(lowerUrl);

    this.updateSlotState(slotIndex, () => ({
      ...defaultSlotState(),
      isBuffering: true,
      isReloading: isAutoRetry || isManualReload,
      reloadAttempt: isAutoRetry ? slot.autoReloadAttempts : 0,
    }));

    const guard = () => slot.generation === gen && slot.videoEl === video;

    const onWaiting = () => {
      if (!guard()) return;
      if (slot.bufferingStartedAt === 0) slot.bufferingStartedAt = performance.now();
      this.updateSlotState(slotIndex, (prev) => ({
        ...prev,
        isBuffering: true,
        isPlaying: false,
      }));
    };

    const onPlaying = () => {
      if (!guard()) return;
      slot.bufferingStartedAt = 0;
      slot.lastProgressAt = performance.now();
      this.updateSlotState(slotIndex, (prev) => ({
        ...prev,
        isBuffering: false,
        isPlaying: true,
        hasError: false,
        isReloading: false,
        videoWidth: video.videoWidth || prev.videoWidth,
        videoHeight: video.videoHeight || prev.videoHeight,
      }));
    };

    const onLoadedMetadata = () => {
      if (!guard()) return;
      this.updateSlotState(slotIndex, (prev) => ({
        ...prev,
        videoWidth: video.videoWidth || prev.videoWidth,
        videoHeight: video.videoHeight || prev.videoHeight,
      }));
    };

    const onResize = () => {
      if (!guard()) return;
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        this.updateSlotState(slotIndex, (prev) => ({
          ...prev,
          videoWidth: video.videoWidth,
          videoHeight: video.videoHeight,
        }));
      }
    };

    const onEnded = () => {
      if (!guard()) return;
      this.scheduleAutoReload(slotIndex, 'Señal finalizada');
    };

    const onError = () => {
      if (!guard()) return;
      this.scheduleAutoReload(slotIndex, 'Error al reproducir');
    };

    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('resize', onResize);
    video.addEventListener('ended', onEnded);
    video.addEventListener('error', onError);

    slot.cleanupListeners = () => {
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('resize', onResize);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('error', onError);
    };

    this.applyAudioFocus();

    const safePlay = () => {
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // If autoplay with sound is blocked by the browser, retry muted cleanly
          if (!guard()) return;
          if (!video.muted) {
            video.muted = true;
            video.volume = 0;
            video.play().catch(() => {});
          }
        });
      }
    };

    try {
      if (isTsOrFlv && window.mpegts && window.mpegts.isSupported()) {
        const type = lowerUrl.includes('.flv') ? 'flv' : 'mpegts';
        const player = window.mpegts.createPlayer(
          { type, url: playbackUrl, isLive: true, cors: true },
          { enableWorker: false, lazyLoad: false, liveBufferLatencyChasing: true }
        );
        slot.mpegts = player;
        player.attachMediaElement(video);
        player.on(window.mpegts.Events.ERROR, () => {
          if (!guard()) return;
          this.scheduleAutoReload(slotIndex, 'Corte en stream TS');
        });
        player.on(window.mpegts.Events.MEDIA_INFO, (info) => {
          if (!guard()) return;
          this.updateSlotState(slotIndex, (prev) => ({
            ...prev,
            videoWidth: info.width || prev.videoWidth,
            videoHeight: info.height || prev.videoHeight,
            videoCodec: info.videoCodec || prev.videoCodec,
            audioLabel: info.audioCodec || prev.audioLabel,
          }));
        });
        player.load();
        safePlay();
      } else if (isHls && window.Hls && window.Hls.isSupported()) {
        const hls = new window.Hls({
          enableWorker: true,
          lowLatencyMode: true,
          backBufferLength: 30,
          maxBufferLength: 18,
          manifestLoadingTimeOut: 12000,
          levelLoadingTimeOut: 12000,
          fragLoadingTimeOut: 15000,
          manifestLoadingMaxRetry: 2,
          fragLoadingMaxRetry: 3,
        });
        slot.hls = hls;
        hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
          if (!guard()) return;
          safePlay();
        });
        hls.on(window.Hls.Events.LEVEL_SWITCHED, (_, data) => {
          if (!guard()) return;
          const level = hls.levels?.[data.level];
          if (!level) return;
          const vCodec = (level.videoCodec || '').split('.')[0].toUpperCase();
          const aCodec = (level.audioCodec || '').split('.')[0].toUpperCase();
          this.updateSlotState(slotIndex, (prev) => ({
            ...prev,
            videoWidth: level.width || prev.videoWidth,
            videoHeight: level.height || prev.videoHeight,
            videoCodec: vCodec === 'AVC1' ? 'H.264' : vCodec === 'HVC1' || vCodec === 'HEV1' ? 'H.265' : vCodec || prev.videoCodec,
            audioLabel: aCodec === 'MP4A' ? 'AAC' : aCodec || prev.audioLabel,
          }));
        });
        hls.on(window.Hls.Events.ERROR, (_, data) => {
          if (!guard()) return;
          if (!data.fatal) return;
          if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            this.scheduleAutoReload(slotIndex, 'Fallo de red o CORS');
          }
        });
        hls.loadSource(playbackUrl);
        hls.attachMedia(video);
      } else {
        video.src = playbackUrl;
        video.load();
        safePlay();
      }
    } catch {
      this.scheduleAutoReload(slotIndex, 'No se pudo iniciar la señal');
    }

    this.syncWatchdog();
  }

  syncWatchdog() {
    const anyActive = this.slots.slice(0, this.activeSlotCount).some((s) => s.channel && s.videoEl);
    if (anyActive && !this.watchdogId) {
      this.watchdogId = setInterval(() => this.runWatchdogTick(), WATCHDOG_INTERVAL_MS);
    } else if (!anyActive && this.watchdogId) {
      this.stopWatchdog();
    }
  }

  stopWatchdog() {
    if (this.watchdogId) {
      clearInterval(this.watchdogId);
      this.watchdogId = null;
    }
  }

  runWatchdogTick() {
    const now = performance.now();
    for (let i = 0; i < this.activeSlotCount; i++) {
      const slot = this.slots[i];
      if (!slot.channel || !slot.videoEl || slot.reloadTimer || slot.state.hasError) continue;

      const video = slot.videoEl;
      const curTime = video.currentTime;
      const advanced = curTime > slot.lastTime + 0.05;

      if (advanced) {
        slot.lastTime = curTime;
        slot.lastProgressAt = now;
        slot.bufferingStartedAt = 0;
        if (slot.healthySinceAt === 0) {
          slot.healthySinceAt = now;
        } else if (now - slot.healthySinceAt >= HEALTHY_RESET_MS && slot.autoReloadAttempts > 0) {
          slot.autoReloadAttempts = 0;
        }
        continue;
      }

      slot.healthySinceAt = 0;
      const isBuffering = video.readyState < 3;
      if (isBuffering) {
        if (slot.bufferingStartedAt === 0) slot.bufferingStartedAt = now;
        if (now - slot.bufferingStartedAt >= STALL_BUFFER_RELOAD_MS) {
          this.scheduleAutoReload(i, 'Buffering detenido');
        }
      } else if (!video.paused && now - slot.lastProgressAt >= FREEZE_FRAME_RELOAD_MS) {
        this.scheduleAutoReload(i, 'Imagen congelada');
      }
    }
  }

  updateSlotState(slotIndex, updater) {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    slot.state = updater(slot.state);
    if (typeof this.onStateChange === 'function') {
      this.onStateChange(this.getSlotStates());
    }
  }
}
