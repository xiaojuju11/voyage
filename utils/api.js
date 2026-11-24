// 统一后端请求封装 —— 全组约定（Owner: zxj，其他人只读不改）
// 所有页面请求后端都调用 api.get / api.post，不要自己另写 wx.request，
// 这样换后端地址、加 token 只需要改这一个文件。
//
// 接口未就绪期间：各人在自己页面目录内用本地假数据占位，
// 不要往 utils/ 里加文件，也不要改本文件。

// TODO(zxj): 后端部署后把 BASE_URL 改成真实 HTTPS 地址
const BASE_URL = 'https://your-server.example.com';

function request(path, method = 'GET', data = {}) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: BASE_URL + path,
      method,
      data,
      success(res) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
        } else {
          reject(new Error('HTTP ' + res.statusCode));
        }
      },
      fail: reject
    });
  });
}

module.exports = {
  BASE_URL,
  get: (path, data) => request(path, 'GET', data),
  post: (path, data) => request(path, 'POST', data)
};
