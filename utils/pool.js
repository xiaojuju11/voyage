// 限并发执行：mapLimit(items, limit, fn) -> Promise<结果数组>
// 微信开发者工具对同一域名最多 6 个并发连接，一次性发太多请求会把其他接口全部堵住。
// 行为与 Promise.all 一致：任一失败即 reject，且不再启动尚未开始的任务。

function mapLimit(items, limit, fn) {
  const list = Array.isArray(items) ? items : [];
  const results = new Array(list.length);
  const size = Math.max(1, Math.min(limit || 1, list.length || 1));
  let next = 0;
  let failed = false;

  function worker() {
    if (failed || next >= list.length) return Promise.resolve();
    const i = next;
    next += 1;
    return Promise.resolve()
      .then(() => fn(list[i], i))
      .then((value) => {
        results[i] = value;
        return worker();
      })
      .catch((err) => {
        failed = true;
        throw err;
      });
  }

  if (!list.length) return Promise.resolve(results);
  const workers = [];
  for (let k = 0; k < size; k += 1) workers.push(worker());
  return Promise.all(workers).then(() => results);
}

module.exports = { mapLimit };
