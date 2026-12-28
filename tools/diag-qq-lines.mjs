// node --experimental-vm-modules tools/diag-qq-lines.mjs <插件目录或文件> [歌曲数] [歌曲列表.json]
import { diagnoseLines } from './plugin-lines.mjs';
const [input, count = '20', songsFile] = process.argv.slice(2);
await diagnoseLines({ input, selection:'qq', count:Number(count), songsFile, name:'diag-qq-lines' });
