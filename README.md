# 粒子圣诞树

一个送人的网页圣诞礼物：星星沿螺旋升起点亮圣诞树，雪花飘落，烟花升空，最后拼出 “2026” 和爱心。所有画面和声音都由代码实时生成。

**在线打开：<https://icoico02.github.io/christmas-tree/>**

![预览](share.jpg)

## 怎么送给别人

所有人都能免费观看。定制祝福和导出视频需要兑换码。

1. 打开 `/create`，输入兑换码（`TREE-XXXX-XXXX`），填写对方名字、树上的祝福、署名，还可以写一封 200 字以内的信。
2. 点 **预览** 看对方会看到的样子，满意后点 **生成链接**。
3. 进入自己的**管理页**（`/m/<编号>`）：复制分享链接、生成带二维码的分享图、修改祝福、导出视频，还能看到对方有没有打开。
4. 对方打开 `/g/<编号>`，点一下封面开始播放，结尾会出现那封信。

一个兑换码生成一份礼物。管理页丢了，到 `/create` 再输入一次兑换码就能找回。

上线和日常操作（生成兑换码、下架违规内容、备份）见 [docs/上线步骤.md](docs/上线步骤.md)，设计说明见 [docs/对外版计划.md](docs/对外版计划.md)。

## 操作

| 电脑 | 手机 | 作用 |
| --- | --- | --- |
| 点天空 | 点天空 | 放一朵烟花（树点亮后） |
| 点挂件 | 点挂件 | 弹出一句祝福 |
| 移动鼠标 | 滑动手指 | 拨动雪花 |
| `H` | 点水面 | 隐藏 / 显示按钮 |
| `Space` | 暂停按钮 | 暂停 / 继续 |
| `R` | 重播按钮 | 从头播放 |
| `C` | 代码按钮 | 开关代码层 |
| `M` | 声音按钮 | 开关声音 |
| `L` | 看信按钮 | 打开 / 收起信（礼物页） |
| 导出按钮 | 导出按钮 | 录制视频（仅管理页） |

## 时间线

| 时间 | 画面 |
| --- | --- |
| 0 – 1.5s | 高处俯看冰面上转动的金色粒子环，远处一颗星星，雪花开始从画面外落下 |
| 1.5 – 7.0s | 星星飞到树脚，沿 5 圈螺旋上升，圣诞树随之生长；镜头绕树旋转、下降推近 |
| 7.0 – 7.8s | 星星到顶暴闪，镜头落到正面构图 |
| 7.8 – 9.8s | 挂件与祝福语出现，烟花升空，树开始旋转，部分雪花绕树飞行 |
| 15.2 – 20s | 粒子拼出 “2026” 和爱心（竖屏只显示 “2026”），之后每 14 秒重复 |
| 20s 以后 | 持续展示 |

配乐由浏览器用 Web Audio 实时合成，是两首公有领域圣诞曲目的管弦风格改编：星星上升时是《钟声颂歌》（Carol of the Bells）的固定音型层层加强，树点亮的瞬间进入《普世欢腾》（Joy to the World），之后每 14 秒随结尾画面循环。浏览器要求点击后才能出声。

## 手机适配

- 竖屏铺满屏幕并重新构图；横屏时按钮排在右侧。
- 代码层放在左上角，避开圣诞树。
- 连续掉帧时自动降低分辨率和粒子数量。网址加 `?quality=high` 可关闭，`?quality=low` 强制最低档。

## 导出视频

在管理页点 **导出** 从头录制 20 秒（有信时 29 秒，结尾显示信）：横屏 1920×1080，竖屏 1080×1920，开启声音时带音轨。优先 MP4，浏览器不支持时为 WebM。导出是实时录制，机器较慢时会掉帧；文件通常在 100 MB 左右。

## 本地运行

```bash
npm run dev      # http://localhost:8788/ ，礼物存在内存里，兑换码 TREE-TEST-xxxx 各能用一次
npm test         # 接口测试
```

不需要安装依赖（Node 18 以上）。直接双击 `index.html` 也能看默认的圣诞树（从 CDN 加载 Three.js），但不能定制。

网址参数：`?autoplay` 跳过开场直接播放，`?t=12` 停在第 12 秒。

## 修改参数

主要数值集中在 `index.html` 顶部的 `CONFIG`：`tree`、`opening`（开场运镜）、`dust`（地面粒子环）、`flakes`、`fireworks`、`finale`（结尾文字）、`mouse`、`wishes`（挂件祝福语）、`greeting`、`code`、`quality`、`timeline`。

## 文件

```
index.html          页面和全部前端代码（字体已内嵌），按网址区分首页、定制页、礼物页、管理页
_redirects          Cloudflare Pages 路由
functions/          接口（Cloudflare Pages Functions）
  api/gifts/        创建、读取、修改礼物
  _lib/             校验规则、敏感词、数据存储（Supabase / 本地内存）
supabase/tree.sql   数据库表和函数，在 Supabase SQL Editor 里运行
scripts/            本地服务器和接口测试
share.jpg           分享预览图
vendor/             Three.js 0.169.0、Great Vibes 字体、qrcode-generator，附各自许可证
```

## 第三方内容

- [Three.js](https://threejs.org/) 0.169.0，MIT 许可，见 `vendor/three/LICENSE`。
- [Great Vibes](https://fonts.google.com/specimen/Great+Vibes) 字体，SIL OFL 1.1，见 `vendor/fonts/OFL.txt`。
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4，MIT 许可，见 `vendor/qrcode/LICENSE`。

## 已知限制

- 微信等应用内的链接预览受对方规则限制，不一定显示预览图。
- 页面托管在海外（Cloudflare），部分网络环境访问较慢；微信是否拦截域名需要上线前实测。
- iPhone Safari 上的视频导出和各类真机的流畅度还没有充分验证。
