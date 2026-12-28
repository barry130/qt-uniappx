// node --experimental-vm-modules tools/diag-sources.mjs <插件目录或文件> [平台,平台] [每个平台歌曲数]
import { diagnoseLines } from './plugin-lines.mjs';
const [input, selection, count = '20'] = process.argv.slice(2);
await diagnoseLines({ input, selection, count:Number(count), name:'diag-sources' });
