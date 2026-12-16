# 中通冷链 · 鲸天后台

> 分类：中通冷链预设
> 深青侧栏 · 业务表格与录单

## 1. 视觉主题与氛围

中通冷链鲸天后台：运营与网点人员使用的业务后台，以表格、录单和查询为主。 冷链物流的专业感靠留白、描边与克制的青，不做玻璃拟态、霓虹渐变、大圆角卡片流或营销式全幅大图。

## 2. 色彩体系

- 青色只有两个：品牌青 `#00BEBE`（`--accent`，顶栏、主按钮、选中态、链接、分页当前页）与深青 `#00263C`（后台侧栏底、深色块）。
- 悬停 `#4ED5CC`（`--accent-hover`，变浅不是变深）；按压回 `#00BEBE`；浅底 `#E8FFFB`。
- 页面底色：业务页 #F3F9FE、纯表单页 #F2F3F5（`--bg`）；卡片 `#FFFFFF`，1px 实线 `#EBEEF5`，圆角 8px，无阴影。
- 文字三级：`#303133` 标题（`--fg`）、`rgba(0,0,0,0.8)` 正文（`--fg-2`）、`#909399` 辅助（`--muted`）；品牌青不做正文色（白字与 #00BEBE 对比度约 2.31:1）。
- 语义色用官方值：green `#00B90B`、red `#F00000`、orange `#FF7300`、yellow `#FFDE00`、sea-blue `#0092FF`。
- 禁用：Element 默认蓝 `#409EFF` 及其浅色阶；`#00B9B9` / `#01BEBE` / `#06B0B0` / `#00DDDD` 等非标准青；`#1F2D3D` / `#004B64` 等非标准深青；`#F9F9F9` / `#F0F2F5` 等非标准页面底。

## 3. 字体排版

Helvetica Neue、PingFang SC、Microsoft YaHei、sans-serif。正文 14px / 行高 22px，最小字号 12px；标题 16/20/24/30px，不用 300 及以下字重；不写 `letter-spacing`（中文靠字号与字重分层）。

## 4. 间距与圆角

布局间距只用 4 的倍数：4/8/12/16/20/24/32/40px；不要 5px、7px、13px、14px、33px。控件高 32px（大 40 / 小 24），圆角 4px；卡片圆角 8px；弹窗圆角 8px、双层阴影；popover 圆角 4px。

## 5. 布局与栅格

品牌青顶栏 56px，深青侧栏 220px，内容内边距 16px。表头 #FAFAFA、居中加粗，表头和数据行均高 40px；窄屏横滚不隐藏列。

## 6. 组件规范

- 桌面端新页面用 Vue 3 + `@zto/ztocc-ui` 0.2.7 的 Z 前缀组件（ZButton、ZInput、ZTag、ZTable、ZPagination、ZDialog、ZForm、ZtableColumn、ZheaderSearch、ZmodelForm），存量 Element Plus 可共存；小程序只用 uni-ui。禁止出现 Ant Design、Vant、TDesign、Naive UI、iView、Arco 或手写仿制表格/分页/弹窗。
- 业务页底色 #F3F9FE，卡片内边距 12px。列表参考 ZheaderSearch、ZtableColumn、ZPagination，表单参考 ZmodelForm。工具条与分页置于表格卡片内，分页含总数、页码和每页条数，空态「暂无数据」。
- Vue 3 + @zto/ztocc-ui；常规控件高 32px、圆角 4px。按钮悬停 #4ED5CC，输入框内描边 #DCDFE6，聚焦时品牌青。
- 图标用 iconfont 导出的填充式 SVG（viewBox 0 0 1024 1024、单 path、fill: currentColor、不加 stroke），尺寸只有 12/13/14/18 四档；不用 Lucide / Feather 等描边图标，不用 emoji 或字符代替。
- 浮层：无确认的快捷设置用 popover；有表单要确认用弹窗（960px、8px 圆角、双层阴影、半透明黑遮罩）。鲸天不加侧滑抽屉。空态统一「暂无数据」。

## 7. 状态与反馈

动效按角色分档：hover / 颜色变化 150ms（`ease`）；输入框 focus 200ms（`cubic-bezier(0.645, 0.045, 0.355, 1)`）；弹窗 / 页签 / 展开折叠 300ms；spinner 例外（旋转 2s linear、唯一允许的 infinite）。输入框用 `box-shadow: 0 0 0 1px #DCDFE6 inset`，focus 换 #00BEBE；链接无下划线；按钮 hover #4ED5CC。

## 8. 无障碍与禁用事项

正文对比度不低于 4.5:1，大号文字不低于 3:1；白字配 #00BEBE 仅用于按钮等强调场景，不用于正文。焦点态清晰可见，不只用颜色传达状态。Logo 按所属端使用官方文件（官网 ztocc-logo.png、客户门户 my-logo@2x.png、中台 jt-logo.png），按 180×40 显示，不拉伸、不改色、不用文字或自绘代替；favicon 用青色圆环版。文案全中文、不中英混排、不加句号感叹号；按钮 2–4 字动词开头；表单 label 2–5 字不带冒号。
