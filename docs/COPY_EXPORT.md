# 复制与文档导出

## 使用方式

公式详情保留快捷复制LaTeX，并在更多复制选项中提供纯文本、MathML和PNG。公式库先进入管理模式选择公式，再复制或导出所选；批次结果也可导出已经保存的公式。一次最多20个公式，导出确认框支持调整顺序。

剪贴板依赖浏览器能力、安全上下文和用户手势。写入失败会提供手动复制或图片下载，不把失败显示为成功。MathML是否被目标编辑器识别取决于编辑器，不能承诺粘贴后一定可编辑；需要可编辑公式时使用Word导出。

文档可选公式合集或学习清单，公式格式可选可编辑公式或图片。学习清单可包含已保存的笔记、条件、熟练度、问答、已有成功解释和原图；问题与答案分别编排。不会自动保存当前表单草稿或为导出调用AI。资料绑定的公式内容已变化时，先核对学习资料再导出。

详情页的原有单公式Word导出仍可用。新批量文档使用独立任务页`/document-exports/:id`，也可从任务中心查看；刷新只读取原任务，不重新提交。

## 追加到已有Word

确认框中选择本地DOCX文件后，服务端私有上传并校验，再把新内容追加到其正文末尾。生成一个新文件供下载，输入文件不会被覆盖。只接受DOCX，不接受DOC、DOCM或任意ZIP。

原文档的正文、表格、图片、页眉页脚等原始部件保留；追加片段的样式、列表编号、图片关系和书签标识重映射，避免冲突。宏、嵌入对象、外部数据、损坏关系、路径穿越和不能可靠处理的追加片段会被明确拒绝。普通HTTP/HTTPS及邮件超链接不作为外部数据加载。该能力不是任意Word特性的通用合并器；复杂文档需自行检查生成结果。

## 接口

全部接口要求登录；写操作继续执行Origin/CSRF、账号一致性与资源准入检查。

| 路径（前缀`/api/account`）       | 方法 | 输入与作用                                                                 |
| -------------------------------- | ---- | -------------------------------------------------------------------------- |
| `/document-exports/preview`      | POST | `{items:[{id,updatedAt}]}`，只读核对，返回当前公式内容及学习修订           |
| `/document-exports`              | POST | `requestKey,title,mode,format,items,sections,inputDocxId?`，创建或恢复任务 |
| `/document-exports/:id`          | GET  | 状态、尝试次数和下载地址                                                   |
| `/document-exports/:id/download` | GET  | 校验账号、任务及私有文件后下载                                             |
| `/document-exports/import`       | POST | DOCX原始二进制，`x-upload-key`及URL编码`x-file-name`                       |
| `/math/image`                    | POST | `{formulas:string[]}`，有界PNG渲染                                         |

严格输入及DTO以[共享契约](../shared/schemas/document-export.ts)为准。提交项包含`id,updatedAt,versionId,learningRevision`；`mode`为`formulas`或`study`，`format`为`editable`或`image`。`sections`包含`notes,conditions,mastery,questions,explanation,image`六个布尔值。相同requestKey且正文相同返回原任务，不同正文返回409；预期内容过期需重新核对。

## 数据与执行边界

`DocumentExportTask`记录幂等键、请求摘要、不可变内容快照、输入与输出文档、任务状态；`DocumentExportItem`记录有序公式及原图引用。提交按资源、导出准入、排序后的父公式行锁顺序处理，额度、快照、引用和pg-boss入队在同一事务中落账。

新任务使用`formula-document-export`队列，复用claim、超时、最多3次尝试及失效执行者围栏。Worker先取得DOCX_WRITE许可，再转换和私有发布；结果、文件绑定与队列完成同事务。新旧导出共享每账号2个、全局16个活动任务准入；DOCX_WRITE资源租约全局最多2个，未释放的不确定写入也占用许可，避免失控重试。

每个新文档提交使用EXPORT额度；同键恢复不重复扣额。预览不创建任务，PNG渲染不调用模型或使用EXPORT额度，但仍受认证、资源许可和速率约束。

前端Vue Query持有远端任务与账号归属，确认框保存本地选择。回执未知时sessionStorage仅保存账号范围内的原键和原正文，重试原请求；上传恢复保存名称、大小及摘要，刷新后必须重新选择匹配文件，不在sessionStorage存二进制。清理代码保护任务输入、输出和原图引用；未绑定的受管导入文件至少24小时后才进入既有report/apply清理流程，未知文件不属于新清理范围。

## 限制与部署

- 最多20个公式；单公式最多5000字符，PNG请求总计最多20000字符。
- 输入和输出DOCX均不超过5MiB；解压总量最多40MiB、最多2000项，另有限制XML大小、节点和深度。
- PNG最多200万像素，宽不超过4000、高不超过1500，输出不超过5MiB。
- 新文档转换任务截止时间60秒，取消信号传递给Pandoc子进程；同步ZIP/XML处理通过上述硬限制约束。
- 可编辑公式使用现有Pandoc生成OMML，图片公式使用服务端MathJax本地SVG字体和Sharp。MathJax与XML解析依赖只在服务端使用；Nitro显式跟踪动态字体文件，不访问字体CDN。
- Linux生产镜像需要现有Pandoc、Sharp运行库及fontconfig、fonts-noto-cjk。中文文本使用系统字体回退，目标机器字体会影响细节。

迁移`202611130001_document_resource_purposes`只扩展资源枚举；`202611130002_document_exports`增加文档任务/引用表、约束和不可变快照触发器，保留旧导出数据及接口。跨文档的NO ACTION引用外键在事务提交时检查，以允许完整账号级联删除；单独删除仍被引用的公式或文件仍会失败。上线前备份并停止旧Worker和清理进程，使用现有迁移入口升级、运行`worker:setup`，部署匹配的Web与Worker后再恢复处理。不能回退运行不认识新文件引用的清理代码；开发测试不自动迁移生产。

## 验证入口

- `npm run test:documents`：转换、追加、包安全与取消；具体命令以package.json为准。
- 隔离集成组：`tests/document-export.test.ts`、`document-worker.test.ts`、`document-import.test.ts`，覆盖幂等、并发、归属、引用、未知写入及Worker恢复。
- Vitest：输入契约、多格式复制、回执恢复、账号切换及导出组件。
- 浏览器：`tests/e2e/document-export.spec.ts`，覆盖复制失败回退、批量排序、学习清单、追加、图片与刷新下载。
- 生产构建探针：`tests/document-runtime.test.mjs`从打包目录加载动态数学字体并生成PNG，拒绝回退到源码node_modules。

结构测试不能代表所有Word/WPS版本兼容；真实客户端、复杂文件和Linux镜像需要对应环境实际验证。

## 学习清单快捷入口

公式学习区的保存按钮旁、公式库多选栏以及批量识别结果操作栏均提供“生成学习清单”，直接预选学习清单模式。未保存草稿不会自动写入；学习区有草稿或冲突时先保存核对。通用导出入口继续支持公式合集、格式和追加DOCX。批次操作只选择已成功且有可用公式的结果，按显示顺序复制或导出，每次最多20条；切换批次清空选择。
