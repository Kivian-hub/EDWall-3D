import source from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { wasmResource } from './wasm-resource.js';

export const sqlWasmResource = wasmResource(source);
