import { landscapeLayers } from './theme-landscapes.js';

// Small vector illustrations. No fonts, assets or textures are fetched.
function landscape(id, tone) {
  return landscapeLayers(id, tone).map(([path, start, end, [x1, y1, x2, y2]], index) => {
    const key = id + index;
    return `<linearGradient id="${key}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">
      <stop stop-color="${start}"/><stop offset="1" stop-color="${end}"/></linearGradient>
      <path fill="url(#${key})" d="${path}"/>`;
  }).join('');
}

function rain() {
  return Array.from({ length: 23 }, (_, i) => {
    const y = (i * 53 + i * i * 5) % 108;
    const col = Array.from({ length: 10 }, (_, j) => {
      const ch = '0+1:70<>01'[(j + i * 3) % 10];
      const safe = ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch;
      return '<tspan x="' + (i * 9) + '" dy="10" opacity="' + (j + 1) / 10 + '">' + safe + '</tspan>';
    }).join('');
    return '<text y="' + (y - 99) + '" font-family="Consolas,monospace" font-size="10" fill="var(--signal)">' + col + '</text>';
  }).join('');
}

const scenes = {
  macos: tone => landscape('macos', tone) + `<rect x="38" y="23" width="124" height="47" rx="6" fill="var(--paper)" opacity=".95"/>
    <circle cx="47" cy="31" r="3" fill="#ff5d56"/><circle cx="56" cy="31" r="3" fill="#ffbb30"/><circle cx="65" cy="31" r="3" fill="#28c840"/>
    <path d="M74 23V70" stroke="#b7c9db"/><rect x="43" y="40" width="27" height="7" rx="2" fill="#0878ee"/>
    <path stroke="#afc1d4" stroke-width="3" d="M44 53H65M44 61H57M83 34H127M83 42H101M83 50H117"/>`,
  ipados: tone => landscape('ipados', tone) + `<rect x="51" y="43" width="98" height="26" rx="12" fill="var(--paper)" opacity=".9"/>
    <rect x="57" y="48" width="16" height="16" rx="5" fill="#1383ed"/><rect x="79" y="48" width="16" height="16" rx="5" fill="#ff9b36"/>
    <rect x="101" y="48" width="16" height="16" rx="5" fill="#0db790"/><rect x="123" y="48" width="16" height="16" rx="5" fill="#fa6057"/>`,
  matrix: () => '<rect width="200" height="92" fill="var(--paper)"/>' + rain() +
    '<path stroke="var(--text)" stroke-width="3" d="M85 38l9 8-9 8m13 0h15"/>',
  fallout: () => `<rect width="200" height="92" fill="var(--paper)"/>
    <g fill="none" stroke="var(--signal)"><path opacity=".45" d="M8 24V8h184v16M8 67v17h184V67M13 46h174"/>
    <path stroke-width="2.2" d="M10 48h25l5-6 6 6h13l6-18 6 30 6-14h10l6 5 7-35 6 57 9-36 6 12h12l6-5 5 5h45"/>
    <path stroke-width="4" stroke-dasharray="5 3" d="M15 76h60m65-60h45"/></g>`,
  pixel8: () => `<g shape-rendering="crispEdges"><path fill="var(--scene-edge)" d="M0 0h200v92H0z"/>
    <path fill="#ffc648" d="M87 14h26v5h9v8h6v29H72V27h6v-8h9z"/>
    <path stroke="#ef6942" stroke-width="5" d="M72 40h56M72 50h56"/>
    <path fill="#209293" d="M0 48h20V34h12V22h11v14h10v12h11v7h68v-9h11V34h10V23h12v11h10v7h25v51H0z"/>
    <path fill="#07182e" d="M0 50h20v10h39v7h81v-7h35V50h25v42H0z"/>
    <path fill="#ffe496" d="M12 13h4v4h-4zm45 8h4v4h-4zm80-9h4v4h-4zm45 8h4v4h-4zM53 80h96v3H53zM74 71h52v4H74z"/></g>`,
  pixel16: () => `<g shape-rendering="crispEdges"><path fill="var(--scene-edge)" d="M0 0h200v92H0z"/>
    <path fill="var(--scene-center)" opacity=".6" d="M0 19h200v73H0z"/><path fill="var(--scene-center)" d="M0 32h200v60H0z"/>
    <path fill="#fff6d8" d="M12 26h9v-5h10v-5h17v5h9v5h10v4H12zM132 13h8V8h21v5h10v5h-39z"/>
    <path fill="#1d5480" d="M0 60l40-24 26 15 38-37 57 46 39-26v58H0z"/>
    <path fill="#e9fbf2" d="M78 39l26-25 30 24-21-9-4 8-7-9-10 10-2-6z"/>
    <path fill="#178582" d="M0 52l50 9 73-18 77 5v44H0z"/>
    <path fill="#70c858" d="M0 62h28v5h43v5h43v-8h44v-6h42v34H0z"/>
    <path fill="#0a4556" d="M0 84h35v-7h25v8h63v-6h28V68h49v24H0z"/>
    <path fill="#ffce64" d="M81 82h33v3H81zM117 73h16v3h-16zM41 70h16v3H41z"/></g>`,
  xp: () => `<defs><linearGradient id="xpSky" x2="0" y2="1"><stop stop-color="var(--scene-edge)"/><stop offset="1" stop-color="var(--scene-center)"/></linearGradient></defs>
    <rect width="200" height="92" fill="url(#xpSky)"/>
    <path fill="#fff" opacity=".85" d="M118 29q-4-9 11-8 9-20 25-3 21-3 23 11zM16 41q1-7 10-6 6-14 17-3 10-1 13 9z"/>
    <path fill="#439224" d="M0 65Q110 25 200 60V99H0Z"/><path fill="#91d339" d="M0 48Q63 37 200 85V98H0Z"/>
    <path fill="#277817" d="M0 86Q99 49 200 82V98H0Z"/><path fill="#1552cf" d="M0 80H200V92H0Z"/><rect width="47" y="80" height="12" rx="3" fill="#5ab72a"/>`,
  win95: () => `<path fill="var(--scene-edge)" d="M0 0h200v92H0z"/><g stroke="#202020">
    <path fill="var(--paper)" d="M36 12h98v54H36zM74 31h87v46H74z"/></g>
    <path stroke="white" fill="none" d="M36 66V12h98M74 77V31h87"/><path fill="#000080" d="M38 14h94v10H38zM76 33h83v10H76z"/>
    <path fill="#fff" d="M81 48h73v21H81z"/><path fill="#ccc" d="M150 35h7v6h-7zM0 82h200v10H0z"/>
    <path stroke="#000080" stroke-width="2" d="M87 54h54M87 60h29"/>`
};

