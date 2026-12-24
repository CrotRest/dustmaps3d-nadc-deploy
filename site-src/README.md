# 3D Dust Map Platform · 演示站（银河背景 v2，WebGPU）

> 本目录是 2026-12-24 从已部署版本（`dustmaps3d-nadc-deploy/site-src`）复制出来的翻新版，2026-12-25 放回部署仓库的 `site-src/`。文案、布局、功能和镜头路径不变，换掉的是银河画面、字体和界面样式：
>
> - **画面**：尘埃改为体积光线步进（有厚度，真的会吸收和红化星光），恒星改为约 65 万颗按亮度分布生成的点扩散星像，用 WebGPU 渲染，浏览器不支持时自动退回 WebGL 2。
> - **尘埃数据**：太阳附近约 3 kpc 用 Wang et al. 2026 的 30 个实测超泡，8.5 kpc 以内的其余部分用 Davis et al. 2026（arXiv:2610.38607）扩展数据图 7 的模拟气体（CC BY 4.0），更远处由同一张图放大、旋转后延伸而成，仅作示意。红外画面直接显示这份尘埃，可见光画面显示其中淡淡的一层，再加上大体沿其脊线描出的尘埃丝（取舍、交叉、粗细、高度为示意），所以 03 扫描线两侧大结构对得上，单条细丝不一一对应。
> - **字体**：对齐 Nature 2026-12-10 封面。标题用自制的窄体粗黑 Dust Headline；导航、小标签和星图标注用它的小字号版 Dust Label；正文用 Newsreader + 自制的 Dust Text（以思源宋体为骨架，按封面刊名的造字方式加粗竖笔、张开笔端、加厚横笔）；“nature”一词用 Dust Masthead（仿刊名重画，不是官方标志）。等宽字体只留给代码和数字表。
> - **界面**：跟着标题字走，直边、实色。没有圆角、描边框和半透明面板；主按钮是一整块白配黑色标题字，次要操作只留白色标题字；分隔线是实色白线，不比旁边字的笔画粗；金色只用于 nature 相关内容、选中的读数和悬停。颜色与线宽都在 `src/styles/base.css` 顶部。

Claude Design 设计稿「3D Dust Map Platform.dc.html」的真实代码实现：Vite + React 单页站，中英双语，桌面端按设计稿 1:1 还原，并补齐了平板和手机适配。

