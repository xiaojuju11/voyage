// 类型化业务错误 —— 替代「用正则匹配 error.message 猜是不是业务错误」
//
// 之前的做法：
//   const isBusinessError = msg && !/ECONNREFUSED|SQLITE_|ENOENT|TypeError|.../.test(msg);
//   业务错误一律回 400，未知异常回 500。
// 问题：业务文案里只要出现 "TypeError" 之类就会被误判成 500；没命中关键词的
//       SQL/文件错误又会被当成业务错误，把内部细节回给客户端；而且所有业务错误
//       都是 400，语义不对（不存在应该 404、无权应该 403、重复应该 409）。
//
// 现在：业务代码显式 throw AppError，dispatch 只认类型，未知异常一律 500 且不回细节。
class AppError extends Error {
  constructor(message, status = 400, code) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code == null ? status : code;
    this.expose = true; // 消息可以安全展示给用户
  }

  static badRequest(message = '请求参数有误') {
    return new AppError(message, 400);
  }

  static unauthorized(message = '未登录或 token 已过期') {
    return new AppError(message, 401);
  }

  static forbidden(message = '无权操作该数据') {
    return new AppError(message, 403);
  }

  static notFound(message = '资源不存在') {
    return new AppError(message, 404);
  }

  static conflict(message = '数据冲突') {
    return new AppError(message, 409);
  }

  static unavailable(message = '依赖服务暂不可用') {
    return new AppError(message, 503);
  }
}

module.exports = { AppError };
