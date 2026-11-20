/* Offline, perspective ball-and-stick viewer. Coordinates and van der Waals radii are in ångström. */
(() => {
  'use strict';

  const materials = {
    C: { color: [145, 151, 158], ball: 0.49, space: 1.7, metal: 0.9 },
    H: { color: [236, 230, 216], ball: 0.29, space: 1.2, metal: 0.38 },
    O: { color: [239, 77, 60], ball: 0.48, space: 1.52, metal: 0.56 },
    N: { color: [130, 140, 244], ball: 0.49, space: 1.55, metal: 0.65 },
    Cl: { color: [119, 211, 123], ball: 0.61, space: 1.75, metal: 0.55 },
    F: { color: [135, 219, 175], ball: 0.44, space: 1.47, metal: 0.52 },
    S: { color: [236, 190, 58], ball: 0.6, space: 1.8, metal: 0.64 },
    P: { color: [234, 147, 71], ball: 0.6, space: 1.8, metal: 0.59 },
    Br: { color: [176, 90, 68], ball: 0.65, space: 1.85, metal: 0.59 },
    I: { color: [164, 119, 209], ball: 0.72, space: 1.98, metal: 0.65 },
  };
  const generic = {
    color: [144, 187, 202],
    ball: 0.52,
    space: 1.75,
    metal: 0.6,
  };
  const spriteCache = new Map();
  const initialPitch = -0.33;
  const initialYaw = 0.19;
  const compositionTilt = -0.29;
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (v) => {
    const n = Math.hypot(...v);
    return n > 1e-9 ? v.map((c) => c / n) : [0, 0, 0];
  };
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];

  // Sample a studio lighting environment once per element. Specular highlights
  // stay fixed relative to the camera when atomic positions rotate.
  function sphereSprite(material) {
    if (spriteCache.has(material)) return spriteCache.get(material);
    const size = 176,
      half = size / 2 - 1;
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = size;
    const ctx = sprite.getContext('2d');
    const pixels = ctx.createImageData(size, size);
    const base = material.color,
      metal = material.metal;
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const x = (i + 0.5 - size / 2) / half,
          y = (size / 2 - j - 0.5) / half;
        const distance = Math.hypot(x, y);
        if (distance > 1 + 0.45 / half) continue;
        const z = Math.sqrt(Math.max(0, 1 - distance * distance));
        const key = Math.max(0, -0.49 * x + 0.73 * y + 0.47 * z);
        const fill = Math.max(0, 0.76 * x + 0.18 * y + 0.46 * z);
        const reflectionX = 2 * z * x,
          reflectionY = 2 * z * y,
          reflectionZ = 2 * z * z - 1;
        const panelA =
          Math.exp(-((reflectionX + 0.47) ** 2 / 0.052 + (reflectionY - 0.68) ** 2 / 0.023)) *
          Math.max(0, reflectionZ + 0.42);
        const panelB =
          Math.exp(-((reflectionX - 0.85) ** 2 / 0.021 + (reflectionY - 0.16) ** 2 / 0.305)) *
          Math.max(0, 0.91 + reflectionZ);
        const sky = Math.max(0, reflectionY) * Math.max(0, reflectionY);
        const rim = (1 - z) ** 2;
        const underLight = Math.max(0, -0.3 * x - 0.85 * y - 0.3 * z) * rim;
        const exposure = 0.18 + 0.76 * key + 0.24 * fill + metal * 0.13 * sky;
        const p = (j * size + i) * 4;
        for (let c = 0; c < 3; c++) {
          const highlight = (98 + metal * 60) * panelA * [1, 0.99, 0.95][c];
          const strip = 78 * metal * panelB * [0.78, 0.88, 1.0][c];
          const edge = 36 * rim * [0.7, 0.84, 1.0][c] + 32 * underLight * [1.0, 0.7, 0.47][c];
          pixels.data[p + c] = Math.min(255, base[c] * exposure + highlight + strip + edge);
        }
        pixels.data[p + 3] = 255 * clamp((1 - distance) * half + 0.5, 0, 1);
      }
    ctx.putImageData(pixels, 0, 0);
    spriteCache.set(material, sprite);
    return sprite;
  }

  // The two principal axes frame planar molecules face-on, regardless of the
  // arbitrary orientation chosen by the conformer generator.
  function prepare(record) {
    if (!record || !Array.isArray(record.atoms)) return { atoms: [], bonds: [], reach: 1 };
    if (
      !record.atoms.length ||
      record.atoms.some((a) => !a || ![a.x, a.y, a.z].every(Number.isFinite))
    ) {
      return { atoms: [], bonds: [], reach: 1 };
    }
    const heavy = record.atoms.filter((a) => a.e !== 'H');
    const anchors = heavy.length ? heavy : record.atoms;
    const center = ['x', 'y', 'z'].map((k) => anchors.reduce((s, a) => s + a[k], 0) / anchors.length);
    const centered = record.atoms.map((a) => [a.x - center[0], a.y - center[1], a.z - center[2]]);
    const positions = centered.filter((_, i) => !heavy.length || record.atoms[i].e !== 'H');
    const moment = (v) =>
      positions.reduce(
        (sum, p) => {
          const weight = dot(p, v);
          for (let k = 0; k < 3; k++) sum[k] += weight * p[k];
          return sum;
        },
        [0, 0, 0],
      );
    // Seed from the farthest atom so the vector cannot start orthogonal to a linear molecule.
    let axis = positions.reduce((a, p) => (dot(p, p) > dot(a, a) ? p : a), [0, 0, 0]);
    axis = dot(axis, axis) > 1e-9 ? unit(axis) : [1, 0, 0];
    for (let i = 0; i < 18; i++) {
      const next = moment(axis);
      if (dot(next, next) < 1e-12) break;
      axis = unit(next);
    }
    const firstOuter = positions.find((p) => Math.abs(dot(p, axis)) > 0.6);
    if (firstOuter && dot(firstOuter, axis) > 0) axis = axis.map((x) => -x);
    function orthogonal(v) {
      const d = dot(axis, v);
      return v.map((x, k) => x - d * axis[k]);
    }
    let up = positions.map(orthogonal).reduce((a, p) => (dot(p, p) > dot(a, a) ? p : a), [0, 0, 0]);
    if (dot(up, up) < 1e-8) up = orthogonal(Math.abs(axis[1]) < 0.88 ? [0, 1, 0] : [0, 0, 1]);
    up = unit(up);
    for (let i = 0; i < 14; i++) {
      const next = orthogonal(moment(up));
      if (dot(next, next) < 1e-12) break;
      up = unit(next);
    }
    const forward = unit(cross(axis, up));
    const atoms = centered.map((p, i) => {
      const material = materials[record.atoms[i].e] || generic;
      return {
        x: dot(p, axis),
        y: dot(p, up),
        z: dot(p, forward),
        material,
        sprite: sphereSprite(material),
      };
    });
    const bonds = (record.bonds || []).filter(
      (b) =>
        Array.isArray(b) &&
        Number.isInteger(b[0]) &&
        Number.isInteger(b[1]) &&
        b[0] !== b[1] &&
        atoms[b[0]] &&
        atoms[b[1]],
    );
    const reach = Math.max(1, ...atoms.map((a) => Math.hypot(a.x, a.y, a.z) + a.material.space));
    return { atoms, bonds, reach };
  }

  const rodColors = ['#333a43', '#606973', '#aab0b2', '#dedad0', '#969ba0', '#535b64', '#343c46'];
  function paintRod(ctx, item) {
    const dx = item.bx - item.ax,
      dy = item.by - item.ay,
      d = Math.hypot(dx, dy);
    if (d < 0.12) return;
    // A cylinder's stripe runs along the bond, perpendicular to its width.
    let nx = -dy / d,
      ny = dx / d;
    if (-0.55 * nx - 0.83 * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const cx = (item.ax + item.bx) * 0.5,
      cy = (item.ay + item.by) * 0.5;
    const w = item.w;
    const gradient = ctx.createLinearGradient(
      cx + (nx * w) / 2,
      cy + (ny * w) / 2,
      cx - (nx * w) / 2,
      cy - (ny * w) / 2,
    );
    const stops = [0, 0.11, 0.24, 0.34, 0.5, 0.82, 1];
    stops.forEach((stop, i) => gradient.addColorStop(stop, rodColors[i]));
    ctx.strokeStyle = gradient;
    ctx.lineWidth = w;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(item.ax, item.ay);
    ctx.lineTo(item.bx, item.by);
    ctx.stroke();
  }

  function MoleculeView(canvas) {
    if (!(this instanceof MoleculeView)) return new MoleculeView(canvas);
    const ctx = canvas.getContext('2d');
    let model = { atoms: [], bonds: [], reach: 1 };
    let mode = 'ball',
      pitch = initialPitch,
      yaw = initialYaw,
      zoom = 1,
      fitScale = 1;
    let width = 0,
      height = 0,
      dpr = 1,
      scheduled = 0,
      previousTime = 0;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let spin = !motion.matches,
      visible = true,
      destroyed = false;
    const pointers = new Map();
    canvas.style.touchAction = 'none';

    function project(atom, p, y) {
      const sy = Math.sin(y),
        cy = Math.cos(y),
        sp = Math.sin(p),
        cp = Math.cos(p);
      const x = cy * atom.x + sy * atom.z,
        rotatedZ = -sy * atom.x + cy * atom.z;
      const vertical = cp * atom.y - sp * rotatedZ,
        depth = sp * atom.y + cp * rotatedZ;
      const perspective = (model.reach * 5.5) / (model.reach * 5.5 - depth);
      const ct = Math.cos(compositionTilt),
        st = Math.sin(compositionTilt);
      return {
        x: (ct * x + st * vertical) * perspective,
        y: (st * x - ct * vertical) * perspective,
        z: depth,
        perspective,
      };
    }
    function fit() {
      if (!model.atoms.length || !width || !height) return;
      // Fit the initial frame once; rotating then feels like a fixed camera.
      let horizontal = 0.1,
        vertical = 0.1;
      for (const a of model.atoms) {
        const p = project(a, initialPitch, initialYaw);
        const r = a.material[mode] * p.perspective;
        horizontal = Math.max(horizontal, Math.abs(p.x) + r);
        vertical = Math.max(vertical, Math.abs(p.y) + r);
      }
      fitScale = Math.min((width * 0.443) / horizontal, (height * 0.426) / vertical);
    }
    function resize() {
      const bounds = canvas.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      dpr = Math.min(2.5, window.devicePixelRatio || 1);
      const pixelWidth = Math.round(width * dpr),
        pixelHeight = Math.round(height * dpr);
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      fit();
      requestFrame();
    }
    function addBond(parts, points, bond, scale) {
      const a = points[bond[0]],
        b = points[bond[1]];
      const dx = b.x - a.x,
        dy = b.y - a.y,
        dz = b.z - a.z;
      const distance = Math.hypot(dx, dy);
      if (distance < 0.2) return;
      const order = bond[2],
        multi = order === 2 || order === 3 || order === 1.5;
      const offsets = order === 3 ? [-1, 0, 1] : multi ? [-0.58, 0.58] : [0];
      const left = -dy / distance,
        down = dx / distance;
      const cylinder = Math.max(
        0.8,
        scale * (multi ? 0.092 : 0.145) * (a.perspective + b.perspective) * 0.5,
      );
      const separation = scale * 0.15;
      for (let n = 0; n < offsets.length; n++) {
        const offset = offsets[n] * separation;
        // Short segments interleave in depth with nearby atoms at crossings.
        for (let j = 0; j < 6; j++) {
          if (order === 1.5 && n === 1 && (j === 1 || j === 4)) continue;
          const start = j / 6,
            end = Math.min(1, (j + 1) / 6 + Math.min(0.012, 0.5 / distance));
          parts.push({
            z: a.z + (dz * (start + end)) / 2,
            w: cylinder,
            ax: a.x + dx * start + left * offset,
            ay: a.y + dy * start + down * offset,
            bx: a.x + dx * end + left * offset,
            by: a.y + dy * end + down * offset,
          });
        }
      }
    }

    function draw() {
      if (!ctx || !width || !height) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const scale = fitScale * zoom;
      const points = model.atoms.map((atom) => {
        const p = project(atom, pitch, yaw);
        return {
          x: width / 2 + p.x * scale,
          y: height / 2 + p.y * scale,
          z: p.z,
          perspective: p.perspective,
          r: atom.material[mode] * p.perspective * scale,
          atom,
        };
      });
      const parts = [];
      if (mode === 'ball') for (const bond of model.bonds) addBond(parts, points, bond, scale);
      for (const p of points) {
        // Depth at the visible cap keeps connecting rods beneath the sphere.
        parts.push({ z: p.z + p.atom.material[mode] * 0.9, point: p });
      }
      parts.sort((a, b) => a.z - b.z);
      ctx.imageSmoothingEnabled = true;
      for (const item of parts) {
        if (item.point) {
          const p = item.point;
          ctx.drawImage(p.atom.sprite, p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
        } else paintRod(ctx, item);
      }
    }
    function frame(now) {
      scheduled = 0;
      if (destroyed || document.hidden || !visible) return;
      const elapsed = previousTime ? Math.min(50, now - previousTime) : 0;
      previousTime = now;
      if (spin && !pointers.size) yaw += elapsed * 0.000095;
      draw();
      if (spin && !pointers.size && model.atoms.length) requestFrame();
    }
    function requestFrame() {
      if (!destroyed && !scheduled && visible && !document.hidden)
        scheduled = requestAnimationFrame(frame);
    }
    function zoomBy(factor) {
      if (!Number.isFinite(factor) || factor <= 0) return;
      zoom = clamp(zoom * factor, 0.5, 2.8);
      requestFrame();
    }
    function pointerDistance() {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    }
    function down(e) {
      if (e.button !== 0) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = 'grabbing';
      requestFrame();
    }
    function move(e) {
      if (!pointers.has(e.pointerId)) return;
      const old = pointers.get(e.pointerId);
      const distance = pointers.size === 2 ? pointerDistance() : 0;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        yaw += (e.clientX - old.x) * 0.009;
        pitch = clamp(pitch + (e.clientY - old.y) * 0.009, -Math.PI / 2, Math.PI / 2);
      } else if (pointers.size === 2 && distance > 1) {
        zoomBy(pointerDistance() / distance);
      }
      requestFrame();
    }
    function up(e) {
      pointers.delete(e.pointerId);
      if (!pointers.size) canvas.style.cursor = 'grab';
      previousTime = 0;
      requestFrame();
    }
    function key(e) {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-', 'Home'].includes(e.key))
        return;
      e.preventDefault();
      if (e.key === 'ArrowLeft') yaw -= 0.13;
      if (e.key === 'ArrowRight') yaw += 0.13;
      if (e.key === 'ArrowUp') pitch = clamp(pitch - 0.13, -Math.PI / 2, Math.PI / 2);
      if (e.key === 'ArrowDown') pitch = clamp(pitch + 0.13, -Math.PI / 2, Math.PI / 2);
      if (e.key === '+' || e.key === '=') zoomBy(1.13);
      if (e.key === '-') zoomBy(1 / 1.13);
      if (e.key === 'Home') reset();
      requestFrame();
    }
    function reset() {
      pitch = initialPitch;
      yaw = initialYaw;
      zoom = 1;
      previousTime = 0;
      requestFrame();
    }
    const onVisibility = () => {
      previousTime = 0;
      requestFrame();
    };
    const onMotion = (e) => {
      if (e.matches) spin = false;
      previousTime = 0;
      requestFrame();
    };
    const events = {
      pointerdown: down,
      pointermove: move,
      pointerup: up,
      pointercancel: up,
      lostpointercapture: up,
      keydown: key,
    };
    for (const [name, listener] of Object.entries(events)) canvas.addEventListener(name, listener);
    if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
    if (!canvas.hasAttribute('aria-label')) {
      canvas.setAttribute(
        'aria-label',
        'Interactive molecular model. Drag or use the arrow keys to rotate. Use plus and minus to zoom.',
      );
    }
    canvas.style.cursor = 'grab';
    const observer = window.ResizeObserver ? new ResizeObserver(resize) : null;
    if (observer) observer.observe(canvas);
    else window.addEventListener('resize', resize);
    const inView = window.IntersectionObserver
      ? new IntersectionObserver((entries) => {
          visible = entries[0].isIntersecting;
          onVisibility();
        })
      : null;
    if (inView) inView.observe(canvas);
    document.addEventListener('visibilitychange', onVisibility);
    if (motion.addEventListener) motion.addEventListener('change', onMotion);
    resize();

    this.setModel = (record) => {
      model = prepare(record);
      fit();
      reset();
    };
    this.setMode = (value) => {
      mode = value === 'space' ? 'space' : 'ball';
      fit();
      requestFrame();
    };
    this.setSpin = (value) => {
      spin = Boolean(value);
      previousTime = 0;
      requestFrame();
    };
    this.zoomBy = zoomBy;
    this.reset = reset;
    this.destroy = () => {
      destroyed = true;
      if (scheduled) cancelAnimationFrame(scheduled);
      if (observer) observer.disconnect();
      else window.removeEventListener('resize', resize);
      if (inView) inView.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      if (motion.removeEventListener) motion.removeEventListener('change', onMotion);
      for (const [name, listener] of Object.entries(events)) canvas.removeEventListener(name, listener);
    };
  }
  window.MoleculeView = MoleculeView;
})();
