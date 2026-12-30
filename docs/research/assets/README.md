# assets/ 样图（base64 文本）

推送工具只支持 UTF-8 文本，二进制图片以 base64 文本入仓。解码：

```bash
for f in *.webp.b64; do base64 -d "$f" > "${f%.b64}"; done
```

文件清单与用途见 `../SAMPLES.md`。原图在本地 `art-src/`（约 51MB，未入仓）。
