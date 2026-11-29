# 共享组件库

`index.json` 是公共组件索引。访问者打开 UI-Studio 时，会读取同目录的 `shared/index.json`；
每一项既可以直接内嵌 `figs`，也可以引用 `components/` 下的组件文件。

## 添加自己的组件

1. 在 UI-Studio 中选中图形（建议先在图层树/画布用 Ctrl 或 Shift 多选，选中一个组件组也可以），点击组件库右上角「分享」。
2. 填写组件名、战队/作者、来源、用途，下载 `.rmuic.json`。
3. 把文件放到 `shared/components/`。
4. 在 `shared/index.json` 的 `components` 数组里加一项：

```json
{
  "id": "my-crosshair",
  "name": "我的准星",
  "team": "某某战队",
  "source": "原创",
  "desc": "用途说明",
  "file": "components/my-crosshair.rmuic.json"
}
```

5. 提交 Pull Request。合并并部署后，所有访问者都会在组件库的「共享组件」分组看到它。
   如果不想用文件引用，也可以把组件的 `figs` 数组直接内嵌到索引项里。

## 组件文件格式

```json
{
  "version": 1,
  "kind": "rmuic",
  "name": "组件名",
  "team": "战队/作者",
  "source": "来源",
  "desc": "用途",
  "figs": [{ "type": "line", "x": 0, "y": 0, "x2": 100, "y2": 0, "width": 2, "color": "main", "layer": 0 }]
}
```

- 文件名建议与 `id` 一致。
- 只收录有权分享的图形；引用他人设计请保留来源。
- 单个组件最多 160 个图形；导入端会做类型/坐标/文本边界清洗。