工具弹窗里的数值和图片全部来自真实后端 [dustmaps3d-backend](https://github.com/SunnyHina/dustmaps3d-backend)（搭建与启动见 [`backend/README.md`](backend/README.md)）。01 栏目银河背景里悬停演示的四条视线也是 dustmaps3d 的真值，写在 `src/components/galaxy/hud.js` 的 `TARGETS` 里。四个功能各有一个给 AI 助手用的 Skill，源码在 [CrotRest/dustmaps3d-skills](https://github.com/CrotRest/dustmaps3d-skills)，网站上提供复制安装指令。

## 常用命令

需要 Node ≥ 20.19 和 pnpm。

```bash
pnpm install
../dustmaps3d-backend/.venv/bin/python backend/serve.py   # 后端 127.0.0.1:58123（首次搭建见 backend/README.md）
pnpm dev        # 本地开发 http://localhost:5173（项目 launch.json 里的 galaxy-v2-dev 用 5176），/api 与 /files 转发到后端
pnpm test       # 单测（109 项）：设计稿对照 + 后端接口客户端 + 自制字体的字符覆盖
pnpm build      # 产物输出到 dist/
pnpm preview    # 本地预览 dist/（同样转发到后端）
```

## 部署

`pnpm build` 生成的 `dist/` 是纯静态文件，全部使用相对路径（`base: './'`），放在任意静态托管或任意子目录都能直接运行，已实测过三层子目录。

- **GitHub Pages**：把 `dist/` 的内容推到 `gh-pages` 分支，或在 Actions 里 build 后发布，不需要改配置。
- **Vercel / Netlify**：构建命令 `pnpm build`，输出目录 `dist`。
- **Nginx / 课题组服务器**：把 `dist/` 拷到站点目录即可。`assets/` 下的文件名带内容哈希，可以设长缓存；`index.html` 和 `dustmap/` 建议短缓存。

体积约 106 MB。自制字体只收站内用到的字，5 个文件共约 300 KB；中文文案之外的字（例如后端返回的中文报错）用系统宋体显示。大头是资源区的尘埃穿越视频 `media/dust-flythrough.mp4`（约 97 MB，点开才下载）；02 全天图的数据是 40 张 WebP `dustmap/atlas-s00…s39.webp`（共约 5 MB，第一张随页面预加载，其余由近到远逐张下载）。银河引擎（含 three.js）单独打包，约 350 KB gzip。字体打包在本地，不依赖 Google Fonts，国内访问不受影响。

## 后端接口

界面上的数值全部经过 `src/data/api.js`，对应 dustmaps3d-backend 的接口：

| 函数 | 接口 | 用在 |
| --- | --- | --- |
| `queryExtinction` | `POST /api/v2/dust/query` | 01 单点查询（E(B−V)、σ、尘埃密度、最大可信距离；d 留空取最大可信距离） |
| `queryBatchFile` / `templateUrl` | `POST /api/v2/dust/batch`、`GET /api/v2/dust/templates` | 01 批量查询（粘贴的文本也转成 CSV 走同一接口） |
| `plotMap` | `POST /api/v2/plots/car`、`/plots/sin` | 02 全天图（笛卡尔 / 正射） |
| `plotMap` + `analyzeBubble` + `bubbleSchematic` | `/plots/sin` ×3、`/bubbles/analyze`、`/bubbles/schematic` | 03 尘泡绘 |
| `extinctionCoefficient` | `POST /api/v2/extinction/coefficient` | 资源 · 红化系数的 2024 / 2023 工具箱 |

后端没启动时，各工具弹窗里会提示“无法连接后端服务”。开发时 Vite 转发 `/api`、`/files`；其它部署方式在构建前设 `VITE_API_BASE`。仓库后端没有的功能已从界面删除：本地泡距离、分子云、E(B−V)–距离曲线、小天区图、示意红化系数表、点图拾取视线、正交与斜剖面投影。

## 目录结构

```
design/              从 Claude Design 导入的设计稿快照（仅作参考，不参与构建）
backend/             本机运行 dustmaps3d-backend 的辅助文件：启动脚本、数据转换、σ 补丁、对照测试（见其中 README）
data/galaxy/         银河尘埃的原始输入：论文图栅格、30 个超泡参数、太阳附近的平滑柱密度
public/galaxy/       烘焙好的银河尘埃图（约 1 MB），由 scripts/build-galaxy-dust.py 生成；
                     dust-lanes*.webp 是可见光画面里的深色尘埃丝（三层，各有高度；浓淡由 volume.js 的 LANES 调）
public/fonts/OFL.txt  字体许可证，随站点一起发布
public/dustmap/      02 的数据：40 个距离壳层的 ΔE(B−V) 图集 + 距离表，前端画成 02 的 Mollweide 全天图
scripts/             extract-design-golden.mjs：运行设计稿里的逻辑，生成对照数据
                     extract-dustmap.py：把 dust.mp4 的 Mollweide 帧按色标反解成数值图集
                     build-dustmap-model.py、build-dustmap-web.py：由 dustmaps3d 模型算出 02 的图集，再转成网页用的 WebP
                     build-galaxy-dust.py：把 data/galaxy/ 烘焙成 public/galaxy/
                     build-headline-font.py：生成四款自制字体（Headline、Label、Masthead、Text）；改了中文文案后要重跑（单测会提醒）
                     build-logo.py：生成站点 logo（src/assets/logo-mark.svg）和 favicon，纯填充路径、无遮罩
src/
  data/              api.js（后端接口）、content.js（静态内容、下载链接、图集、滤光片表）
  assets/gallery/    资源 · 图集的 12 张 WebP 预览（原图在 NADC）
  lib/               坐标变换、格式化、单位换算、批量与绘图请求组装、Skill 安装指令（纯函数）
  i18n/              中英文案、工具说明、文档与红化系数长文（reference.js）
  state/             工具状态（弹窗关掉再打开，输入和结果都还在）
  components/        页面区块、弹窗、五个工具（查询、批量、全天图、尘泡绘、天文小工具）与三个阅读弹窗（文档、红化系数、图集）
  assets/fonts/      自制字体、Newsreader 与许可证（OFL.txt）
  components/galaxy/ 银河背景：field（尘埃图与旋臂场）、volume（体积步进）、stars（恒星）、post（泛光与色调）、model（恒星分布与较差自转）、shots（滚动→镜头）、hud、dustSky（02 的地图）
tests/               与设计稿的对照单测 + astropy 坐标对照数据 + 后端接口客户端单测
```

查看设计稿原件：

```bash
python3 -m http.server 8801 -d design
```

然后打开 <http://localhost:8801/3D%20Dust%20Map%20Platform.dc.html>。

## 与设计稿的差异

**按约定处理的占位**
- 资源区原本是 9 个 `#` 占位链接；现在是 4 张卡片：数据下载（NADC 镜像、GitHub Releases、PyPI）、红化系数、文档、图集，后三者打开站内阅读弹窗。
- 尘泡绘截图位原本是空的，曾填入 NADC 页面截图；银河背景版里 03 改为左栏文字 + 背景红外银河，截图已去掉（文件仍在 `src/assets/images/`，未打包）。

**修复的设计稿 bug**
- 页面外层 `overflow: hidden` 让顶部导航无法吸顶，改为 `overflow-x: clip`。
- 弹窗被困在 `z-index: 1` 的层叠上下文里，导航会压在遮罩上面；弹窗标题栏同样因为 `overflow: hidden` 不能吸顶。两处都已修复。
- 在坐标工具里“用此银道坐标查询”原本会去操作当时不存在的查询输入框，实际什么也不发生。现在会切换到查询工具、填好坐标并执行查询。（全天图的点图拾取随后端接入一并去掉：后端返回的是图片。）
- 设计稿没有定义校验错误文案（`errEmpty` 等），出错时界面没有任何提示。已补中英文案。
- 坐标工具的 RA 时/分/秒输入框会溢出到输出栏。
- “复制结果”复制出的是字面 `\n`，已改成真正的换行。
- 合作单位跑马灯每 26 秒会跳一下（`gap` 导致 -50% 位移对不齐）。

**新增**
- 平板和手机适配：导航收进菜单按钮，多列布局改单列，弹窗全屏。手机上银河恒星数约为桌面的 1/7。
- 系统开启“减少动态效果”时，银河停止自转，镜头在栏目间直接切换，滚动显现停用。
- 帧率：M2 Pro 上 1920×1080（2 倍屏）和 2560×1440 每帧都在 15 毫秒以内，稳定 60 帧；总像素有上限（`engine.js` 的 `MAX_PX`、`MAX_VOL_PX`），窗口再大也不会超支。设备较慢时自动降级：先降分辨率、再减粒子（低于 45 帧就开始），之后低于 27 帧才继续降，最后停转、只在滚动时重绘。系统省电把刷新限在 30 帧时会识别出来，不降画质。
- 出错时：贴图下载失败会重试两次；着色器被拒或显卡设备丢失，会换 WebGL 2 重来一次；再失败才显示静态渐变背景。
- 打开工具弹窗时银河背景暂停绘制。
- 查询结果在切换语言时跟着切换。
- 弹窗支持 Esc 关闭，Tab 焦点不会跑出弹窗，关闭后焦点回到原位；输入框里按回车即可查询。

## 素材来源

- 设计稿、logo：通过 Claude Design MCP 导入，按字节还原。
- 02 全天图：由 dustmaps3d 模型（Wang et al. 2025，data_v3.fits）直接计算。`scripts/build-dustmap-model.py` 在 0.3–1.8 kpc 取 40 个对数等距的距离壳层，先在 5120×2560（0.07°/格）的 (l, b) 细网格上算壳层平均 ΔE(B−V)/Δd [mmag/pc]，做 σ = 0.2° 的高斯平滑，再 4×4 平均到 1280×640（0.28°/格），按 log 值编码成 8 位灰度，无损原始数据存在 `data/dustmap/`。`scripts/build-dustmap-web.py` 再把它转成网页用的 40 张 WebP（每层一张，|b| > 25° 渐进平滑）。前端逐像素画成 Mollweide 全天图。重新生成（用后端的环境）：

  ```bash
  ../dustmaps3d-backend/.venv/bin/python scripts/build-dustmap-model.py data/dustmap
  ../dustmaps3d-backend/.venv/bin/python scripts/build-dustmap-web.py data/dustmap public/dustmap
  ```
