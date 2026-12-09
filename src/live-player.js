import { notification } from './notification.js';

const hideDelay = 3000;
const videoWait = 8000;
const audioKey = 'nightshare.viewer.audio';

function savedAudio() {
  try { return JSON.parse(localStorage.getItem(audioKey)) ?? {}; }
  catch { return {}; }
}

const percent = value => Math.min(100, Math.max(0, Math.round(value)));

export function createPlayer(stage, video, { onLive, onLayout }) {
  const get = id => stage.querySelector('#' + id);
  const chrome = get('playerChrome');
  const bar = get('playerControls');
  const menu = get('playerMenu');
  const settings = get('playerSettings');
  const help = get('shortcutHelp');
  const volume = get('volume');
  const playbackNotice = get('playbackNotice');
  const playbackStatus = get('playbackStatus');
  const resume = get('resume');
  const feedback = notification(get('playerFeedback'), 1500);
  const stats = get('playerStats');
  const showStats = get('showStats');
  const playButton = get('playToggle');
  const muteButton = get('mute');
  const fullscreenButton = get('fullscreenToggle');
  const cinemaButton = get('cinemaToggle');
  const pipButton = get('pipToggle');
  const statsFields = [...stats.querySelectorAll('[data-stat]')];
  const audio = savedAudio();
  let lastStoredAudio;
  let lastAudible = Number.isFinite(audio.lastAudible) ? percent(audio.lastAudible) || 100 : 100;
  video.volume = 0.5;
  const canSetVolume = video.volume === 0.5;
  video.volume = Number.isFinite(audio.volume) ? percent(audio.volume) / 100 : 1;
  video.muted = audio.muted === true;
  volume.hidden = !canSetVolume;
  if (!canSetVolume) get('volumeShortcut').hidden = true;

  let active = false;
  let listeners;
  let pausedLocally = false;
  let blocked = false;
  let buffering = false;
  let delayed = false;
  let mediaError = false;
  let playRequest = 0;
  let receivedFrame = false;
  let cinema = false;
  let viewportFullscreen = false;
  let dragging = null;
  let touch = false;
  let hideTimer, noticeTimer;
  let lastStats = {};

  const nativeFullscreen = () => (document.fullscreenElement ?? document.webkitFullscreenElement) === stage;
  const canFullscreen = () => Boolean((document.fullscreenEnabled && stage.requestFullscreen) ||
    (document.webkitFullscreenEnabled && stage.webkitRequestFullscreen));
  const fullscreen = () => nativeFullscreen() || viewportFullscreen;
  const standardPip = () => Boolean(document.pictureInPictureEnabled && video.requestPictureInPicture);
  const webkitPip = () => video.webkitSupportsPresentationMode?.('picture-in-picture') === true &&
    typeof video.webkitSetPresentationMode === 'function';
  const inPip = () => document.pictureInPictureElement === video || video.webkitPresentationMode === 'picture-in-picture';

  function buttonState(button, text, icon, shortcut) {
    button.setAttribute('aria-label', text);
    button.title = shortcut ? text + ' (' + shortcut + ')' : text;
    if (icon) button.querySelector('use').setAttribute('href', '#icon-' + icon);
  }

  function renderAudio() {
    const level = percent(video.volume * 100);
    if (level > 0) lastAudible = level;
    const preferences = JSON.stringify({ volume: level, muted: video.muted, lastAudible });
    if (preferences === lastStoredAudio) return;
    lastStoredAudio = preferences;
    const silent = video.muted || level === 0;
    volume.value = level;
    volume.setAttribute('aria-valuetext', level + '%');
    buttonState(muteButton, silent ? 'Ativar áudio' : 'Silenciar áudio',
      silent ? 'muted' : level < 50 ? 'low' : 'volume', 'M');
    try { localStorage.setItem(audioKey, preferences); }
    catch { /* Playback remains usable without storage. */ }
  }

  function notify(message, tone) {
    if (!active) return;
    feedback.show(message, tone);
  }

  function setVolume(level) {
    if (!canSetVolume) return notify('Ajuste o volume nos controles do dispositivo.', 'warning');
    const value = percent(level);
    video.volume = value / 100;
    if (value > 0) video.muted = false;
    renderAudio();
    notify('Volume ' + value + '%');
  }

  function toggleMute() {
    const silent = video.muted || video.volume === 0;
    if (silent && video.volume === 0 && canSetVolume) video.volume = lastAudible / 100;
    video.muted = !silent;
    renderAudio();
    notify(video.muted ? 'Áudio silenciado' : 'Áudio ativado');
  }

  const heldOpen = () => !menu.hidden || help.open || dragging !== null ||
    (chrome.contains(document.activeElement) && document.activeElement.matches(':focus-visible'));

  function hideControls() {
    clearTimeout(hideTimer);
    if (active && !heldOpen()) stage.dataset.controls = 'hidden';
  }

  function showControls() {
    if (!active) return;
    if (stage.dataset.controls !== 'visible') stage.dataset.controls = 'visible';
    clearTimeout(hideTimer);
    if (!heldOpen()) hideTimer = setTimeout(hideControls, hideDelay);
  }

  function setMenu(open, restoreFocus = false) {
    menu.hidden = !open;
    settings.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('select:not(:disabled), input, button').focus();
    else if (restoreFocus) settings.focus();
    showControls();
  }

  function renderStats() {
    stats.hidden = !active || !showStats.checked;
    if (!stats.hidden) {
      for (const field of statsFields) field.textContent = lastStats[field.dataset.stat] ?? '—';
    }
  }

  function renderLayout() {
    const expanded = fullscreen();
    stage.toggleAttribute('data-fullscreen-fallback', viewportFullscreen);
    cinemaButton.setAttribute('aria-pressed', String(cinema));
    buttonState(cinemaButton, cinema ? 'Sair do modo cinema' : 'Modo cinema', 'cinema', 'T');
    const fullscreenLabel = expanded
      ? viewportFullscreen ? 'Sair da visualização expandida' : 'Sair da tela cheia'
      : canFullscreen() ? 'Tela cheia' : 'Expandir player';
    buttonState(fullscreenButton, fullscreenLabel, expanded ? 'exit-full' : 'full', 'F');
    onLayout(cinema, expanded);
  }

  async function toggleFullscreen() {
    if (viewportFullscreen) viewportFullscreen = false;
    else if (nativeFullscreen()) {
      try {
        if (document.exitFullscreen) await document.exitFullscreen();
        else document.webkitExitFullscreen?.();
      } catch { notify('Não foi possível sair da tela cheia.', 'error'); }
    } else if (canFullscreen()) {
      try {
        if (document.fullscreenEnabled && stage.requestFullscreen) await stage.requestFullscreen();
        else stage.webkitRequestFullscreen();
      } catch { if (active) viewportFullscreen = true; }
      if (!active && nativeFullscreen()) return toggleFullscreen();
    } else viewportFullscreen = true;
    renderLayout();
    showControls();
  }

  function toggleCinema() {
    cinema = !cinema;
    renderLayout();
  }

  function renderPip() {
    const supported = standardPip() || webkitPip();
    pipButton.hidden = !supported;
    get('pipShortcut').hidden = !supported;
    pipButton.disabled = !inPip() && video.readyState < HTMLMediaElement.HAVE_METADATA;
    pipButton.setAttribute('aria-pressed', String(inPip()));
    buttonState(pipButton, inPip() ? 'Sair de Picture-in-Picture' : 'Picture-in-Picture', 'pip', 'P');
  }

  async function togglePip() {
    if (pipButton.hidden || pipButton.disabled) return;
    try {
      if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
      else if (video.webkitPresentationMode === 'picture-in-picture') video.webkitSetPresentationMode('inline');
      else if (standardPip()) await video.requestPictureInPicture();
      else if (webkitPip()) video.webkitSetPresentationMode('picture-in-picture');
      if (!active && inPip()) return togglePip();
    } catch { notify('Não foi possível usar Picture-in-Picture.', 'error'); }
    renderPip();
  }

  function renderPlayback() {
    const playing = active && !video.paused && !pausedLocally &&
      !buffering && !mediaError && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    const status = !active || playing ? '' : pausedLocally ? 'paused' : blocked ? 'blocked' : mediaError ? 'error' : 'wait';
    playbackNotice.hidden = !status;
    playbackNotice.dataset.state = status;
    playbackNotice.dataset.delayed = String(delayed);
    const messages = {
      paused: 'Reprodução pausada localmente.',
      blocked: 'Aguardando reprodução. O navegador bloqueou a reprodução automática.',
      error: 'O navegador encontrou um problema ao reproduzir o vídeo.',
      wait: delayed ? 'O vídeo está demorando a chegar. A conexão com a sala continua ativa.' : 'Aguardando vídeo…',
    };
    const message = messages[status] || '';
    if (playbackStatus.textContent !== message) playbackStatus.textContent = message;
    resume.hidden = !status || (status === 'wait' && !delayed);
    resume.textContent = status === 'error' ? 'Tentar reproduzir' : 'Reproduzir';
    get('playerLive').hidden = !playing;
    get('playerPaused').hidden = !active || !pausedLocally;
    onLive(playing);
    buttonState(playButton, video.paused ? 'Reproduzir' : 'Pausar', video.paused ? 'play' : 'pause', 'K ou Espaço');
    if (status === 'wait') {
      if (!noticeTimer && !delayed) {
        noticeTimer = setTimeout(() => {
          noticeTimer = undefined;
          delayed = true;
          renderPlayback();
        }, videoWait);
      }
    } else {
      clearTimeout(noticeTimer);
      noticeTimer = undefined;
      delayed = false;
    }
  }

  async function play() {
    if (!active) return;
    pausedLocally = false;
    blocked = mediaError = false;
    buffering = video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA;
    renderPlayback();
    if (!video.srcObject) return;
    const request = ++playRequest;
    try { await video.play(); }
    catch (error) {
      if (!active || request !== playRequest || pausedLocally) return;
      if (error.name !== 'AbortError') {
        blocked = error.name === 'NotAllowedError';
        mediaError = !blocked;
      }
    }
    if (request === playRequest) renderPlayback();
  }

  function togglePlay() {
    if (video.paused || pausedLocally) return void play();
    ++playRequest;
    pausedLocally = true;
    video.pause();
    renderPlayback();
  }

  function handleKey(event) {
    if (!active || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (help.open) return;
    const key = event.key.toLowerCase();
    if (key === 'escape') {
      if (!menu.hidden) { setMenu(false, true); event.preventDefault(); }
      else if (fullscreen()) { void toggleFullscreen(); event.preventDefault(); }
      else if (cinema) { toggleCinema(); event.preventDefault(); }
      return;
    }
    if (event.target.closest('button, input, select, textarea, summary, a[href], [contenteditable]:not([contenteditable="false"])')) return;
    const actions = {
      ' ': togglePlay, k: togglePlay, m: toggleMute, f: toggleFullscreen, t: toggleCinema,
      p: togglePip, '?': () => help.showModal(),
      arrowup: () => setVolume((video.muted ? 0 : video.volume * 100) + 5),
      arrowdown: () => setVolume((video.muted ? 0 : video.volume * 100) - 5),
    };
    if (!Object.hasOwn(actions, key)) return;
    event.preventDefault();
    if (event.repeat && !key.startsWith('arrow')) return;
    actions[key]();
    showControls();
  }

  function bindSession() {
    listeners = new AbortController();
    const on = (target, event, handler) => target.addEventListener(event, handler, { signal: listeners.signal });
    on(document, 'keydown', handleKey);
    on(document, 'pointerdown', event => {
      if (!menu.hidden && !menu.contains(event.target) && !settings.contains(event.target)) {
        setMenu(false, menu.contains(document.activeElement));
      }
    });
    const stopDrag = event => {
      if (event.pointerId === dragging) { dragging = null; showControls(); }
    };
    on(window, 'pointerup', stopDrag);
    on(window, 'pointercancel', stopDrag);
    on(document, 'fullscreenchange', () => { renderLayout(); showControls(); });
    on(document, 'webkitfullscreenchange', () => { renderLayout(); showControls(); });
    on(stage, 'pointermove', event => { if (event.pointerType !== 'touch') showControls(); });
    on(stage, 'pointerdown', event => { touch = event.pointerType === 'touch'; });
    on(bar, 'pointerdown', event => { dragging = event.pointerId; showControls(); });
    on(stage, 'focusin', showControls);
    on(chrome, 'focusout', () => queueMicrotask(showControls));
    on(video, 'click', () => {
      if (touch && stage.dataset.controls === 'visible') hideControls();
      else showControls();
    });
    on(video, 'dblclick', () => { if (!touch) void toggleFullscreen(); });

    on(video, 'playing', () => {
      receivedFrame = true;
      buffering = mediaError = false;
      renderPlayback();
    });
    on(video, 'loadedmetadata', renderPip);
    on(video, 'loadeddata', () => {
      receivedFrame = true;
      if (!video.paused) buffering = false;
      renderPlayback();
    });
    on(video, 'play', () => { pausedLocally = blocked = false; renderPlayback(); });
    on(video, 'pause', () => {
      if (active && receivedFrame && !buffering && !video.error && video.srcObject && video.paused) pausedLocally = true;
      renderPlayback();
    });
    for (const event of ['waiting', 'stalled', 'emptied']) on(video, event, () => {
      buffering = true;
      renderPlayback();
      renderPip();
    });
    on(video, 'error', () => { mediaError = true; renderPlayback(); });
    on(video, 'volumechange', renderAudio);
    for (const event of ['enterpictureinpicture', 'leavepictureinpicture', 'webkitpresentationmodechanged']) on(video, event, renderPip);
  }

  function setConnected(connected) {
    if (active === connected) return;
    active = connected;
    stage.tabIndex = active ? 0 : -1;
    chrome.hidden = !active;
    if (active) {
      if (!listeners) bindSession();
      showControls();
      renderLayout();
      renderPip();
      if (!pausedLocally) void play();
    } else {
      ++playRequest;
      clearTimeout(hideTimer);
      stage.dataset.controls = 'visible';
      feedback.clear();
      dragging = null;
      if (help.open) help.close();
      setMenu(false);
      video.pause();
    }
    renderPlayback();
    renderStats();
  }

  function setStream(stream) {
    if (video.srcObject === stream) return;
    ++playRequest;
    receivedFrame = false;
    buffering = true;
    blocked = mediaError = false;
    video.srcObject = stream;
    if (active && !pausedLocally) void play();
  }

  playButton.onclick = togglePlay;
  resume.onclick = () => {
    playButton.focus();
    void play();
  };
  muteButton.onclick = toggleMute;
  volume.oninput = () => setVolume(Number(volume.value));
  settings.onclick = () => setMenu(menu.hidden);
  showStats.onchange = renderStats;
  get('showHelp').onclick = () => { setMenu(false, true); help.showModal(); };
  help.onclose = showControls;
  pipButton.onclick = togglePip;
  cinemaButton.onclick = toggleCinema;
  fullscreenButton.onclick = toggleFullscreen;
  renderAudio();
  renderPip();

  return {
    setConnected, setStream,
    notify,
    updateStats(values) { lastStats = values; renderStats(); },
    reset() {
      setConnected(false);
      if (inPip()) void togglePip();
      if (fullscreen()) void toggleFullscreen();
      cinema = false;
      pausedLocally = false;
      showStats.checked = false;
      stage.dataset.controls = 'visible';
      renderLayout();
      listeners?.abort();
      listeners = undefined;
    },
  };
}
