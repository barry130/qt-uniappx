// node --experimental-vm-modules tools/diag-v8-pump.mjs <插件目录或文件> [系统编号] [每个平台歌曲数] [平台,平台]
// 使用 WebView 的调用、定时器和 HTTP 队列，优先选择现场版。传 0 首只自检插件，不采集在线歌曲。
import { diagnoseLines } from './plugin-lines.mjs';
const [input, system = '1101', count = '12', selection] = process.argv.slice(2);
await diagnoseLines({ input, system:Number(system), count:Number(count), selection, live:true, name:'diag-v8-pump' });
