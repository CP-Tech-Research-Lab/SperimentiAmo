// Encrypts the email inside the browser with the University machine's public key.
// The email field has no "name" attribute, so the readable address is never sent to the web server.
(function () {
  function b64ToBuf(b64) { var s = atob(b64), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a.buffer; }
  function bufToB64(buf) { var a = new Uint8Array(buf), s = ''; for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); }
  document.querySelectorAll('form[data-encrypt]').forEach(function (form) {
    var input = form.querySelector('[data-email]'), out = form.querySelector('input[name=email_blob]'), box = form.querySelector('.formerror'), done = false;
    var btn = form.querySelector('button:not([type=button])');
    function fail(msg) { if (box) { box.textContent = msg; box.classList.add('on'); box.scrollIntoView({ block: 'center' }); } else alert(msg); if (btn) btn.disabled = false; }
    form.addEventListener('submit', function (ev) {
      if (done) return;
      ev.preventDefault();
      if (box) box.classList.remove('on');
      var email = input.value.trim().toLowerCase(), pw = form.querySelector('[name=password]'), pw2 = form.querySelector('[name=password2]');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return fail('Indirizzo email non valido.');
      if (pw && pw2 && pw.value !== pw2.value) return fail('Le due password non coincidono.');
      if (btn) btn.disabled = true;
      crypto.subtle.importKey('spki', b64ToBuf(form.dataset.encrypt), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
        .then(function (key) { return crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(email)); })
        .then(function (ct) {
          out.value = bufToB64(ct);
          if (!('ajax' in form.dataset)) { done = true; form.submit(); return; }
          // Sent in the background: if the server refuses (for example the code is taken), nothing typed is lost.
          return fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)), headers: { 'X-Fetch': '1' } })
            .then(function (r) { return r.json(); })
            .then(function (j) { if (j.redirect) location.href = j.redirect; else fail(j.error || 'Si è verificato un errore. Riprova.'); });
        })
        .catch(function () { fail('Non è stato possibile completare l\'operazione. Controlla la connessione e riprova.'); });
    });
  });
})();
