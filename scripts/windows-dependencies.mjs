// Applied to staged copies only. Third-party licences and signed binaries stay intact.
const mapOwner = /^node_modules\/(?:pg-protocol|pg-cloudflare)\/dist\/([a-z-]+\.js)$/;
const readerOwner = /^node_modules\/(?:(?:read-excel-file|worker-f)\/(?:commonjs|modules|bundle)|(?:unzipper-esm|saxen)\/dist)\/(?:[\w.-]+\/)*([\w.-]+\.[cm]?js)$/;
const extras = /(?:^|\/)(?:\.[^/]+|(?:GNU)?Makefile|bench\.js|tsconfig\.json|component\.json|eslint\.config\.cjs|README(?:\.[^/]+)?|test|tests|__tests__|examples|coverage)(?:\/|$)/i;
const auxiliary = /^node_modules\/(?:pg-protocol\/dist\/(?:b|inbound-parser\.test|outbound-serializer\.test)\.js|jszip\/(?:graph\.svg|deps\.js|vendor\/FileSaver\.js)|sql\.js\/logo\.svg)$/;

export function runtimeDependency(name, bytes) {
  if (!name.startsWith('node_modules/')) throw Error('Expected dependency');
  if (/\/(?:licen[cs]e|notice|copyright|copying|authors)(?:\.[^/]+)?$/i.test(name)) return bytes;
  if (extras.test(name) || auxiliary.test(name) || /\.(?:map|ts|cts|mts|tsbuildinfo|yml|yaml|pdb|log|bak|tgz|zip)$/i.test(name)) return null;
  if (!/\.(?:[cm]?js|css)$/i.test(name)) return bytes;
  const annotation = bytes.indexOf('sourceMappingURL=');
  if (annotation === -1) return bytes;
  const reader = readerOwner.exec(name);
  const allowed = reader || mapOwner.exec(name);
  const tail = reader && bytes.at(-1) === 10 ? '\n' : '';
  const marker = allowed && Buffer.from('\n//# sourceMappingURL=' + allowed[1] + '.map' + tail);
  if (!marker || !bytes.subarray(-marker.length).equals(marker) ||
      annotation !== bytes.length - marker.length + 5 || bytes.includes('SIG # Begin signature block')) {
    throw Error('Review debug metadata in ' + name);
  }
  return bytes.subarray(0, bytes.length - marker.length + 1);
}
