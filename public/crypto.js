// Encrypts the email inside the browser with the University machine's public key.
// The email field has no "name" attribute, so the readable address is never sent to the web server.
(function () {
  function b64ToBuf(b64) { var s = atob(b64), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a.buffer; }
  function bufToB64(buf) { var a = new Uint8Array(buf), s = ''; for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); }
  document.querySelectorAll('form[data-encrypt]').forEach(function (form) {
    var input = form.querySelector('[data-email]'), out = form.querySelector('input[name=email_blob]'), done = false;
    form.addEventListener('submit', function (ev) {
      if (done) return;
      ev.preventDefault();
      var email = input.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) { alert('Indirizzo email non valido.'); return; }
      crypto.subtle.importKey('spki', b64ToBuf(form.dataset.encrypt), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
        .then(function (key) { return crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(email)); })
        .then(function (ct) { out.value = bufToB64(ct); done = true; form.submit(); })
        .catch(function () { alert('Il tuo browser non riesce a cifrare l\'email. Aggiorna il browser e riprova.'); });
    });
  });
})();
