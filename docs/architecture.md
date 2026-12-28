# Claude Code Mods 架构与维护约定

产品分组方便选择和组合验收，不引入运行时依赖。新增插件先明确它解决的问题、读取的数据和退出时需要清理的状态，再按[开发指南](../CONTRIBUTING.md)接入。

## 1. 产品分组

| 产品组 | 插件 | 解决的问题 |
| --- | --- | --- |
| Prompt Composer | `prompt-studio` | 编辑当前草稿、查看粘贴文本和图片附件 |
| Prompt Composer | `turn-compass` | 回顾本轮并生成可选的下一步提示 |
| Session Cockpit | `status-band`、`prompt-timeline` | 观察当前运行状态，并在当前会话中导航 |
| Session History | `resume-lens` | 搜索、预览和恢复历史会话 |

所有插件都必须可以单独安装、禁用、升级和回滚。

```mermaid
flowchart LR
    PS[prompt-studio<br/>本地草稿与附件] --> D[当前草稿]
    TC[turn-compass<br/>可选模型建议] --> D
    SB[status-band<br/>运行观测] --> C[当前会话]
    PT[prompt-timeline<br/>当前会话导航] --> C
    RL[resume-lens<br/>历史会话恢复] --> H[历史会话]
```

## 2. 为什么不合并成一个大插件

这些插件共享 Claude Code 的事件和 UI 区域，但不共享同一个故障模型：

- `prompt-studio` 处理草稿事务、附件来源证明、图片缓存和跨平台显示，不调用模型。
- `turn-compass` 可能把对话摘录发送给独立模型，并有独立的调用次数和费用边界。
- `status-band` 依赖实时流事件、usage、Git、权限和 agent 状态。
- `prompt-timeline` 依赖当前 transcript、消息 ID 和滚动定位。
- `resume-lens` 读取其他会话文件并执行 `session.load`。

合并后会把不相关的状态、配置、测试和发布节奏绑在一起。一个状态指标修复不应触发图片、附件、窗口和草稿事务的完整回归；一个图片安全修复也不应改变 token、Git 或 agent 观测的版本线。

## 3. 运行时边界

### 3.1 Prompt Studio

Prompt Studio 的核心边界是：

- 不从历史 transcript 猜测当前草稿原文。
- 不把图片标签当作文件身份或正文。
- 面板编辑只维护本地副本，明确复制后由用户自行粘贴。
- 不用 `prompt.read` 后再调用 `prompt.fill` 覆盖可能已变化的草稿。
- 只打开当前项目、当前会话中经过验证的图片预览副本。
- 会话、项目或图片编号变化时，使旧的异步任务和缓存失效。

`draft.ts`、`pixels.ts` 和 `window.ts` 是稳定的纯逻辑或平台适配模块。`studio.tsx` 和 `images.tsx` 仍然是 Prompt Studio 内部的重构候选，但不应吸收其他插件的业务职责。

### 3.2 Turn Compass

Turn Compass 继续作为独立插件：

- 默认关闭模型调用。
- 模型、语言、候选数和请求上限独立配置。
- 生成的回顾和候选可能包含用户对话摘录。
- 点击候选只尝试填入草稿，不自动发送。
- Prompt Studio 面板编辑期间，不应把候选当作覆盖当前本地编辑缓冲的操作。

只有当宿主提供检查与写入同一事务的草稿编辑接口后，才重新评估更深的集成。当前不把 `prompt.fill` 搬进 Prompt Studio。

### 3.3 Session Cockpit

`status-band` 和 `prompt-timeline` 可以在视觉上形成 Session Cockpit，但运行时仍独立：

- `status-band` 管理运行指标和状态带。
- `prompt-timeline` 管理当前 transcript 的导航 pane。
- 两者不共享业务状态，也不互相调用。

### 3.4 Session History

`resume-lens` 只负责其他历史会话的扫描、预览和恢复。它不应进入 Prompt Studio 或当前会话导航的状态模型。恢复成功后，Studio、Compass 和 Status Band 通过 `session.load` 重新绑定或清理状态；Timeline 在刷新时检查记录路径和文件长度，不由 Lens 直接更新。

## 4. AbovePrompt 协作规则

多个插件可以渲染 `AbovePrompt` 或 `AbovePromptList`，但必须遵守以下规则：

