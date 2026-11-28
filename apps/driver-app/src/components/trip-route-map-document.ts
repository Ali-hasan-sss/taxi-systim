/** خريطة مسار رحلة: WebView + Leaflet + OpenStreetMap. */
export function tripRouteMapDocument(): string {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { margin: 0; height: 100%; background: #e8f0f7; }
    .leaflet-control-attribution { font-size: 10px !important; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    const map = L.map("map", { zoomControl: true, attributionControl: true }).setView([34.8894, 35.8866], 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap"
    }).addTo(map);
    let line = null;
    let startMarker = null;
    let endMarker = null;

    function clearPath() {
      if (line) { map.removeLayer(line); line = null; }
      if (startMarker) { map.removeLayer(startMarker); startMarker = null; }
      if (endMarker) { map.removeLayer(endMarker); endMarker = null; }
    }

    function setPath(points) {
      clearPath();
      if (!Array.isArray(points) || points.length === 0) return;
      const latLngs = points
        .map(function (p) { return [Number(p.lat), Number(p.lng)]; })
        .filter(function (p) { return Number.isFinite(p[0]) && Number.isFinite(p[1]); });
      if (latLngs.length === 0) return;
      if (latLngs.length === 1) {
        startMarker = L.circleMarker(latLngs[0], {
          radius: 8, color: "#047857", fillColor: "#10b981", fillOpacity: 1, weight: 2
        }).bindTooltip("بداية الرحلة", { direction: "top" }).addTo(map);
        map.setView(latLngs[0], 16);
        return;
      }
      line = L.polyline(latLngs, { color: "#1d4ed8", weight: 4, opacity: 0.92 }).addTo(map);
      startMarker = L.circleMarker(latLngs[0], {
        radius: 8, color: "#047857", fillColor: "#10b981", fillOpacity: 1, weight: 2
      }).bindTooltip("بداية الرحلة", { direction: "top" }).addTo(map);
      endMarker = L.circleMarker(latLngs[latLngs.length - 1], {
        radius: 8, color: "#b91c1c", fillColor: "#ef4444", fillOpacity: 1, weight: 2
      }).bindTooltip("نهاية الرحلة", { direction: "top" }).addTo(map);
      map.fitBounds(line.getBounds(), { padding: [28, 28] });
      setTimeout(function () { map.invalidateSize(); }, 120);
    }

    function handleMessage(raw) {
      try {
        var msg = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!msg || msg.type !== "setPath") return;
        setPath(msg.points || []);
      } catch (e) {}
    }

    document.addEventListener("message", function (e) { handleMessage(e.data); });
    window.addEventListener("message", function (e) { handleMessage(e.data); });

    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: "ready" }));
    }
  </script>
</body>
</html>`;
}
