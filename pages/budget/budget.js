import mock from "./mock.js"
const api = require("../../utils/api.js")

Page({
  data:{
    mock:mock
  },
  goExpenseEdit(){
    wx.navigateTo({url:"/pages/expense-edit/expense-edit"})
  },
  goSettlement(){
    wx.navigateTo({url:"/pages/settlement/settlement"})
  },
  async onShow(){
    try {
      //todo 后端接口就绪后替换真实接口地址
      // const res = await api.get("/api/budget/get");
      // this.setData({mock:res.data})
    }catch(err){
      //接口异常，直接使用mock兜底，不白屏
      wx.showToast({title:"网络异常，展示示例数据",icon:"none",duration:1500})
      this.setData({mock})
    }
  }
})
