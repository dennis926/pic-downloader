#!/usr/bin/env python3
"""改完 public/app.css 或 public/app.js 后执行，自动刷新 index.html 里的 ?v= 哈希。
用法：python3 deploy/hash_assets.py
"""
import hashlib
import pathlib
import re

PUB = pathlib.Path(__file__).resolve().parent.parent / 'public'
INDEX = PUB / 'index.html'


def digest(name):
    f = PUB / name
    if not f.exists():
        raise SystemExit(f'缺少文件：{f}')
    return hashlib.md5(f.read_bytes()).hexdigest()[:8]


def main():
    html = INDEX.read_text(encoding='utf-8')
    css, js = digest('app.css'), digest('app.js')
    html = re.sub(r'href="/app\.css[^"]*"', f'href="/app.css?v={css}"', html)
    html = re.sub(r'src="/app\.js[^"]*"', f'src="/app.js?v={js}"', html)
    INDEX.write_text(html, encoding='utf-8')
    print(f'app.css?v={css}  app.js?v={js}')


if __name__ == '__main__':
    main()