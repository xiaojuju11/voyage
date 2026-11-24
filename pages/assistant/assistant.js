import mock from "./mock.js"
const api = require("../../utils/api.js")

Page({
  data:{mock:mock},
  async onShow(){
    try{
      //todo：后端接口就绪替换助手接口
      // const res = await api.get("/api/assistant/suggest");
      // this.setData({mock:res.data})

      //【可选高德增强】
      // const amapCfg = await api.amap.config();
      // if(amapCfg.configured){ /*做路线耗时增强*/ }
    }catch(err){
      wx.showToast({title:"网络异常，展示示例数据",icon:"none",duration:1500})
      this.setData({mock})
    }
  }
})
