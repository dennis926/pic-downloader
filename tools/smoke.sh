#!/usr/bin/env bash
# 端到端冒烟：线上站点健康检查 → 三平台解析 → 打包下载 → 解压校验
# 用法：bash tools/smoke.sh
set -uo pipefail
BASE="${BASE:-https://pic.needai.ren}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fail=0

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()  { printf '  \033[32m✓\033[0m %s\n' "$*"; }
bad() { printf '  \033[31m✗\033[0m %s\n' "$*"; fail=1; }

say "1. 健康检查"
curl -fsS "$BASE/api/health" > "$TMP/h.json" && grep -q '"ok":true' "$TMP/h.json" && ok "$(cat "$TMP/h.json")" || bad "健康检查失败"

say "2. 三平台解析"
curl -fsS -X POST "$BASE/api/parse" -H 'Content-Type: application/json' \
  -d '{"text":"https://www.rednote.com/discovery/item/683e8f9a000000002202fed1 https://www.douyin.com/note/7668299666311970405 https://mp.weixin.qq.com/s/4yHArSoqKwGnHozFTJEHjw"}' \
  > "$TMP/parse.json" || bad "解析请求失败"
python3 - "$TMP/parse.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
items, errs = d.get('items', []), d.get('errors', [])
print(f"  来源 {len(items)} 个 / 图片 {d.get('count', 0)} 张 / 失败 {len(errs)} 条")
for i in items:
    print(f"   - {i['platformName']}: {i['title'][:24]} ({len(i['images'])} 张)")
for e in errs:
    print(f"   ! {e['code']}: {e['message']}")
sys.exit(0 if items else 1)
PY
[ $? -eq 0 ] && ok "解析返回图片" || bad "解析没有返回图片"

say "3. 打包下载（取解析结果中的前 4 张）"
python3 - "$TMP/parse.json" "$BASE" "$TMP" <<'PY'
import json, sys, urllib.request, time, os
parse_path, base, tmp = sys.argv[1], sys.argv[2], sys.argv[3]
d = json.load(open(parse_path))
imgs = [im for it in d.get('items', []) for im in it['images']][:4]
body = json.dumps({'items': [{'url': im['url'], 'name': f"冒烟测试-{n+1:02d}", 'seq': n+1} for n, im in enumerate(imgs)],
                   'zipName': '冒烟测试', 'fmt': 'jpg'}).encode()
req = urllib.request.Request(f'{base}/api/zip', data=body, headers={'Content-Type': 'application/json'})
job = json.loads(urllib.request.urlopen(req, timeout=60).read())
jid = job['jobId']
print(f"  job={jid} total={job['total']}")
resp = urllib.request.urlopen(f'{base}/api/zip/{jid}/events', timeout=120)
t0 = time.time(); state = 'running'; last = None
while time.time() - t0 < 120:
    line = resp.readline().decode()
    if not line.startswith('data: '):
        continue
    st = json.loads(line[6:]); state = st['state']
    key = (st['done'], st['state'])
    if key != last:
        print(f"  {state} {st['done']}/{st['total']} 失败 {st['failed']} 体积 {st['bytes']}B")
        last = key
    if state != 'running':
        break
if state != 'done':
    sys.exit(1)
z = urllib.request.urlopen(f'{base}/api/zip/{jid}/file', timeout=180).read()
open(os.path.join(tmp, 'smoke.zip'), 'wb').write(z)
sys.exit(0 if z[:2] == b'PK' else 1)
PY
[ $? -eq 0 ] && ok "压缩包下载成功" || bad "压缩包下载失败"

say "4. 解压校验"
unzip -t "$TMP/smoke.zip" >/dev/null 2>&1 && ok "$(unzip -l "$TMP/smoke.zip" | tail -1 | awk '{print $2" 个文件"}')" || bad "压缩包损坏"
unzip -l "$TMP/smoke.zip" | sed -n '4,7p'

say "结果"
[ "$fail" -eq 0 ] && echo "  全部通过" || echo "  有失败项，见上方 ✗"
exit "$fail"