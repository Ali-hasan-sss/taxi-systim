/** خريطة مجانية بنمط FlyVan: WebView + بلاطات OpenStreetMap بدون Google Maps / Leaflet. */
export function driversDistributionMapDocument(tileTemplate: string): string {
  const tiles = JSON.stringify(tileTemplate);
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <style>
    html, body, #map { margin: 0; height: 100%; background: #d7ebf8; overflow: hidden; touch-action: none; }
    #map { position: relative; }
    #stage { position: absolute; inset: 0; }
    .tile { position: absolute; inset: 0; }
    .tile img { position: absolute; width: 256px; height: 256px; pointer-events: none; }
    .pins { position: absolute; inset: 0; }
    .bubble {
      position: absolute; transform: translate(-50%, -50%);
      max-width: 160px; padding: 6px 10px; border-radius: 14px; border: 2px solid;
      font: 800 12px system-ui, "Segoe UI", sans-serif; white-space: nowrap;
      overflow: hidden; text-overflow: ellipsis;
      box-shadow: 0 2px 8px rgba(0,0,0,.18); pointer-events: auto;
      background: #dcfce7; border-color: #22c55e; color: #14532d;
      appearance: none; -webkit-appearance: none;
    }
    .bubble.busy { background: #ffedd5; border-color: #ea580c; color: #9a3412; }
    .bubble.selected { border-width: 3px; border-color: #ea580c; transform: translate(-50%, -50%) scale(1.08); }
    .tools { position: absolute; top: 12px; left: 12px; display: flex; flex-direction: column; gap: 8px; z-index: 5; }
    .tools button {
      width: 44px; height: 44px; border: 0; border-radius: 14px; background: #fff; color: #1c1917;
      font-size: 22px; box-shadow: 0 8px 24px rgba(28,25,23,.16);
    }
    .credit {
      position: absolute; right: 10px; bottom: 10px; margin: 0; z-index: 5;
      padding: 4px 8px; border-radius: 8px; background: rgba(255,255,255,.86);
      color: #64748b; font: 11px system-ui, "Segoe UI", sans-serif;
    }
  </style>
</head>
<body>
  <div id="map">
    <div id="stage">
      <div class="tile" id="tiles"></div>
      <div class="pins" id="pins"></div>
    </div>
    <div class="tools">
      <button type="button" id="zoom-in" aria-label="تكبير">+</button>
      <button type="button" id="zoom-out" aria-label="تصغير">−</button>
    </div>
    <p class="credit">© OpenStreetMap</p>
  </div>
  <script>
    const TILE = ${tiles};
    const state = { lat: 34.8894, lng: 35.8866, zoom: 10 };
    const map = document.getElementById("map");
    const tiles = document.getElementById("tiles");
    const pins = document.getElementById("pins");
    const tileNodes = new Map();
    let drivers = [];
    let hitTargets = [];
    let gesture = null;
    let frame = 0;
    let initialFitDone = false;

    function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }

    function project(lat, lng, zoom) {
      const scale = 256 * 2 ** zoom;
      const x = ((lng + 180) / 360) * scale;
      const sine = Math.sin((lat * Math.PI) / 180);
      const y = (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * scale;
      return { x, y };
    }

    function unproject(x, y, zoom) {
      const scale = 256 * 2 ** zoom;
      const lng = (x / scale) * 360 - 180;
      const north = Math.PI - (2 * Math.PI * y) / scale;
      const lat = (180 / Math.PI) * Math.atan(Math.sinh(north));
      return { lat, lng };
    }

    function size() {
      return { width: map.clientWidth || 360, height: map.clientHeight || 640 };
    }

    function requestDraw() {
      if (frame) return;
      frame = requestAnimationFrame(function () { frame = 0; draw(); });
    }

    function escapeHtml(text) {
      return String(text || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function post(type, payload) {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: type, payload: payload || {} }));
      }
    }

    function fit(points) {
      if (!points.length) return;
      if (points.length === 1) {
        state.lat = points[0].lat;
        state.lng = points[0].lng;
        state.zoom = 14;
        return;
      }
      let minLat = points[0].lat, maxLat = points[0].lat, minLng = points[0].lng, maxLng = points[0].lng;
      for (let i = 1; i < points.length; i++) {
        minLat = Math.min(minLat, points[i].lat);
        maxLat = Math.max(maxLat, points[i].lat);
        minLng = Math.min(minLng, points[i].lng);
        maxLng = Math.max(maxLng, points[i].lng);
      }
      const box = size();
      const pad = 72;
      for (let zoom = 16; zoom >= 3; zoom--) {
        const a = project(minLat, minLng, zoom);
        const b = project(maxLat, maxLng, zoom);
        if (Math.abs(b.x - a.x) <= box.width - pad * 2 && Math.abs(b.y - a.y) <= box.height - pad * 2) {
          state.zoom = zoom;
          break;
        }
        state.zoom = zoom;
      }
      state.lat = (minLat + maxLat) / 2;
      state.lng = (minLng + maxLng) / 2;
    }

    function draw() {
      const box = size();
      const tileZ = clamp(Math.round(state.zoom), 1, 19);
      const scale = 2 ** (state.zoom - tileZ);
      const center = project(state.lat, state.lng, tileZ);
      const left = center.x - box.width / (2 * scale);
      const top = center.y - box.height / (2 * scale);
      const worldWidth = box.width / scale;
      const worldHeight = box.height / scale;
      const tileCount = 2 ** tileZ;
      const x0 = Math.floor(left / 256);
      const y0 = Math.floor(top / 256);
      const x1 = Math.floor((left + worldWidth) / 256);
      const y1 = Math.floor((top + worldHeight) / 256);
      const needed = new Set();
      const tileSize = 256 * scale;
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          if (y < 0 || y >= tileCount) continue;
          const wrapped = ((x % tileCount) + tileCount) % tileCount;
          const key = tileZ + "/" + wrapped + "/" + y;
          needed.add(key);
          let image = tileNodes.get(key);
          if (!image) {
            image = document.createElement("img");
            image.alt = "";
            image.draggable = false;
            image.src = TILE.replace("{z}", String(tileZ)).replace("{x}", String(wrapped)).replace("{y}", String(y));
            tiles.appendChild(image);
            tileNodes.set(key, image);
          }
          image.style.width = tileSize + "px";
          image.style.height = tileSize + "px";
          image.style.left = ((x * 256 - left) * scale) + "px";
          image.style.top = ((y * 256 - top) * scale) + "px";
        }
      }
      for (const [key, image] of Array.from(tileNodes.entries())) {
        if (!needed.has(key)) {
          image.remove();
          tileNodes.delete(key);
        }
      }

      pins.innerHTML = "";
      hitTargets = [];
      for (const driver of drivers) {
        const point = project(driver.lat, driver.lng, tileZ);
        const x = (point.x - left) * scale;
        const y = (point.y - top) * scale;
        const el = document.createElement("button");
        el.type = "button";
        el.className = "bubble" + (driver.isBusy ? " busy" : "") + (driver.selected ? " selected" : "");
        el.textContent = driver.fullName || "سائق";
        el.style.left = x + "px";
        el.style.top = y + "px";
        el.setAttribute("data-id", driver.driverId);
        el.addEventListener("click", function (event) {
          event.preventDefault();
          event.stopPropagation();
          post("select", { driverId: driver.driverId });
        });
        pins.appendChild(el);
        hitTargets.push({ driverId: driver.driverId, x: x, y: y });
      }
    }

    window.setDrivers = function setDrivers(nextDrivers, opts) {
      drivers = Array.isArray(nextDrivers) ? nextDrivers : [];
      if (opts && opts.fit && drivers.length && !initialFitDone) {
        initialFitDone = true;
        fit(drivers.map(function (d) { return { lat: d.lat, lng: d.lng }; }));
      }
      requestDraw();
      post("ready", { count: drivers.length });
    };

    window.focusDriver = function focusDriver(driverId) {
      const driver = drivers.find(function (d) { return d.driverId === driverId; });
      if (!driver) return;
      state.lat = driver.lat;
      state.lng = driver.lng;
      state.zoom = Math.max(state.zoom, 14);
      requestDraw();
    };

    function touchesOf(list) {
      return Array.from(list, function (touch) { return { x: touch.clientX, y: touch.clientY }; });
    }

    map.addEventListener("touchstart", function (event) {
      if (event.target.closest(".tools") || event.target.closest(".bubble")) return;
      event.preventDefault();
      const points = touchesOf(event.touches);
      if (points.length === 1) {
        gesture = { kind: "drag", x: points[0].x, y: points[0].y, lat: state.lat, lng: state.lng, moved: 0 };
      } else if (points.length >= 2) {
        const dx = points[1].x - points[0].x;
        const dy = points[1].y - points[0].y;
        gesture = {
          kind: "pinch",
          distance: Math.hypot(dx, dy),
          zoom: state.zoom,
          lat: state.lat,
          lng: state.lng,
          midX: (points[0].x + points[1].x) / 2,
          midY: (points[0].y + points[1].y) / 2
        };
      }
    }, { passive: false });

    map.addEventListener("touchmove", function (event) {
      if (!gesture) return;
      event.preventDefault();
      const points = touchesOf(event.touches);
      if (gesture.kind === "drag" && points.length === 1) {
        const box = size();
        const dx = points[0].x - gesture.x;
        const dy = points[0].y - gesture.y;
        gesture.moved = Math.max(gesture.moved, Math.hypot(dx, dy));
        const center = project(gesture.lat, gesture.lng, state.zoom);
        const next = unproject(center.x - dx, center.y - dy, state.zoom);
        state.lat = next.lat;
        state.lng = next.lng;
        requestDraw();
      } else if (gesture.kind === "pinch" && points.length >= 2) {
        const dx = points[1].x - points[0].x;
        const dy = points[1].y - points[0].y;
        const distance = Math.hypot(dx, dy);
        if (gesture.distance > 0) {
          state.zoom = clamp(gesture.zoom + Math.log2(distance / gesture.distance), 3, 19);
          requestDraw();
        }
      }
    }, { passive: false });

    map.addEventListener("touchend", function () { gesture = null; });
    map.addEventListener("touchcancel", function () { gesture = null; });

    document.getElementById("zoom-in").addEventListener("click", function () {
      state.zoom = clamp(state.zoom + 1, 3, 19);
      requestDraw();
    });
    document.getElementById("zoom-out").addEventListener("click", function () {
      state.zoom = clamp(state.zoom - 1, 3, 19);
      requestDraw();
    });

    window.addEventListener("resize", requestDraw);
    requestDraw();
    post("boot", {});
  </script>
</body>
</html>`;
}
