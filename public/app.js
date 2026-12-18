// Small page behaviours. No data leaves the browser from here.
(function () {
  // Remove one-time messages from the address so a refresh does not show them again.
  var u = new URL(location.href);
  if (u.searchParams.has('ok') || u.searchParams.has('err')) { u.searchParams.delete('ok'); u.searchParams.delete('err'); history.replaceState(null, '', u.pathname + (u.search || '')); }

  // Ask before actions that cannot be undone.
  document.addEventListener('submit', function (ev) {
    var b = ev.submitter, msg = (b && b.dataset.confirm) || ev.target.dataset.confirm;
    if (msg && !confirm(msg)) ev.preventDefault();
  }, true);

  // Small explanations that follow the pointer over chart marks.
  var tip = null;
  document.addEventListener('mousemove', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-tip]');
    if (!t) { if (tip) tip.hidden = true; return; }
    if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; document.body.appendChild(tip); }
    tip.textContent = t.dataset.tip; tip.hidden = false;
    var w = tip.offsetWidth, x = Math.min(window.innerWidth - w - 8, Math.max(8, ev.clientX + 14)), y = ev.clientY + 18;
    if (y + tip.offsetHeight > window.innerHeight - 8) y = ev.clientY - tip.offsetHeight - 10;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });

  // Fields meant to be copied select themselves when clicked.
  document.querySelectorAll('[data-select]').forEach(function (i) { i.addEventListener('focus', function () { i.select(); }); });

  // Questionnaires: progress bar, and a draft kept only in this browser tab until the answers are sent.
  var form = document.querySelector('form.qform');
  if (!form) return;
  var key = 'draft:' + form.dataset.draft, bar = form.querySelector('.qprogress i'), label = form.querySelector('.qprogress span');
  var fields = function () { return form.querySelectorAll('input[name^=q_],textarea[name^=q_]'); };
  function answered(box) { return [].some.call(box.querySelectorAll('input,textarea'), function (i) { return i.type === 'radio' || i.type === 'checkbox' ? i.checked : i.value.trim() !== ''; }); }
  function progress() {
    var req = form.querySelectorAll('[data-req]'), n = [].filter.call(req, answered).length;
    bar.style.width = (req.length ? (100 * n) / req.length : 100) + '%';
    label.textContent = n + ' di ' + req.length + ' risposte';
  }
  function save() {
    var d = {};
    fields().forEach(function (i) { if (i.type === 'radio' || i.type === 'checkbox') { if (i.checked) (d[i.name] = d[i.name] || []).push(i.value); } else if (i.value) d[i.name] = i.value; });
    try { sessionStorage.setItem(key, JSON.stringify(d)); } catch (e) {}
  }
  try {
    var d = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (d && ![].some.call(form.querySelectorAll('[data-req]'), answered)) fields().forEach(function (i) {
      if (!(i.name in d)) return;
      if (i.type === 'radio' || i.type === 'checkbox') i.checked = d[i.name].indexOf(i.value) >= 0; else i.value = d[i.name];
    });
  } catch (e) {}
  form.addEventListener('change', function () { progress(); save(); });
  form.addEventListener('input', progress);
  form.addEventListener('submit', function () { try { sessionStorage.removeItem(key); } catch (e) {} });
  progress();
  var bad = form.querySelector('.bad'); if (bad) bad.scrollIntoView({ block: 'center' });
})();
