/*
  Design kit for the feature design files (frontend/src/features/<feature>/design.html).
  Plain script, no build, works when the file is opened straight from disk.

  Shorthand it expands (so each design.html stays short and readable):
    <i data-ic="search"></i>                      icon from the sprite below
    <span data-sb="inside"></span>                StatusBadge (add data-size="lg|sm")
    <span data-fl="late"></span>                  flag chip (text override: data-text="Late 15 min")
    <div class="pc" data-pc="15,11,1"></div>      PassCounter: total,inUse,blocked (add data-gate for gate copy)
    <div data-slot="appbar" data-active="schedule" data-role="ta|admin"></div>   StaffLayout app bar
    <nav id="viewer-nav"></nav>                   filled with links to every <section class="screen">
  Icons mirror the lucide names used by the app (src/components/IconSprite.tsx).
*/
(function () {
  var ICONS = {
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    pencil: '<path d="M4 20l4-1 11-11-3-3L5 16z"/>',
    'mail-x': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v3M14 20h3M20 20h1"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    'user-plus': '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M19 8v6M16 11h6"/>',
    'user-x': '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M17 8l5 5M22 8l-5 5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0M16 4.5a3.5 3.5 0 0 1 0 7M18 15a6 6 0 0 1 4 5"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    'signal-off': '<path d="M5 12.5a10 10 0 0 1 5-2.6M19 12.5a10 10 0 0 0-2.5-2M8.5 16a5 5 0 0 1 7 0M12 20h.01M3 3l18 18"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    'door-in': '<path d="M14 4h5v16h-5M4 12h10M10 8l4 4-4 4"/>',
    'log-out': '<path d="M9 4H5v16h4M10 12h10M16 8l4 4-4 4"/>',
    hourglass: '<path d="M6 3h12M6 21h12M7 3v3a5 5 0 0 0 2 4l3 2-3 2a5 5 0 0 0-2 4v3M17 3v3a5 5 0 0 1-2 4l-3 2 3 2a5 5 0 0 1 2 4v3"/>',
    swap: '<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
    refresh: '<path d="M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5"/>',
    alert: '<path d="M12 3l10 18H2zM12 10v5M12 18h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    'chevron-down': '<path d="M6 9l6 6 6-6"/>',
    'chevron-left': '<path d="M15 6l-6 6 6 6"/>',
    'chevron-right': '<path d="M9 6l6 6-6 6"/>',
    download: '<path d="M12 4v11M7 11l5 5 5-5M4 20h16"/>',
    upload: '<path d="M12 16V5M7 9l5-5 5 5M4 20h16"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    dashboard: '<rect x="3" y="3" width="8" height="9" rx="1"/><rect x="13" y="3" width="8" height="5" rx="1"/><rect x="13" y="10" width="8" height="11" rx="1"/><rect x="3" y="14" width="8" height="7" rx="1"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    file: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    sliders: '<path d="M4 6h8M18 6h2M4 12h2M12 12h8M4 18h10"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    backspace: '<path d="M21 5H9l-6 7 6 7h12zM13 9l4 6M17 9l-4 6"/>',
    ticket: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10h4M7 14h10"/>',
    phone: '<path d="M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
    note: '<path d="M5 3h10l4 4v14H5zM9 9h6M9 13h6M9 17h3"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    moon: '<path d="M20 14A8 8 0 1 1 10 4a6 6 0 0 0 10 10z"/>',
    flag: '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>',
    'arrow-up': '<path d="M12 19V5M6 11l6-6 6 6"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>'
  };
  var STATUS = {
    scheduled: ['Scheduled', 'calendar'], arrived_waiting: ['Waiting outside', 'hourglass'], inside: ['Inside', 'door-in'],
    stepped_out: ['Stepped out', 'swap'], exited: ['Exited', 'log-out'], no_show: ['No-show', 'user-x'],
    cancelled: ['Cancelled', 'ban'], rescheduled: ['Rescheduled', 'refresh']
  };
  var FLAGS = {
    late: ['Late', 'clock'], ready: ['Ready to admit', 'check'], back_entered: ['Back-entered', 'pencil'], invite_problem: ['Invite failed', 'mail-x']
  };

  function ic(name) { return '<svg class="ic" aria-hidden="true"><use href="#i-' + name + '"/></svg>'; }
  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  // 1. sprite
  var sprite = '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>';
  Object.keys(ICONS).forEach(function (k) {
    sprite += '<symbol id="i-' + k + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICONS[k] + '</symbol>';
  });
  document.body.insertAdjacentHTML('afterbegin', sprite + '</defs></svg>');

  // 2. app bar
  all('[data-slot=appbar]').forEach(function (h) {
    var admin = h.getAttribute('data-role') === 'admin';
    var active = h.getAttribute('data-active');
    var items = [['dashboard', 'dashboard', 'Dashboard'], ['schedule', 'calendar', 'Schedule'], ['requirements', 'list', 'Requirements'], ['reports', 'file', 'Reports']];
    if (admin) items.push(['admin', 'sliders', 'Admin']);
    var nav = items.map(function (i) {
      return '<a' + (i[0] === active ? ' aria-current="page"' : '') + '>' + ic(i[1]) + i[2] + '</a>';
    }).join('');
    h.outerHTML = '<header class="appbar"><div class="brand"><span class="logo">IVM</span><span>Interview &amp; Visitor Mgmt</span></div>' +
      '<nav class="nav" aria-label="Main">' + nav + '</nav><div class="right"><span class="live" data-c="live"><i></i>Live</span>' +
      '<button class="bell crit" aria-label="Alerts, 3 unacknowledged">' + ic('bell') + '<span class="badge">3</span></button>' +
      '<button class="usermenu"><span class="avatar">' + (admin ? 'AR' : 'PN') + '</span><span>' + (admin ? 'Asha Rao <small>Admin</small>' : 'Priya Nair <small>TA</small>') + '</span>' + ic('chevron-down') + '</button></div></header>';
  });

  // 3. shorthand
  all('i[data-ic]').forEach(function (el) { el.outerHTML = ic(el.getAttribute('data-ic')); });
  all('[data-sb]').forEach(function (el) {
    var s = STATUS[el.getAttribute('data-sb')] || ['Unknown', 'info'];
    el.className = ('sb ' + (el.getAttribute('data-size') || '')).trim();
    el.setAttribute('data-s', el.getAttribute('data-sb'));
    el.innerHTML = ic(s[1]) + (el.getAttribute('data-text') || s[0]);
  });
  all('[data-fl]').forEach(function (el) {
    var f = FLAGS[el.getAttribute('data-fl')] || ['Flag', 'flag'];
    el.className = 'fl';
    el.setAttribute('data-f', el.getAttribute('data-fl'));
    el.innerHTML = ic(f[1]) + (el.getAttribute('data-text') || f[0]);
  });
  all('[data-pc]').forEach(function (el) {
    var p = el.getAttribute('data-pc').split(',').map(Number);
    var total = p[0], inUse = p[1], blocked = p[2] || 0;
    var free = Math.max(0, total - inUse - blocked);
    var bar = '';
    for (var i = 0; i < total; i++) bar += '<i class="' + (i < inUse ? 'u' : (i < inUse + blocked ? 'b' : '')) + '"></i>';
    el.classList.toggle('full', free === 0);
    el.innerHTML = '<div class="pc-main"><strong>' + free + '</strong><span>of ' + total + (el.hasAttribute('data-gate') ? ' passes' : '') + ' free</span>' +
      (free === 0 ? '<span class="pc-full">' + ic('alert') + 'FULL</span>' : '') + '</div>' +
      '<div class="pc-bar" role="img" aria-label="' + inUse + ' of ' + total + ' passes in use">' + bar + '</div>' +
      '<div class="meta muted">' + inUse + ' in use' + (blocked ? ' · ' + blocked + ' blocked' : '') + '</div>';
  });

  // 4. viewer nav
  var vnav = document.getElementById('viewer-nav');
  if (vnav) {
    all('section.screen').forEach(function (s) {
      var a = document.createElement('a');
      a.href = '#' + s.id;
      a.textContent = s.getAttribute('aria-label') || s.id;
      vnav.appendChild(a);
    });
  }
})();
