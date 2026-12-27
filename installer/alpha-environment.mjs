import {existsSync as alphaMarkerExists} from 'node:fs';
import {fileURLToPath} from 'node:url';
// Alpha must not inherit database paths, integrations or ports from another edition.
const desktop = alphaMarkerExists(new URL('../alpha-desktop.ini',import.meta.url));
const selected = desktop && process.env.EDWALL_ALPHA_DESKTOP_DATA;
for(const k of Object.keys(process.env)){
  if(/^(TECTUM_|KLADIS_|CADLINK_|EDWALL_ALPHA_DESKTOP_DATA$)/i.test(k)) delete process.env[k];
}
if(desktop && !selected) throw Error('Start EDWall-3D Alpha from its installed launcher.');
process.env.TECTUM_PORT='8775';
process.env.TECTUM_DATA_DIR=process.platform==='linux'?'/data':(selected || fileURLToPath(new URL('../data/',import.meta.url)));