function workspace() {
  return `<rect width="200" height="92" fill="var(--preview-bg,var(--scene-edge))"/>
    <rect width="200" height="13" fill="var(--bar)"/><path d="M5 6h20m144 0h25" stroke="var(--signal)" stroke-width="4"/>
    <path d="M0 13h17v79H0z" fill="var(--bar)"/><path d="M6 22h5m-5 12h5m-5 12h5" stroke="var(--signal)" stroke-width="5"/>
    <rect x="17" y="13" width="56" height="79" fill="var(--paper)"/>
    <path stroke="var(--text)" opacity=".6" stroke-width="3" d="M23 24h37M23 35h26M23 58h34M23 69h21"/>
    <path stroke="var(--action)" stroke-width="7" d="M22 46h45"/>
    <path d="M112 41l23-13 23 13-23 13z" fill="var(--signal)"/><path d="M112 41l23 13v25l-23-13z" fill="var(--signal)" opacity=".75"/>
    <path d="M158 41l-23 13v25l23-13z" fill="var(--signal)" opacity=".42"/>`;
}

export function themePreview(id, tone, background) {
  const variant = scenes[id] ? tone : (['light', 'sky', 'sand', 'mint'].includes(id) ? 'light' : 'dark');
  const svgMarkup = '<svg xmlns="http://www.w3.org/2000/svg" class="theme-preview" data-palette="' + id + '" data-preview-tone="' + variant + '" aria-hidden="true" viewBox="0 0 200 92" preserveAspectRatio="xMidYMid slice">' +
    (background && scenes[id] ? scenes[id](tone) : workspace()) + '</svg>';
  const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
  return document.importNode(doc.documentElement, true);
}
