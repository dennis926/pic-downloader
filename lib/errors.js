export class ExtractError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.friendly = true;
  }
}

export const ERR = {
  INVALID: ['INVALID_LINK', '这个链接没识别出内容，请检查是否复制完整'],
  XHS_TOKEN: ['XHS_TOKEN', '小红书链接缺少 xsec_token（问号后面的部分），请在 App 里点「分享 → 复制链接」，把整段文字粘贴进来'],
  XHS_EXPIRED: ['XHS_EXPIRED', '小红书短链已失效，请在 App 里重新复制分享链接'],
  XHS_LIMIT: ['XHS_LIMIT', '小红书暂时限制了访问（安全验证或需要登录），请稍后再试，或用 App 重新复制链接'],
  XHS_EMPTY: ['XHS_EMPTY', '这条笔记没有可下载的图片'],
  DY_EXPIRED: ['DY_EXPIRED', '抖音短链已失效，请在 App 里重新复制分享链接'],
  DY_LIMIT: ['DY_LIMIT', '抖音暂时限制了访问（触发了风控），请稍后再试'],
  DY_VIDEO: ['DY_VIDEO', '这是视频作品，不是图文作品（只提取了封面图）'],
  WX_LIMIT: ['WX_LIMIT', '公众号文章需要验证或已删除，无法读取'],
  TIMEOUT: ['TIMEOUT', '打开页面超时，请稍后再试'],
  EMPTY: ['EMPTY', '页面里没有找到可下载的图片'],
};