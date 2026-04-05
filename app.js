(function () {
  'use strict';

  // ── State ──
  let channels = [];
  let activeFilter = 'all';
  let activeChannelId = null;
  let hls = null;
  let overlayTimeout = null;

  // ── DOM refs ──
  const playerSection   = document.getElementById('player-section');
  const video           = document.getElementById('video-player');
  const playerOverlay   = document.getElementById('player-overlay');
  const playerLoading   = document.getElementById('player-loading');
  const channelName     = document.getElementById('player-channel-name');
  const qualityBadge    = document.getElementById('player-quality-badge');
  const btnPlayPause    = document.getElementById('btn-play-pause');
  const btnMute         = document.getElementById('btn-mute');
  const btnFullscreen   = document.getElementById('btn-fullscreen');
  const btnClose        = document.getElementById('btn-close-player');
  const iconPlay        = document.getElementById('icon-play');
  const iconPause       = document.getElementById('icon-pause');
  const iconVolOn       = document.getElementById('icon-vol-on');
  const iconVolOff      = document.getElementById('icon-vol-off');
  const searchInput     = document.getElementById('search-input');
  const filterBar       = document.getElementById('filter-bar');
  const channelGrid     = document.getElementById('channel-grid');
  const noResults       = document.getElementById('no-results');

  // ── Telegram Web App integration ──
  function initTelegram() {
    if (window.Telegram && window.Telegram.WebApp) {
      const tg = window.Telegram.WebApp;
      tg.ready();
      tg.expand();
      document.body.classList.add('tg-theme');

      // Map Telegram theme params to CSS variables
      const params = tg.themeParams;
      if (params) {
        const root = document.documentElement;
        if (params.bg_color)     root.style.setProperty('--tg-theme-bg-color', params.bg_color);
        if (params.text_color)   root.style.setProperty('--tg-theme-text-color', params.text_color);
        if (params.hint_color)   root.style.setProperty('--tg-theme-hint-color', params.hint_color);
        if (params.button_color) root.style.setProperty('--tg-theme-button-color', params.button_color);
      }

      // Back button
      tg.BackButton.onClick(function () {
        if (activeChannelId) {
          closePlayer();
        }
      });
    }
  }

  // ── Load channel data ──
  async function loadChannels() {
    const resp = await fetch('channels.json');
    channels = await resp.json();
    renderChannels();
  }

  // ── Render channels ──
  function renderChannels() {
    const query = searchInput.value.trim().toLowerCase();
    const filtered = channels.filter(function (ch) {
      // Filter by category or language
      if (activeFilter !== 'all') {
        const matchCat = ch.category.toLowerCase() === activeFilter;
        const matchLang = ch.language.toLowerCase() === activeFilter;
        if (!matchCat && !matchLang) return false;
      }
      // Filter by search
      if (query && !ch.name.toLowerCase().includes(query)) return false;
      return true;
    });

    if (filtered.length === 0) {
      channelGrid.innerHTML = '';
      noResults.classList.remove('hidden');
      return;
    }

    noResults.classList.add('hidden');
    channelGrid.innerHTML = filtered.map(function (ch) {
      const isActive = ch.id === activeChannelId;
      const badgeClass = 'badge-' + ch.category.toLowerCase();
      return (
        '<div class="channel-card' + (isActive ? ' active' : '') + '" data-id="' + ch.id + '">' +
          '<div class="card-logo-wrapper">' +
            '<img class="card-logo" src="' + escapeAttr(ch.logo) + '" alt="' + escapeAttr(ch.name) + '" loading="lazy" onerror="this.style.display=\'none\'">' +
            '<div class="live-badge"><span class="live-dot"></span>LIVE</div>' +
            '<div class="now-playing-icon"><span></span><span></span><span></span><span></span></div>' +
          '</div>' +
          '<div class="card-info">' +
            '<div class="card-channel-name">' + escapeHtml(ch.name) + '</div>' +
            '<div class="card-meta">' +
              '<span class="card-badge ' + badgeClass + '">' + escapeHtml(ch.category) + '</span>' +
              '<span class="card-lang">' + escapeHtml(ch.language) + '</span>' +
            '</div>' +
            '<p class="card-desc card-desc-en">' + escapeHtml(ch.descEn || '') + '</p>' +
            '<p class="card-desc card-desc-ku" dir="rtl">' + escapeHtml(ch.descKu || '') + '</p>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  // ── Play channel ──
  function playChannel(id) {
    const ch = channels.find(function (c) { return c.id === id; });
    if (!ch) return;

    activeChannelId = id;

    // Update UI
    channelName.textContent = ch.name;
    qualityBadge.textContent = ch.quality;
    playerSection.classList.remove('hidden');
    playerLoading.classList.add('active');

    // Show Telegram back button
    if (window.Telegram && window.Telegram.WebApp) {
      window.Telegram.WebApp.BackButton.show();
    }

    // Destroy previous HLS instance
    if (hls) {
      hls.destroy();
      hls = null;
    }

    // Setup HLS
    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        maxBufferLength: 30,
        maxMaxBufferLength: 60
      });
      hls.loadSource(ch.streamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, function () {
        playerLoading.classList.remove('active');
        video.play().catch(function () { /* autoplay blocked */ });
        updatePlayPauseIcon();
      });

      hls.on(Hls.Events.ERROR, function (event, data) {
        if (data.fatal) {
          playerLoading.classList.remove('active');
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            hls.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          }
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      // Native HLS (Safari)
      video.src = ch.streamUrl;
      video.addEventListener('loadedmetadata', function handler() {
        playerLoading.classList.remove('active');
        video.play().catch(function () {});
        updatePlayPauseIcon();
        video.removeEventListener('loadedmetadata', handler);
      });
    }

    // Scroll player into view
    playerSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

    // Re-render to update active card
    renderChannels();
  }

  // ── Close player ──
  function closePlayer() {
    if (hls) {
      hls.destroy();
      hls = null;
    }
    video.pause();
    video.removeAttribute('src');
    video.load();
    activeChannelId = null;
    playerSection.classList.add('hidden');
    playerLoading.classList.remove('active');

    if (window.Telegram && window.Telegram.WebApp) {
      window.Telegram.WebApp.BackButton.hide();
    }

    renderChannels();
  }

  // ── Player controls ──
  function updatePlayPauseIcon() {
    if (video.paused) {
      iconPlay.classList.remove('hidden');
      iconPause.classList.add('hidden');
    } else {
      iconPlay.classList.add('hidden');
      iconPause.classList.remove('hidden');
    }
  }

  function togglePlayPause() {
    if (video.paused) {
      video.play().catch(function () {});
    } else {
      video.pause();
    }
    updatePlayPauseIcon();
  }

  function toggleMute() {
    video.muted = !video.muted;
    iconVolOn.classList.toggle('hidden', video.muted);
    iconVolOff.classList.toggle('hidden', !video.muted);
  }

  function toggleFullscreen() {
    const wrapper = document.querySelector('.player-wrapper');
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else if (wrapper.requestFullscreen) {
      wrapper.requestFullscreen();
    } else if (wrapper.webkitRequestFullscreen) {
      wrapper.webkitRequestFullscreen();
    } else if (video.webkitEnterFullscreen) {
      // iOS
      video.webkitEnterFullscreen();
    }
  }

  // Overlay auto-hide
  function showOverlay() {
    playerOverlay.classList.add('visible');
    clearTimeout(overlayTimeout);
    overlayTimeout = setTimeout(function () {
      playerOverlay.classList.remove('visible');
    }, 3000);
  }

  // ── Helpers ──
  function escapeHtml(str) {
    var div = document.createElement('div');
    div.appendChild(document.createTextNode(str));
    return div.innerHTML;
  }

  function escapeAttr(str) {
    return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // ── Debounce ──
  function debounce(fn, delay) {
    var timer;
    return function () {
      clearTimeout(timer);
      timer = setTimeout(fn, delay);
    };
  }

  // ── Event listeners ──
  function init() {
    initTelegram();

    // Channel click
    channelGrid.addEventListener('click', function (e) {
      var card = e.target.closest('.channel-card');
      if (!card) return;
      var id = card.dataset.id;
      playChannel(id);
    });

    // Filter buttons
    filterBar.addEventListener('click', function (e) {
      if (!e.target.classList.contains('filter-btn')) return;
      filterBar.querySelectorAll('.filter-btn').forEach(function (btn) {
        btn.classList.remove('active');
      });
      e.target.classList.add('active');
      activeFilter = e.target.dataset.filter;
      renderChannels();
    });

    // Search
    searchInput.addEventListener('input', debounce(renderChannels, 200));

    // Player controls
    btnPlayPause.addEventListener('click', function (e) {
      e.stopPropagation();
      togglePlayPause();
    });
    btnMute.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleMute();
    });
    btnFullscreen.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleFullscreen();
    });
    btnClose.addEventListener('click', function (e) {
      e.stopPropagation();
      closePlayer();
    });

    // Player overlay show/hide on tap
    document.querySelector('.player-wrapper').addEventListener('click', showOverlay);

    // Video events
    video.addEventListener('play', updatePlayPauseIcon);
    video.addEventListener('pause', updatePlayPauseIcon);
    video.addEventListener('waiting', function () {
      playerLoading.classList.add('active');
    });
    video.addEventListener('playing', function () {
      playerLoading.classList.remove('active');
    });

    // Load data
    loadChannels();
  }

  // ── Start ──
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
