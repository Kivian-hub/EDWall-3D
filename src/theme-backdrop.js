import { landscapeLayers } from './theme-landscapes.js';

// Paint only the scene background, once per theme change. Keep the middle clear.
export function paintBackdrop(ctx, id, tone) {
  const light = tone === 'light';
  const layers = landscapeLayers(id, tone);
  ctx.save();
  ctx.scale(ctx.canvas.width / 1024, ctx.canvas.height / 768);
  if (layers) {
    ctx.scale(1024 / 200, 768 / 92);
    for (const [path, start, end, axis] of layers) {
      const fill = ctx.createLinearGradient(...axis);
      fill.addColorStop(0, start);
      fill.addColorStop(1, end);
      ctx.fillStyle = fill;
      ctx.fill(new Path2D(path));
    }
  } else if (id === 'matrix') {
    ctx.font = 'bold 15px Consolas, monospace';
    for (let i = 0; i < 62; i++) {
      const end = (i * 137 + i * i * 31) % 440 + 98;
      const strength = .06 + .42 * Math.pow(Math.abs(i / 31 - 1), 2);
      for (let j = 0; j < 26; j++) {
        ctx.fillStyle = light ? '#006d39' : (j ? '#38e979' : '#bbffcf');
        ctx.globalAlpha = strength * (1 - j / 26) * (j ? .7 : 1);
        ctx.fillText('10+:0>17'[(i * 3 + j * j + j * i) % 8], i * 17, end - j * 18);
      }
    }
  } else if (id === 'fallout') {
    ctx.fillStyle = light ? '#8547150c' : '#0a060419';
    for (let y = 0; y < 768; y += 5) ctx.fillRect(0, y, 1024, 1);
    ctx.fillStyle = light ? '#8a471b99' : '#ffc14e77';
    for (const edge of [14, 1010]) {
      const sign = edge === 14 ? 1 : -1;
      for (let y = 96; y <= 672; y += 12) {
        ctx.fillRect(edge, y, sign * (y % 96 ? 5 : 15), 2);
      }
    }
    for (let i = 0; i < 11; i++) ctx.fillRect(26 + i * 21, 705, 16, 7);
    ctx.fillRect(26, 718, 230, 2);
  } else if (id === 'pixel8' || id === 'pixel16') {
    const coarse = id === 'pixel8';
    const step = coarse ? 22 : 9;
    ctx.fillStyle = light ? '#fffef0' : '#ffebb499';
    for (let i = 0; i < 51; i++) {
      const x = (i * 157) % 1024, y = (i * i * 23 + 14) % 560;
      if (x > 230 && x < 794 && y > 163) continue;
      const s = coarse ? 4 : 2;
      ctx.fillRect(x, y, s, s);
      if (i % 5 === 0) {
        ctx.fillRect(x - s, y, s * 3, s);
        ctx.fillRect(x, y - s, s, s * 3);
      }
    }
    const ridges = light
      ? (coarse ? ['#70c5cc', '#3885ad', '#194c76'] : ['#56bbbe', '#348e95', '#125877'])
      : (coarse ? ['#1c6576', '#103953', '#07172f'] : ['#2e86a2', '#17577d', '#073850']);
    ridges.forEach((color, layer) => {
      ctx.fillStyle = color;
      for (let x = 0; x < 1024; x += step) {
        const peak = Math.abs(x / 512 - 1) ** 3;
        const wave = Math.sin(x / 58 + layer * 2) + .46 * Math.cos(x / 24 + layer);
        const h = 86 - layer * 20 + (22 + peak * 65) * wave + 108 * peak;
        const y = 768 - Math.round(h / step) * step;
        ctx.fillRect(x, y, step, 768 - y);
        if (!coarse) {
          ctx.fillStyle = ['#70c3cf', '#249797', '#0d6f73'][layer];
          ctx.fillRect(x, y, step, 5);
          ctx.fillStyle = color;
        }
      }
    });
  } else if (id === 'xp') {
    ctx.translate(0, 42);
    ctx.fillStyle = light ? '#518b37' : '#1a4937';
    ctx.fill(new Path2D('M0 722Q765 497 1024 658V768H0Z'));
    const hill = ctx.createLinearGradient(60, 595, 130, 760);
    hill.addColorStop(0, light ? '#a6cd47' : '#407442');
    hill.addColorStop(1, light ? '#387d26' : '#0d3227');
    ctx.fillStyle = hill;
    ctx.fill(new Path2D('M0 619Q240 553 980 768H0Z'));
  }
  ctx.restore();
}
