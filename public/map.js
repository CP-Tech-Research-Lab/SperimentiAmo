// Map of the universities in the network. Circles grow with the number of matching participants.
(function () {
  var el = document.getElementById('map'); if (!el || !window.L) return;
  var pts = JSON.parse(el.dataset.points), max = Math.max.apply(null, pts.map(function (p) { return p.total; }).concat([1]));
  var map = L.map(el, { scrollWheelZoom: false }).setView([51.5, 9], 4);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 8, attribution: '&copy; OpenStreetMap' }).addTo(map);
  pts.forEach(function (p) {
    L.circleMarker([p.lat, p.lon], { radius: 8 + 22 * Math.sqrt(p.match / max), color: p.home ? '#e4572e' : '#0b4f8a', weight: 2, fillOpacity: 0.45 })
      .addTo(map).bindTooltip('<b>' + p.name + '</b><br>' + p.match + ' su ' + p.total + ' iscritti', { direction: 'top' });
    L.marker([p.lat, p.lon], { interactive: false, icon: L.divIcon({ className: 'maplabel', html: String(p.match), iconSize: [40, 20] }) }).addTo(map);
  });
})();
