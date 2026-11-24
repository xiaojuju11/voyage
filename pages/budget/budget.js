import mock from "./mock.js"
const api = require("../../utils/api.js")

Page({
  data:{
    mock:mock
  },
  //跳转到记一笔
  goExpenseEdit(){
    wx.navigateTo({
      url:"/pages/expense-edit/expense-edit"
    })
  },
  //跳转到结算建议
  goSettlement(){
    wx.navigateTo({
      url:"/pages/settlement/settlement"
    })
  },
  onShow(){
    // 后续接口就绪后这里替换为api请求获取真实预算数据
  }
})
