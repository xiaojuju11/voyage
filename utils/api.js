// 统一的后端请求封装 —— 全组约定：
// 所有页面请求后端都调用 api.get / api.post，不要自己另写 wx.request，
// 这样换后端地址、加 token 只需要改这一个文件。
const BASE_URL = 'https://your-server.example.com'; // TODO 成员5部署后端后改成真实地址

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
