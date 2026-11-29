/** خريطة مسار رحلة: WebView + Leaflet + OpenStreetMap — رسم المسار مباشرة على الخريطة الحقيقية. */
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
    let lastLen = 0;

    function clearPath() {
      if (line) { map.removeLayer(line); line = null; }
      if (startMarker) { map.removeLayer(startMarker); startMarker = null; }
      if (endMarker) { map.removeLayer(endMarker); endMarker = null; }
      lastLen = 0;
    }

    function toLatLngs(points) {
      if (!Array.isArray(points)) return [];
      return points
        .map(function (p) { return [Number(p.lat), Number(p.lng)]; })
        .filter(function (p) { return Number.isFinite(p[0]) && Number.isFinite(p[1]); });
    }

    function setPath(points) {
      var latLngs = toLatLngs(points);
      if (latLngs.length === 0) {
        clearPath();
        return;
      }

      // تحديث تدريجي على نفس الخط بدل إعادة الرسم بالكامل عند كل نقطة
      if (line && lastLen > 0 && latLngs.length >= lastLen) {
        line.setLatLngs(latLngs);
        if (endMarker) {
          endMarker.setLatLng(latLngs[latLngs.length - 1]);
        } else if (latLngs.length > 1) {
          endMarker = L.circleMarker(latLngs[latLngs.length - 1], {
            radius: 8, color: "#b91c1c", fillColor: "#ef4444", fillOpacity: 1, weight: 2
          }).bindTooltip("الموقع الحالي", { direction: "top" }).addTo(map);
        }
        if (!startMarker) {
          startMarker = L.circleMarker(latLngs[0], {
            radius: 8, color: "#047857", fillColor: "#10b981", fillOpacity: 1, weight: 2
          }).bindTooltip("بداية الرحلة", { direction: "top" }).addTo(map);
        }
        lastLen = latLngs.length;
        if (latLngs.length <= 3 || latLngs.length % 4 === 0) {
          map.fitBounds(line.getBounds(), { padding: [28, 28], maxZoom: 17 });
        } else {
          map.panTo(latLngs[latLngs.length - 1], { animate: true });
        }
        return;
      }

      clearPath();
      if (latLngs.length === 1) {
        startMarker = L.circleMarker(latLngs[0], {
          radius: 8, color: "#047857", fillColor: "#10b981", fillOpacity: 1, weight: 2
        }).bindTooltip("بداية الرحلة", { direction: "top" }).addTo(map);
        map.setView(latLngs[0], 16);
        lastLen = 1;
        return;
      }
      line = L.polyline(latLngs, { color: "#1d4ed8", weight: 4, opacity: 0.92 }).addTo(map);
      startMarker = L.circleMarker(latLngs[0], {
        radius: 8, color: "#047857", fillColor: "#10b981", fillOpacity: 1, weight: 2
      }).bindTooltip("بداية الرحلة", { direction: "top" }).addTo(map);
      endMarker = L.circleMarker(latLngs[latLngs.length - 1], {
        radius: 8, color: "#b91c1c", fillColor: "#ef4444", fillOpacity: 1, weight: 2
      }).bindTooltip("الموقع الحالي", { direction: "top" }).addTo(map);
      map.fitBounds(line.getBounds(), { padding: [28, 28], maxZoom: 17 });
      lastLen = latLngs.length;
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
