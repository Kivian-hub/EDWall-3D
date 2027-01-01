import { gunzipSync } from 'fflate';

// Single-file builds embed the two binaries compressed. Defer the work until
// that engine is actually used. Regular server asset URLs pass through.
export function wasmResource(source) {
  let url = source;
  return () => {
    const prefix = 'data:application/gzip;base64,';
    if (url.startsWith(prefix)) {
      const binary = atob(url.slice(prefix.length));
      const packed = new Uint8Array(binary.length);
      for (let i = 0; i < packed.length; i++) packed[i] = binary.charCodeAt(i);
      const raw = gunzipSync(packed);
      const parts = [];
      for (let offset = 0; offset < raw.length; offset += 16384)
        parts.push(String.fromCharCode(...raw.subarray(offset, offset + 16384)));
      url = 'data:application/wasm;base64,' + btoa(parts.join(''));
    }
    return url;
  };
}
