import mock from "./mock.js"
const api = require("../../utils/api.js")

Page({
  data:{
    mock:mock
  },
  onShow(){
    //后续接口就绪替换为api请求获取分摊结算数据
  }
})
