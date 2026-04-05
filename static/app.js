(function () {
  'use strict';

  // ── State ──
  var channels = [];
  var activeFilter = 'all';
  var activeChannelId = null;
  var hls = null;
  var overlayTimeout = null;
  var favorites = {};
  var tg = null;
  var currentUser = null;

  // ── DOM refs ──
  var playerSection = document.getElementById('player-section');
  var video = document.getElementById('video-player');
  var playerOverlay = document.getElementById('player-overlay');
  var playerLoading = document.getElementById('player-loading');
  var channelName = document.getElementById('player-channel-name');
  var qualityBadge = document.getElementById('player-quality-badge');
  var btnPlayPause = document.getElementById('btn-play-pause');
  var btnMute = document.getElementById('btn-mute');
  var btnFullscreen = document.getElementById('btn-fullscreen');
  var btnClose = document.getElementById('btn-close-player');
  var iconPlay = document.getElementById('icon-play');
  var iconPause = document.getElementById('icon-pause');
  var iconVolOn = document.getElementById('icon-vol-on');
  var iconVolOff = document.getElementById('icon-vol-off');
  var searchInput = document.getElementById('search-input');
  var filterBar = document.getElementById('filter-bar');
  var channelGrid = document.getElementById('channel-grid');
  var noResults = document.getElementById('no-results');
  var headerUser = document.getElementById('header-user');

  // ── Telegram Web App integration ──
  function initTelegram() {
    if (!window.Telegram || !window.Telegram.WebApp) return;

    tg = window.Telegram.WebApp;
    tg.ready();
    tg.expand();
    document.body.classList.add('tg-theme');

    // Map Telegram theme params to CSS variables
    var params = tg.themeParams;
    if (params) {
      var root = document.documentElement;
      if (params.bg_color) root.style.setProperty('--tg-theme-bg-color', params.bg_color);
      if (params.text_color) root.style.setProperty('--tg-theme-text-color', params.text_color);
      if (params.hint_color) root.style.setProperty('--tg-theme-hint-color', params.hint_color);
      if (params.button_color) root.style.setProperty('--tg-theme-button-color', params.button_color);
      if (params.secondary_bg_color) root.style.setProperty('--tg-theme-secondary-bg-color', params.secondary_bg_color);
    }

    // Back button
    tg.BackButton.onClick(function () {
      if (activeChannelId) {
        closePlayer();
      }
    });

    // Settings button
    tg.SettingsButton.show();
    tg.SettingsButton.onClick(function () {
      tg.showPopup({
        title: 'Kurdish TV',
        message: 'Version 2.0\nWatch live Kurdish TV channels.\n\nFavorites are synced via Telegram Cloud.',
        buttons: [{ type: 'ok' }]
      });
    });

    // Authenticate user via initData
    authenticateUser();

    // Load favorites from CloudStorage
    loadFavorites();
  }

  // ── Authentication ──
  function authenticateUser() {
    if (!tg || !tg.initData) return;

    fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: tg.initData })
    })
      .then(function (resp) {
        if (!resp.ok) return null;
        return resp.json();
      })
      .then(function (user) {
        if (!user) return;
        currentUser = user;
        showUserGreeting(user);
      })
      .catch(function () {
        // Auth is optional — app works without it
      });
  }

  function showUserGreeting(user) {
    var name = user.first_name || 'User';
    headerUser.textContent = 'Hi, ' + name + '!';
    headerUser.classList.add('visible');
  }

  // ── CloudStorage favorites ──
  function loadFavorites() {
    if (!tg || !tg.CloudStorage) return;

    tg.CloudStorage.getItem('favorites', function (err, value) {
      if (err || !value) {
        favorites = {};
      } else {
        try {
          favorites = JSON.parse(value);
        } catch (e) {
          favorites = {};
        }
      }
      renderChannels();
    });
  }

  function saveFavorites() {
    if (!tg || !tg.CloudStorage) return;
    tg.CloudStorage.setItem('favorites', JSON.stringify(favorites));
  }

  function toggleFavorite(channelId) {
    if (favorites[channelId]) {
      delete favorites[channelId];
    } else {
      favorites[channelId] = true;
    }
    saveFavorites();
    haptic('impact', 'light');
    renderChannels();
  }

  // ── Haptic feedback ──
  function haptic(type, style) {
    if (!tg || !tg.HapticFeedback) return;
    if (type === 'impact') {
      tg.HapticFeedback.impactOccurred(style || 'medium');
    } else if (type === 'notification') {
      tg.HapticFeedback.notificationOccurred(style || 'success');
    } else if (type === 'selection') {
      tg.HapticFeedback.selectionChanged();
    }
  }

  // ── MainButton for current channel ──
  function updateMainButton() {
    if (!tg || !tg.MainButton) return;

    if (activeChannelId && favorites[activeChannelId]) {
      tg.MainButton.setText('Remove from Favorites');
      tg.MainButton.color = '#ef4444';
      tg.MainButton.show();
    } else if (activeChannelId) {
      tg.MainButton.setText('⭐ Add to Favorites');
      tg.MainButton.color = tg.themeParams.button_color || '#e94560';
      tg.MainButton.show();
    } else {
      tg.MainButton.hide();
    }
  }

  function initMainButton() {
    if (!tg || !tg.MainButton) return;
    tg.MainButton.onClick(function () {
      if (activeChannelId) {
        toggleFavorite(activeChannelId);
        updateMainButton();
      }
    });
  }

  // ── Load channel data ──
  function loadChannels() {
    fetch('channels.json')
      .then(function (resp) { return resp.json(); })
      .then(function (data) {
        channels = data;
        renderChannels();
      });
  }

  // ── Render channels ──
  function renderChannels() {
    var query = searchInput.value.trim().toLowerCase();
    var filtered = channels.filter(function (ch) {
      // Filter by favorites
      if (activeFilter === 'favorites') {
        if (!favorites[ch.id]) return false;
      } else if (activeFilter !== 'all') {
        var matchCat = ch.category.toLowerCase() === activeFilter;
        var matchLang = ch.language.toLowerCase() === activeFilter;
        if (!matchCat && !matchLang) return false;
      }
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
      var isActive = ch.id === activeChannelId;
      var isFav = !!favorites[ch.id];
      var badgeClass = 'badge-' + ch.category.toLowerCase();
      return (
        '<div class="channel-card' + (isActive ? ' active' : '') + '" data-id="' + ch.id + '">' +
          '<div class="card-logo-wrapper">' +
            '<img class="card-logo" src="' + escapeAttr(ch.logo) + '" alt="' + escapeAttr(ch.name) + '" loading="lazy" onerror="this.style.display=\'none\'">' +
            '<div class="live-badge"><span class="live-dot"></span>LIVE</div>' +
            '<button class="fav-btn' + (isFav ? ' active' : '') + '" data-fav="' + ch.id + '" aria-label="Toggle favorite">' +
              '<svg width="18" height="18" viewBox="0 0 24 24" fill="' + (isFav ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>' +
            '</button>' +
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
    var ch = channels.find(function (c) { return c.id === id; });
    if (!ch) return;

    activeChannelId = id;
    haptic('impact', 'medium');

    // Update UI
    channelName.textContent = ch.name;
    qualityBadge.textContent = ch.quality;
    playerSection.classList.remove('hidden');
    playerLoading.classList.add('active');

    // Show Telegram back button
    if (tg) {
      tg.BackButton.show();
    }
    updateMainButton();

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
          haptic('notification', 'error');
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

    if (tg) {
      tg.BackButton.hide();
    }
    updateMainButton();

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
    haptic('selection');
  }

  function toggleMute() {
    video.muted = !video.muted;
    iconVolOn.classList.toggle('hidden', video.muted);
    iconVolOff.classList.toggle('hidden', !video.muted);
    haptic('selection');
  }

  function toggleFullscreen() {
    var wrapper = document.querySelector('.player-wrapper');
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else if (wrapper.requestFullscreen) {
      wrapper.requestFullscreen();
    } else if (wrapper.webkitRequestFullscreen) {
      wrapper.webkitRequestFullscreen();
    } else if (video.webkitEnterFullscreen) {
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
    initMainButton();

    // Channel click (play) — ignore fav button clicks
    channelGrid.addEventListener('click', function (e) {
      // Handle favorite button
      var favBtn = e.target.closest('.fav-btn');
      if (favBtn) {
        e.stopPropagation();
        toggleFavorite(favBtn.dataset.fav);
        return;
      }

      var card = e.target.closest('.channel-card');
      if (!card) return;
      playChannel(card.dataset.id);
    });

    // Filter buttons
    filterBar.addEventListener('click', function (e) {
      if (!e.target.closest('.filter-btn')) return;
      var btn = e.target.closest('.filter-btn');
      filterBar.querySelectorAll('.filter-btn').forEach(function (b) {
        b.classList.remove('active');
      });
      btn.classList.add('active');
      activeFilter = btn.dataset.filter;
      haptic('selection');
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
