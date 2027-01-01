import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

const [assetDir = '.', output = resolve(assetDir, 'index.json')] = process.argv.slice(2);
const files = (await readdir(assetDir))
  .filter((file) => file.endsWith('.js'))
  .sort();
const items = [];
const ids = new Set();

const coreMetaKeys = new Set([
  'id',
  'name',
  'hosts',
  'baseHost',
  'routes',
  'exports',
  'scriptHash',
  'updatedAt',
  'cover',
  'cove',
]);

// Agent: 发布清单使用真实 ESM 元数据与成品内容哈希，输出规范 MarketItem 格式。
for (const file of files) {
  const content = await readFile(resolve(assetDir, file));
  // Agent: 元数据读取不联网；站点函数依赖的解析器仅声明，禁止在元数据阶段调用。
  const context = createContext();
  const module = new SourceTextModule(content.toString('utf8'), {
    context,
    identifier: file,
    importModuleDynamically: async () => {
      const dependency = new SyntheticModule(['parseHTML'], function () {
        this.setExport('parseHTML', () => { throw new Error('元数据不能调用网页解析能力'); });
      }, { context });
      await dependency.link(() => {});
      await dependency.evaluate();
      return dependency;
    },
  });
  await module.link(() => { throw new Error('元数据不支持静态外部依赖'); });
  await module.evaluate({ timeout: 1000 });
  const meta = module.namespace.default;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta) ||
      typeof meta.id !== 'string' || !meta.id.trim() ||
      typeof meta.name !== 'string' || !meta.name.trim()) {
    throw new Error(`${file} 缺少有效的默认导出配置 (export default) 或 id/name`);
  }
  const id = meta.id.trim();
  if (ids.has(id)) throw new Error(`扩展标识重复: ${id}`);
  ids.add(id);

  const customMeta = {};
  for (const [key, value] of Object.entries(meta)) {
    if (!coreMetaKeys.has(key) && value !== undefined) {
      customMeta[key] = value;
    }
  }

  items.push({
    id,
    name: meta.name.trim(),
    scriptUrl: file,
    scriptHash: createHash('sha256').update(content).digest('hex'),
    ...(Object.keys(customMeta).length > 0 ? { meta: customMeta } : {}),
  });
}
await writeFile(output, `${JSON.stringify({ items }, null, 2)}\n`);
console.log(`已生成 ${items.length} 个扩展条目`);
