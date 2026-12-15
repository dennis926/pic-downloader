// 低内存场景验证：把水位阈值调到极高，强制走「释放常驻浏览器 → 重新拉起」分支，
// 确认解析仍然成功、日志里有释放动作。
import { parseDouyin } from '/www/wwwroot/pic.needai.ren/lib/extractors/douyin.js';
import { availableMB, getBrowser, closeBrowser } from '/www/wwwroot/pic.needai.ren/lib/browser.js';

console.log('阈值环境变量 BROWSER_MIN_AVAIL_MB =', process.env.BROWSER_MIN_AVAIL_MB);
console.log('当前可用内存', availableMB(), 'MB');

const url = 'https://www.douyin.com/note/7668299666311970405';

// 先让常驻浏览器存在（模拟长时间运行后的状态）
await getBrowser();
console.log('常驻浏览器已就绪');

const t0 = Date.now();
const r = await parseDouyin(url);
console.log('解析成功：', r.title.slice(0, 20), r.images.length, '张，耗时', Date.now() - t0, 'ms');

await closeBrowser();
process.exit(0);