1. 插件只更新自己的 row，不按其他插件 ID 做业务判断。
2. 调整自身位置时，保留其他 row 的内容和相对顺序。
3. 不假设插件加载顺序就是最终显示顺序。
4. row 不可用、宿主处于 survey 或窗口过窄时，插件应保留自己的降级路径。
5. 组合顺序由宿主和独立插件的本地布局规则决定；必须在组合验收中记录实际顺序。
6. 新增 row 时使用稳定的 plugin ID，不能复用已有插件的 pane 或 state key。

Prompt Studio 不再显式识别 `status-band`。Turn Compass 只调整自己的 row，并保留其他 row 的内容和相对顺序。

## 5. Session 生命周期规则

各插件独立管理异步任务、缓存和 pane。写入结果前，确认它仍属于当前会话和发起操作的对象。按需使用会话代次、记录路径、当前选择或轮次 ID 判断，不共享全局 token。

- `session.start`：初始化当前会话的状态。
- `session.load`：等待宿主完成切换，再丢弃旧状态并重新绑定。
- `session.end`：取消旧任务，阻止迟到的结果写入新会话。
- `turn.start`：清理属于上一轮的临时 UI 状态。
- `turn.complete`：只接受仍属于当前轮次的结果。

## 6. 推荐安装组合

安装命令见[中文首页](../README.zh-CN.md#快速安装)或[英文首页](../README.md#install)。

- 输入增强：只装 `prompt-studio`，编辑长草稿和预览附件，不调用模型。
- 输入增强 + AI 建议：加装 `turn-compass`，先用 `/compass demo` 验证交互，再按需开启真实生成。
- 当前会话观测与导航：搭配 `status-band` 和 `prompt-timeline`，观察运行状态并回看长对话。
- 历史会话恢复：用 `resume-lens` 筛选项目内历史会话，不替换宿主原生 `/resume`。

完整组合仍按需逐个安装。除非 Marketplace 明确定义依赖、启用状态和卸载语义，否则不创建自动安装所有插件的运行时套件。

## 7. 内部复用路线

当前优先共享协议和测试，而不是建立运行时插件依赖。

### 近期

- 统一 AbovePrompt、Pane、session epoch 和隐私边界文档。
- 统一仓库级 manifest/source/版本校验。
- 使用组合验收矩阵验证插件共存。

### 中期

如果多个插件继续独立解释同一类 transcript 记录，再提取发布时打包的源码内核：

```text
session-kernel/
  transcript-record.ts
  message-normalizer.ts
  compaction.ts
  bounded-text.ts
  safe-target.ts
  redaction.ts
  chunk-reader.ts
```

内核只提供规范化记录和安全文本工具；每个插件保留自己的投影逻辑。不能直接把三个 `core.ts` 粗暴合并。

### Prompt Studio 内部拆分候选

在不改变安全行为的前提下，未来可以拆分：

```text
studio-state.ts
draft-transaction.ts
studio-pane.tsx
studio-band.tsx
studio-hover.tsx
image-session.ts
image-files.ts
image-decode.ts
image-viewer.ts
image-layout.ts
image-state.ts
```

拆分时必须保留当前的会话 generation、草稿 revision 和图片来源校验边界。

## 8. 发布治理

每个插件独立使用 semver。升版条件、发布前检查和安装版验收见[版本检查与发布](../AGENTS.md#3-版本检查与发布)，组合场景见[组合验收矩阵](testing-matrix.md)。

[开发指南](../CONTRIBUTING.md)区分单插件开发和全仓集成。`scripts/mods.py` 负责创建插件、核对 Git 变更并调度检查；`scripts/check-mod-manifests.py` 检查目录、入口、测试和双语安装说明。Prompt Studio 的图片、PTY 和迁移脚本保留为专用验收。

## 9. 非目标

本轮架构不做以下事情：

- 不合并五个插件的运行时入口。
- 不建立一个强制安装的基础插件。
- 不让 Prompt Studio 读取完整历史 transcript 来恢复粘贴原文。
- 不在没有原子草稿编辑接口前引入自动覆盖。
- 不把图片预览扩展成任意文件 viewer。
- 不恢复旧的 PTY、终端代理或编辑器旁路。
