import mock from "./mock.js"
const api = require("../../utils/api.js")

Page({
  data:{mock:mock},
  async onShow(){
    try{
      //todo 后端就绪替换真实接口
      // const res = await api.get("/api/settlement/get");
      // this.setData({mock:res.data})
    }catch(err){
      wx.showToast({title:"网络异常，展示示例数据",icon:"none",duration:1500})
      this.setData({mock})
    }
  }
})
