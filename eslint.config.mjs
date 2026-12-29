const sharedGlobals = {
  AbortController: 'readonly',
  AbortSignal: 'readonly',
  ArrayBuffer: 'readonly',
  Blob: 'readonly',
  BroadcastChannel: 'readonly',
  clearInterval: 'readonly',
  clearTimeout: 'readonly',
  CompressionStream: 'readonly',
  console: 'readonly',
  crypto: 'readonly',
  DataView: 'readonly',
  Date: 'readonly',
  DecompressionStream: 'readonly',
  DOMException: 'readonly',
  Event: 'readonly',
  fetch: 'readonly',
  File: 'readonly',
  FileReader: 'readonly',
  Float32Array: 'readonly',
  Float64Array: 'readonly',
  FormData: 'readonly',
  globalThis: 'readonly',
  Headers: 'readonly',
  Int8Array: 'readonly',
  Int16Array: 'readonly',
  Int32Array: 'readonly',
  Intl: 'readonly',
  JSON: 'readonly',
  Map: 'readonly',
  Math: 'readonly',
  MessageChannel: 'readonly',
  Number: 'readonly',
  Object: 'readonly',
  performance: 'readonly',
  Promise: 'readonly',
  queueMicrotask: 'readonly',
  ReadableStream: 'readonly',
  Reflect: 'readonly',
  RegExp: 'readonly',
  Request: 'readonly',
  Response: 'readonly',
  Set: 'readonly',
  setInterval: 'readonly',
  setTimeout: 'readonly',
  structuredClone: 'readonly',
  Symbol: 'readonly',
  TextDecoder: 'readonly',
  TextEncoder: 'readonly',
  Uint8Array: 'readonly',
  Uint16Array: 'readonly',
  Uint32Array: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  WeakMap: 'readonly',
  WeakSet: 'readonly',
  atob: 'readonly',
  btoa: 'readonly'
};

const nodeGlobals = {
  ...sharedGlobals,
  Buffer: 'readonly',
  global: 'readonly',
  process: 'readonly'
};

const browserGlobals = {
  CSSStyleSheet: 'readonly',
  ...sharedGlobals,
  alert: 'readonly',
  AudioContext: 'readonly',
  caches: 'readonly',
  confirm: 'readonly',
  createImageBitmap: 'readonly',
  CSS: 'readonly',
  CustomEvent: 'readonly',
  devicePixelRatio: 'readonly',
  document: 'readonly',
  DocumentFragment: 'readonly',
  DOMParser: 'readonly',
  Element: 'readonly',
  EventSource: 'readonly',
  FileSystemFileHandle: 'readonly',
  getComputedStyle: 'readonly',
  history: 'readonly',
  HTMLElement: 'readonly',
  HTMLInputElement: 'readonly',
  IDBKeyRange: 'readonly',
  Image: 'readonly',
  indexedDB: 'readonly',
  KeyboardEvent: 'readonly',
  localStorage: 'readonly',
  location: 'readonly',
  matchMedia: 'readonly',
  MutationObserver: 'readonly',
  navigator: 'readonly',
  Node: 'readonly',
  NodeFilter: 'readonly',
  OffscreenCanvas: 'readonly',
  Option: 'readonly',
  parent: 'readonly',
  Path2D: 'readonly',
  PointerEvent: 'readonly',
  prompt: 'readonly',
  requestAnimationFrame: 'readonly',
  cancelAnimationFrame: 'readonly',
  ResizeObserver: 'readonly',
  self: 'readonly',
  sessionStorage: 'readonly',
  showDirectoryPicker: 'readonly',
  showOpenFilePicker: 'readonly',
  showSaveFilePicker: 'readonly',
  SVGElement: 'readonly',
  WebGL2RenderingContext: 'readonly',
  WebSocket: 'readonly',
  window: 'readonly',
  Worker: 'readonly',
  XMLHttpRequest: 'readonly'
};

const workerGlobals = {
  OffscreenCanvas: 'readonly',
  ...sharedGlobals,
  FileReaderSync: 'readonly',
  IDBKeyRange: 'readonly',
  indexedDB: 'readonly',
  navigator: 'readonly',
  onmessage: 'writable',
  postMessage: 'readonly',
  self: 'readonly'
};

const serviceWorkerGlobals = {
  ...sharedGlobals,
  caches: 'readonly',
  clients: 'readonly',
  self: 'readonly'
};

const testGlobals = {
  ...nodeGlobals,
  ...browserGlobals,
  FileReaderSync: 'readonly',
  setImmediate: 'readonly'
};

const baseRules = {
  'no-const-assign': 'error',
  'no-dupe-args': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-func-assign': 'error',
  'no-import-assign': 'error',
  'no-obj-calls': 'error',
  'no-redeclare': 'error',
  'no-self-assign': 'error',
  'no-undef': 'error',
  'no-unreachable': 'error',
  'no-unsafe-negation': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  'eqeqeq': ['warn', 'smart'],
  'no-restricted-syntax': [
    'error',
    {
      selector: 'AssignmentExpression[left.type="MemberExpression"][left.property.name="innerHTML"]',
      message: 'Avoid innerHTML assignment; use DOM APIs (createElement / textContent).'
    },
    {
      selector: 'AssignmentExpression[left.type="MemberExpression"][left.property.name="outerHTML"]',
      message: 'Avoid outerHTML assignment; use DOM APIs (replaceWith / createElement).'
    }
  ]
};

export default [
  {
    ignores: [
      'dist/**',
      'dist-portable/**',
      'dist-report/**',
      'dist-demo/**',
      'demo-build/**',
      'release/**',
      'node_modules/**',
      'data/**',
      '.local/**',
      'output/**',
      'outputs/**',
      'backups/**',
      'scratch/**'
    ]
  },
  {
    files: ['**/*.mjs', '*.config.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...nodeGlobals, FileReaderSync: 'readonly' }
    },
    rules: baseRules
  },
  {
    files: ['core/ifc/issue-view.mjs'],
    languageOptions: { globals: { DOMParser: 'readonly' } }
  },
  {
    files: [
      'test/**/*.mjs', 'packages/*/test/**/*.mjs',
      'scripts/check-model-support.mjs', 'scripts/check-role-sessions.mjs', 'scripts/check-scene-opening.mjs'
    ],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: testGlobals
    },
    rules: baseRules
  },
  {
    files: ['src/**/*.js', 'core/documents/document-register.mjs', 'core/documents/pdf-review.mjs', 'core/documents/offline-ocr.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: browserGlobals
    },
    rules: baseRules
  },
  {
    files: ['src/**/*worker*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: workerGlobals
    },
    rules: baseRules
  },
  {
    files: ['public/sw.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: serviceWorkerGlobals
    },
    rules: baseRules
  },
  {
    // D13: browser/Node egress goes through the shared network gateway. Keep
    // raw Fetch/XHR/socket globals out of feature and server code.
    files: ['src/**/*.js', 'core/**/*.mjs', 'server/**/*.mjs', 'metabase/**/*.mjs'],
    rules: {
      'no-restricted-globals': ['error',
        { name: 'fetch', message: 'Use netFetch through the network gateway.' },
        { name: 'XMLHttpRequest', message: 'Use netFetch through the network gateway.' },
        { name: 'WebSocket', message: 'Use the network gateway instead of a direct WebSocket.' },
        { name: 'EventSource', message: 'Use the network gateway instead of a direct EventSource.' }
      ]
    }
  }
];
