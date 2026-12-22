import { useEffect, useRef } from "react";
import { motionEnabled } from "../island/motion";
import land from "../art/land.png";

// 低分辨率陆地蒙版来自 Natural Earth 1:110m Land。只在初始化时取样，逐帧投影可见半球。
type Dot = { x: number; y: number; z: number };
async function globePoints() {
  const atlas = new Image();
  atlas.src = land;
  await atlas.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 360;
  canvas.height = 180;
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  ctx.drawImage(atlas, 0, 0);
  const map = ctx.getImageData(0, 0, 360, 180).data;
  const points: Dot[] = [];
  const rad = Math.PI / 180;
  for (let lat = -85; lat < 85; lat += 2.15) {
    const r = Math.cos(lat * rad);
    for (let lon = -180; lon < 180; lon += 2.15 / r) {
      if (!map[(Math.floor(90 - lat) * 360 + Math.floor(lon + 180)) * 4]) continue;
      points.push({ x: r * Math.sin(lon * rad), y: -Math.sin(lat * rad), z: r * Math.cos(lon * rad) });
    }
  }
  return points;
}

let dots: Promise<Dot[]> | undefined;

export function Globe() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const parent = el.closest("button")!;
    const motion = window.matchMedia?.("(prefers-reduced-motion: no-preference)");
    let visible = false,
      disposed = false,
      handle = 0,
      last = 0,
      angle = -1.68,
      targetX = 0,
      targetY = 0,
      shift = 0,
      tilt = 0.2;
    let points: Dot[] = [];
    function draw() {
      const c = Math.cos(angle + shift),
        s = Math.sin(angle + shift),
        a = Math.cos(tilt),
        b = Math.sin(tilt);
      ctx!.clearRect(0, 0, 320, 320);
      ctx!.fillStyle = "#98faff";
      for (const p of points) {
        const z = p.z * c - p.x * s;
        const front = z * a - p.y * b;
        if (front <= 0) continue;
        const x = p.x * c + p.z * s,
          y = p.y * a + z * b;
        const size = 1.6 + front * 1.9;
        ctx!.globalAlpha = 0.4 + 0.56 * front;
        ctx!.fillRect(159 + x * 156, 159 + y * 156, size, size);
      }
    }
    function tick(now: number) {
      handle = 0;
      if (now - last > 48) {
        angle += Math.min(now - last, 100) * 0.00021;
        shift += (targetX - shift) * 0.26;
        tilt += (0.2 + targetY - tilt) * 0.26;
        draw();
        last = now;
      }
      handle = requestAnimationFrame(tick);
    }
    function sync() {
      cancelAnimationFrame(handle);
      if (!visible || document.hidden || !points.length || disposed) return;
      if (!motion?.matches || !motionEnabled() || document.documentElement.dataset.motion === "standard") {
        shift = 0;
        tilt = 0.2;
        draw();
        return;
      }
      last = performance.now();
      draw();
      handle = requestAnimationFrame(tick);
    }
    function aim(e: PointerEvent) {
      if (!motion?.matches || e.pointerType === "touch") return;
      const b = parent.getBoundingClientRect();
      targetX = ((e.clientX - b.left) / b.width - 0.5) * 1.75;
      targetY = ((e.clientY - b.top) / b.height - 0.5) * 0.7;
    }
    function reset() {
      targetX = 0;
      targetY = 0;
    }
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            sync();
          });
    if (observer) observer.observe(el);
    else visible = true;
    void (dots ??= globePoints())
      .then((data) => {
        points = data;
        sync();
      })
      .catch(() => {
        dots = undefined;
      });
    parent.addEventListener("pointermove", aim);
    parent.addEventListener("pointerleave", reset);
    motion?.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("personal-motion", sync);
    return () => {
      disposed = true;
      cancelAnimationFrame(handle);
      observer?.disconnect();
      parent.removeEventListener("pointermove", aim);
      parent.removeEventListener("pointerleave", reset);
      motion?.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("personal-motion", sync);
    };
  }, []);
  return <canvas ref={ref} width={320} height={320} className="terra" aria-hidden="true" />;
}
