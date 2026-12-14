# 推理引擎：vLLM、SGLang、TensorRT-LLM 的取舍

推理引擎（serving engine）是介于模型权重与线上接口之间的一层软件：它负责把请求排进批次、管理 KV cache、挑选 attention 与矩阵乘的 kernel、把 token 流式吐回客户端。同一个模型换一个引擎，吞吐差两三倍、尾延迟差一个数量级都很常见。它是部署成本里最容易被低估的变量，也是最难事后替换的组件。

## 三个引擎的定位

vLLM 是开源生态里覆盖面最广的一个。它把 PagedAttention 带进主流，模型支持跟得最快，提供 OpenAI 兼容接口，投机解码、量化后端、多模态等能力通过插件与社区方案补齐。代价是抽象层较多，极端场景下需要自己改调度或写 kernel。

SGLang 的差异点在「前缀复用 + 结构化程序」。它用 RadixAttention 把共享相同前缀的请求组织成基数树做缓存复用，结构化输出用压缩的有限状态机加速，并配有面向多步调用的前端。多轮对话、共享长系统提示、批量抽取这类前缀重合度高的负载，它往往更划算。

TensorRT-LLM 是 NVIDIA 官方路线：离线把模型编译成针对具体 GPU 与精度优化的引擎，做大量算子融合与 in-flight batching，单卡性能上限通常最高。代价是编译耗时长、模型与硬件版本耦合紧、新架构跟进依赖官方，二次开发成本高。

| 维度 | vLLM | SGLang | TensorRT-LLM |
| --- | --- | --- | --- |
| 强项 | 模型覆盖、生态、易上手 | 前缀复用、结构化输出 | 单卡极限性能 |
| 代价 | 抽象多、极限场景要改代码 | 生态相对小 | 编译与版本耦合 |
| 硬件 | NVIDIA/AMD/CPU 都有路径 | 以 NVIDIA 为主 | 仅 NVIDIA |

## 连续批处理、分页 KV 与前缀缓存

这三个机制已是现代引擎的公共底座。连续批处理的调度单位是「每一步」而不是「每个请求」：某请求生成完就退出，等待队列里的新请求在下一步补进来，GPU 不会因为批内有一个长请求而空转。PagedAttention 把 KV cache 切成固定大小的块，用块表做逻辑到物理的映射，按需分配、可共享，把显存浪费从「按最大长度预分配」压到「最后一块的内部碎片」。前缀缓存则在前两者之上做跨请求复用：对 token 前缀分块哈希，命中即复用已有 KV，跳过这段 prefill。

## 编译与图优化

decode 阶段每步只做几十微秒的计算，kernel launch 开销占比很高，所以主流引擎都会用 CUDA Graph 把一步 decode 的整串 kernel 捕获下来重放，把 CPU 侧调度开销压下去。难点在动态 shape：批大小与序列长度每步都在变，实践中要按桶 padding 或维护多张图，prefill 因为形状差异过大通常不捕获。

其余工作包括算子融合（RMSNorm 与残差、QKV 投影合并、旋转位置编码 RoPE 融合、采样融合）、attention 后端切换（FlashAttention、分页专用 kernel），以及低精度 GEMM 路径。这些优化的共同前提是「形状稳定」，所以引擎的很多设计取舍，本质是在为编译期优化换取可预测的形状。

## 选型清单

先看模型支持：新架构（MoE、MLA 多头潜在注意力、混合线性注意力、多模态）的上线速度，直接决定能不能跟上开源节奏。再看硬件：TensorRT-LLM 强绑定 NVIDIA 且偏向新卡，vLLM 与 SGLang 对 AMD、国产加速卡有路径，但性能会打折。然后是运维：镜像与依赖、K8s 集成、指标导出、灰度与回滚、编译缓存的构建与分发成本。最后是负载形态：前缀重合高选 SGLang，追求单卡极限选 TensorRT-LLM，多模型混部与快速迭代选 vLLM。

## 常见误区

一是拿厂商 benchmark 的数字直接做容量规划。那些数字通常在理想 prompt 长度、无并发竞争、关闭采样的条件下取得，搬到线上会严重高估。二是只看 tokens/s 不看首 token 延迟（Time To First Token, TTFT）与 P99，交互式产品的体验由首字延迟和尾延迟决定。三是以为换引擎能解决一切，实际上量化方案、批上限、前缀缓存命中率对成本的影响往往比引擎本身更大。

稳妥做法是用自己的流量分布做一轮 A/B 压测，统一指标口径（模型版本、量化、并行度、长度分布）后再决策，并保留随时切回的能力。

## 延伸阅读

- Efficient Memory Management for Large Language Model Serving with PagedAttention
- SGLang: Efficient Execution of Structured Language Model Programs
- Orca: A Distributed Serving System for Transformer-Based Generative Models
- FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness
- TensorRT-LLM Documentation — NVIDIA 官方文档
