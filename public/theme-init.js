(function () {
  var UI_KEY = 'openserial_studio_ui_v1';
  var LEGACY_KEYS = [
    UI_KEY,
    'openserial_studio_workspace_v2',
    'openserial_studio_bridge_v1',
    'openserial_studio_shield_v1',
    'openserial_studio_usb_baud_v1',
  ];
  var pref = 'system';
  try {
    var raw = localStorage.getItem(UI_KEY);
    var parsed = raw ? JSON.parse(raw) : null;
    var saved = parsed && parsed.themePref;
    if (saved === 'light' || saved === 'dark' || saved === 'system') {
      pref = saved;
    } else {
      for (var i = 0; i < LEGACY_KEYS.length; i++) {
        if (localStorage.getItem(LEGACY_KEYS[i]) !== null) {
          pref = 'dark';
          break;
        }
      }
    }
  } catch (e) {
    // Keep system fallback if storage is inaccessible or JSON is malformed
  }
  var sysDark =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  var resolved = pref === 'dark' || (pref === 'system' && sysDark) ? 'dark' : 'light';
  var d = document.documentElement;
  d.dataset.theme = resolved;
  d.dataset.themePref = pref;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#08090b' : '#f7f8fa');
})();
